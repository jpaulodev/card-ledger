import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { truncateLedger } from '../support/database.ts';
import { buildLedgerApp, type EventBody, eventBody, fundedCompany } from '../support/ledger-app.ts';

interface Detail {
  position: { hold_cents: number; posted_cents: number };
  anomalies: string[];
  events: { event_id: string; occurred_at: string }[];
  transfers: { id: string; from: string; to: string; amount_cents: number }[];
}

const NOT_FOUND = { status: 404, body: { error: 'transaction_not_found' } };
const ISO_UTC = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const TRANSFER_ID = expect.stringMatching(/^\d+$/);

// The app gets its own pool, so inspecting the database never takes one of its connections.
const appPool = createPool(loadConfig().DATABASE_URL);
const pool = createPool(loadConfig().DATABASE_URL);
let app: FastifyInstance;
let companyId: string;

beforeEach(async () => {
  await truncateLedger(pool);
  companyId = await fundedCompany(pool, 100000);
  app = buildLedgerApp(appPool);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await Promise.all([appPool.end(), pool.end()]);
});

async function send(payload: EventBody, expectedStatus = 201): Promise<void> {
  const response = await app.inject({ method: 'POST', url: '/events', payload });
  expect(response.statusCode, response.body).toBe(expectedStatus);
}

/** `encodedId` goes into the URL as it is. */
async function read(encodedId: string): Promise<{ status: number; body: unknown }> {
  const response = await app.inject(`/transactions/${encodedId}`);
  return { status: response.statusCode, body: response.json() };
}

async function readDetail(id: string): Promise<Detail> {
  const { status, body } = await read(encodeURIComponent(id));
  expect(status).toBe(200);
  return body as Detail;
}

function summary({ position, anomalies, events, transfers }: Detail) {
  return {
    position: [position.hold_cents, position.posted_cents],
    anomalies,
    events: events.map((event) => event.event_id),
    transfers: transfers.map(({ from, to, amount_cents }) => [from, to, amount_cents]),
  };
}

const authorization = () => eventBody(companyId, { event_id: 'auth' });
const finalCapture = () =>
  eventBody(companyId, { event_id: 'cap', type: 'capture', amount_cents: 24000 });

describe('GET /transactions/:networkTransactionId', () => {
  it('AC7: the hotel case returns exactly the documented fields', async () => {
    await send({ ...authorization(), occurred_at: '2026-12-22T10:00:00+02:00' });
    await send(finalCapture());

    const event = { currency: 'USD', received_at: ISO_UTC };
    const transfer = { id: TRANSFER_ID, created_at: ISO_UTC };
    expect(await read('ntx-1')).toStrictEqual({
      status: 200,
      body: {
        network_transaction_id: 'ntx-1',
        company_id: companyId,
        position: { hold_cents: 0, posted_cents: 24000 },
        anomalies: [],
        events: [
          {
            ...event,
            event_id: 'auth',
            type: 'authorization',
            amount_cents: 30000,
            occurred_at: '2026-12-22T08:00:00.000Z',
          },
          {
            ...event,
            event_id: 'cap',
            type: 'capture',
            amount_cents: 24000,
            final: true,
            occurred_at: '2026-12-22T10:00:00.000Z',
          },
        ],
        transfers: [
          { ...transfer, from: 'available', to: 'pending', amount_cents: 30000 },
          { ...transfer, from: 'pending', to: 'available', amount_cents: 30000 },
          { ...transfer, from: 'available', to: 'settlement', amount_cents: 24000 },
        ],
      },
    });
  });

  it('AC7: events received together sort by id in byte order, and transfers by number', async () => {
    // Twelve holds after the funding transfer take the ids past 9, where text order would differ.
    for (let index = 0; index < 12; index++) {
      await send(eventBody(companyId, { event_id: `evt-${index}`, amount_cents: 1 + index }));
    }
    for (const id of ['b', 'a', 'B']) {
      await pool.query(
        `INSERT INTO card_events (event_id, type, network_transaction_id, company_id, amount_cents,
                                  currency, final, occurred_at, payload_hash, received_at)
         VALUES ($1, 'refund', 'ntx-1', $2, 1, 'USD', NULL, now(), 'hash', '2020-01-01T00:00:00Z')`,
        [id, companyId],
      );
    }

    const { events, transfers } = await readDetail('ntx-1');

    expect(events.map((event) => event.event_id)).toEqual([
      ...['B', 'a', 'b'],
      ...Array.from({ length: 12 }, (_, index) => `evt-${index}`),
    ]);
    expect(transfers.map((transfer) => transfer.amount_cents)).toEqual(
      Array.from({ length: 12 }, (_, index) => 1 + index),
    );
  });

  it('AC8: the detail follows a capture that arrives before its authorization', async () => {
    const posting = ['available', 'settlement', 24000];
    await send(finalCapture());
    expect(summary(await readDetail('ntx-1'))).toEqual({
      position: [0, 24000],
      anomalies: ['MISSING_AUTHORIZATION'],
      events: ['cap'],
      transfers: [posting],
    });

    await send(authorization());
    const settled = await readDetail('ntx-1');
    expect(summary(settled)).toEqual({
      position: [0, 24000],
      anomalies: [],
      events: ['cap', 'auth'],
      transfers: [posting],
    });

    await send(finalCapture(), 200);
    await send(authorization(), 200);
    expect(await readDetail('ntx-1')).toStrictEqual(settled);
  });

  it('AC8: a lone reversal shows both anomalies and no transfers', async () => {
    await send(authorization());
    await send(
      eventBody(companyId, {
        event_id: 'rev',
        network_transaction_id: 'ntx-2',
        type: 'reversal',
        amount_cents: 5000,
      }),
    );

    expect(summary(await readDetail('ntx-2'))).toEqual({
      position: [0, 0],
      anomalies: ['MISSING_AUTHORIZATION', 'OVER_REVERSAL'],
      events: ['rev'],
      transfers: [],
    });
  });

  it.each([
    ['an unknown id', 'nope'],
    ['an id over 200 characters', 'x'.repeat(201)],
    ['an id containing an encoded NUL', 'ntx-1%00'],
    ['an empty id', ''],
    ['an id that differs only in case', 'NTX-1'],
  ])('AC9: %s returns 404', async (_case, encodedId) => {
    await send(authorization());

    expect(await read(encodedId)).toStrictEqual(NOT_FOUND);
  });

  it.each(['shop/42 100% café', 'a%2Fb', 'x'.repeat(200)])(
    'AC9: finds the percent-encoded id %j',
    async (id) => {
      await send(eventBody(companyId, { network_transaction_id: id }));

      expect(await readDetail(id)).toMatchObject({
        network_transaction_id: id,
        position: { hold_cents: 30000, posted_cents: 0 },
      });
    },
  );

  it('AC9: ids are case-sensitive and never mix events or transfers', async () => {
    const otherCompanyId = await fundedCompany(pool, 100000);
    await send(authorization());
    await send(
      eventBody(otherCompanyId, {
        event_id: 'other',
        network_transaction_id: 'NTX-1',
        amount_cents: 700,
      }),
    );

    const lower = await readDetail('ntx-1');
    const upper = await readDetail('NTX-1');

    expect(lower).toMatchObject({ company_id: companyId });
    expect(summary(lower)).toEqual({
      position: [30000, 0],
      anomalies: [],
      events: ['auth'],
      transfers: [['available', 'pending', 30000]],
    });
    expect(upper).toMatchObject({ company_id: otherCompanyId });
    expect(summary(upper)).toEqual({
      position: [700, 0],
      anomalies: [],
      events: ['other'],
      transfers: [['available', 'pending', 700]],
    });
  });

  it('AC10: read during concurrent ingestion, transfers always add up to the position', async () => {
    await send(authorization());
    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    const events = Array.from({ length: 120 }, (_, index) =>
      eventBody(companyId, {
        event_id: `evt-${index}`,
        ...(index === 60
          ? { type: 'reversal', amount_cents: 5000 }
          : { type: 'capture', amount_cents: 100 + index, final: false }),
      }),
    );

    const statuses: number[] = [];
    const sendEvents = async () => {
      for (let event = events.shift(); event !== undefined; event = events.shift()) {
        const response = await fetch(`${baseUrl}/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(event),
        });
        await response.arrayBuffer();
        statuses.push(response.status);
      }
    };
    let ingesting = true;
    const reads: { status: number; body: Detail }[] = [];
    const poll = async () => {
      while (ingesting) {
        const response = await fetch(`${baseUrl}/transactions/ntx-1`);
        reads.push({ status: response.status, body: (await response.json()) as Detail });
      }
    };
    const pollers = Promise.all([poll(), poll()]);
    await Promise.all(Array.from({ length: 4 }, sendEvents)).finally(() => {
      ingesting = false;
    });
    await pollers;

    expect(statuses).toHaveLength(120);
    expect(new Set(statuses)).toEqual(new Set([201]));
    for (const { status, body } of reads) {
      expect(status).toBe(200);
      expect(netInto(body, 'pending')).toBe(body.position.hold_cents);
      expect(netInto(body, 'settlement')).toBe(body.position.posted_cents);
    }
    // Otherwise every read could have come before or after the ingestion.
    expect(new Set(reads.map(({ body }) => body.events.length)).size).toBeGreaterThan(5);
  }, 30_000);
});

function netInto({ transfers }: Detail, account: string): number {
  return transfers.reduce((net, { from, to, amount_cents }) => {
    if (to === account) return net + amount_cents;
    return from === account ? net - amount_cents : net;
  }, 0);
}

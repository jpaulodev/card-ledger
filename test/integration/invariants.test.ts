import * as fc from 'fast-check';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import type { AccountType } from '../../src/domain/accounts.ts';
import { project } from '../../src/domain/project.ts';
import { ANOMALIES, type CardEvent, EVENT_TYPES } from '../../src/domain/types.ts';
import { truncateLedger } from '../support/database.ts';
import { buildLedgerApp, type EventBody, eventBody, fundedCompany } from '../support/ledger-app.ts';

const UNKNOWN_ACCOUNT = '3b241101-e2bb-4255-8caf-4136c566a962';

// The app gets its own pool, so inspecting the database never takes one of its connections.
const appPool = createPool(loadConfig().DATABASE_URL);
const pool = createPool(loadConfig().DATABASE_URL);
let app: FastifyInstance;

beforeEach(async () => {
  await truncateLedger(pool);
  app = buildLedgerApp(appPool);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await Promise.all([appPool.end(), pool.end()]);
});

async function ingest(...events: EventBody[]): Promise<void> {
  for (const payload of events) {
    const response = await app.inject({ method: 'POST', url: '/events', payload });
    expect(response.statusCode, response.body).toBe(201);
  }
}

async function readInvariants(): Promise<{ status: number; body: unknown }> {
  const response = await app.inject('/invariants');
  return { status: response.statusCode, body: response.json() };
}

function passed(checked: number) {
  return { ok: true, checked, violations: [] };
}

function failed(checked: number, ...violations: object[]) {
  return { ok: false, checked, violations };
}

async function accountId(companyId: string, type: AccountType): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM accounts WHERE company_id = $1 AND type = $2',
    [companyId, type],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`no ${type} account`);
  return id;
}

/** Writes a transfer behind the API's back, which is how each check is made to fail. */
async function insertTransfer(
  from: string,
  to: string,
  amountCents: number,
  networkTransactionId: string | null = null,
): Promise<void> {
  await pool.query(
    `INSERT INTO transfers (from_account_id, to_account_id, amount_cents, card_transaction_id)
     VALUES ($1, $2, $3, (SELECT id FROM card_transactions WHERE network_transaction_id = $4))`,
    [from, to, amountCents, networkTransactionId],
  );
}

describe('GET /invariants', () => {
  it('AC1: an empty ledger passes with nothing checked', async () => {
    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: true,
        checks: {
          ledger_equals_projection: passed(0),
          pending_matches_open_holds: passed(0),
          zero_sum: passed(0),
        },
      },
    });
  });

  it('AC1: a healthy ledger passes and tells how much was checked', async () => {
    const first = await fundedCompany(pool, 100000);
    const second = await fundedCompany(pool, 100000);
    await ingest(
      eventBody(first, { event_id: 'hotel-cap', type: 'capture', amount_cents: 24000 }),
      eventBody(first, { event_id: 'hotel-auth' }),
      eventBody(first, { event_id: 'open', network_transaction_id: 'ntx-2' }),
      eventBody(second, {
        event_id: 'lone',
        network_transaction_id: 'ntx-3',
        type: 'capture',
        amount_cents: 5000,
        final: false,
      }),
    );

    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: true,
        checks: {
          ledger_equals_projection: passed(3),
          pending_matches_open_holds: passed(2),
          zero_sum: passed(2),
        },
      },
    });
  });

  it('AC2: a transfer no event explains fails ledger_equals_projection', async () => {
    const companyId = await fundedCompany(pool, 100000);
    await ingest(
      eventBody(companyId, { event_id: 'evt-1' }),
      eventBody(companyId, { event_id: 'evt-2', network_transaction_id: 'ntx-2' }),
    );
    await insertTransfer(
      await accountId(companyId, 'available'),
      await accountId(companyId, 'settlement'),
      500,
      'ntx-1',
    );

    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: false,
        checks: {
          ledger_equals_projection: failed(2, {
            network_transaction_id: 'ntx-1',
            company_id: companyId,
            recorded_hold_cents: 30000,
            recorded_posted_cents: 500,
            projected_hold_cents: 30000,
            projected_posted_cents: 0,
          }),
          pending_matches_open_holds: passed(1),
          zero_sum: passed(1),
        },
      },
    });
  });

  it('AC2: events without a card_transactions row are reported with a null company', async () => {
    const companyId = await fundedCompany(pool, 100000);
    // 'a' sorts after 'B' in byte order. A locale-aware database would say otherwise, but the
    // Alpine image has no such locales, so here this only proves the rows are sorted.
    for (const id of ['a', 'B']) {
      await pool.query(
        `INSERT INTO card_events (event_id, type, network_transaction_id, company_id, amount_cents,
                                  currency, final, occurred_at, payload_hash)
         VALUES ($1, 'authorization', $1, $2, 30000, 'USD', NULL, now(), 'hash')`,
        [id, companyId],
      );
    }

    const orphan = {
      company_id: null,
      recorded_hold_cents: 0,
      recorded_posted_cents: 0,
      projected_hold_cents: 30000,
      projected_posted_cents: 0,
    };
    expect(await readInvariants()).toMatchObject({
      status: 200,
      body: {
        ok: false,
        checks: {
          ledger_equals_projection: failed(
            2,
            { network_transaction_id: 'B', ...orphan },
            { network_transaction_id: 'a', ...orphan },
          ),
        },
      },
    });
  });

  it('AC3: pending money no hold explains fails pending_matches_open_holds', async () => {
    const companyId = await fundedCompany(pool, 100000);
    await fundedCompany(pool, 100000);
    await ingest(eventBody(companyId));
    await insertTransfer(
      await accountId(companyId, 'available'),
      await accountId(companyId, 'pending'),
      700,
    );

    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: false,
        checks: {
          ledger_equals_projection: passed(1),
          pending_matches_open_holds: failed(2, {
            company_id: companyId,
            pending_cents: 30700,
            open_holds_cents: 30000,
          }),
          zero_sum: passed(2),
        },
      },
    });
  });

  it('AC3: open holds come from the events, not from the transfers of the transaction', async () => {
    const companyId = await fundedCompany(pool, 100000);
    await ingest(eventBody(companyId, { network_transaction_id: 'ntx-1' }));
    await insertTransfer(
      await accountId(companyId, 'available'),
      await accountId(companyId, 'pending'),
      700,
      'ntx-1',
    );

    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: false,
        checks: {
          ledger_equals_projection: failed(1, {
            network_transaction_id: 'ntx-1',
            company_id: companyId,
            recorded_hold_cents: 30700,
            recorded_posted_cents: 0,
            projected_hold_cents: 30000,
            projected_posted_cents: 0,
          }),
          pending_matches_open_holds: failed(1, {
            company_id: companyId,
            pending_cents: 30700,
            open_holds_cents: 30000,
          }),
          zero_sum: passed(1),
        },
      },
    });
  });

  it('AC4: money crossing companies fails zero_sum for both', async () => {
    const sender = await fundedCompany(pool, 100000);
    const receiver = await fundedCompany(pool, 100000);
    await insertTransfer(
      await accountId(sender, 'available'),
      await accountId(receiver, 'available'),
      900,
    );

    const violations = [
      { company_id: sender, balance_sum_cents: -900 },
      { company_id: receiver, balance_sum_cents: 900 },
    ].sort((a, b) => (a.company_id < b.company_id ? -1 : 1));
    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: false,
        checks: {
          ledger_equals_projection: passed(0),
          pending_matches_open_holds: passed(2),
          zero_sum: failed(2, ...violations),
        },
      },
    });
  });

  it('AC4: money from an account that does not exist fails zero_sum', async () => {
    const companyId = await fundedCompany(pool, 100000);
    await fundedCompany(pool, 100000);
    const available = await accountId(companyId, 'available');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Skips foreign keys for this transaction only; needs a superuser, which `ledger` is.
      await client.query('SET LOCAL session_replication_role = replica');
      await client.query(
        'INSERT INTO transfers (from_account_id, to_account_id, amount_cents) VALUES ($1, $2, 900)',
        [UNKNOWN_ACCOUNT, available],
      );
      await client.query('COMMIT');
    } finally {
      // Destroyed rather than reused, so a failure above cannot leak the setting.
      client.release(true);
    }

    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: false,
        checks: {
          ledger_equals_projection: passed(0),
          pending_matches_open_holds: passed(2),
          zero_sum: failed(2, { company_id: companyId, balance_sum_cents: 900 }),
        },
      },
    });
  });

  it('AC5: the SQL projection agrees with project() on generated transactions', async () => {
    const generated = await generateTransactions(120);
    const anomalies = new Set(generated.flatMap((events) => project(events).anomalies));
    const kinds = new Set(
      generated.flat().map((event) => (event.type === 'capture' ? event.final : event.type)),
    );
    // Without this the generator could quietly stop covering what the test is for.
    expect([...anomalies].sort()).toEqual([...ANOMALIES].sort());
    expect(kinds.size).toBe(EVENT_TYPES.length + 1);

    // On its own company: added to other holds, the balance would leave the safe range.
    const largest: CardEvent[] = [
      { type: 'authorization', amountCents: Number.MAX_SAFE_INTEGER - 1 },
      { type: 'authorization', amountCents: 1 },
      { type: 'capture', amountCents: 5000, final: false },
    ];
    await ingestTransactions(await fundedCompany(pool, 100000), 'generated', generated);
    await ingestTransactions(await fundedCompany(pool, 100000), 'largest', [largest]);

    expect(await readInvariants()).toStrictEqual({
      status: 200,
      body: {
        ok: true,
        checks: {
          ledger_equals_projection: passed(121),
          pending_matches_open_holds: passed(2),
          zero_sum: passed(2),
        },
      },
    });
  }, 30_000);

  it('AC6: polled during concurrent ingestion, it never reports a false violation', async () => {
    const companyId = await fundedCompany(pool, 100000);
    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    const events = Array.from({ length: 160 }, (_, index) => {
      const type = EVENT_TYPES[index % EVENT_TYPES.length];
      return eventBody(companyId, {
        event_id: `evt-${index}`,
        network_transaction_id: `ntx-${Math.floor(index / 4) % 4}`,
        type,
        amount_cents: 1000 + index,
        ...(type === 'capture' && { final: index > 120 }),
      });
    });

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
    const reports: { status: number; body: unknown }[] = [];
    const poll = async () => {
      while (ingesting) {
        const response = await fetch(`${baseUrl}/invariants`);
        reports.push({ status: response.status, body: await response.json() });
      }
    };
    const pollers = Promise.all([poll(), poll()]);
    await Promise.all(Array.from({ length: 6 }, sendEvents)).finally(() => {
      ingesting = false;
    });
    await pollers;

    expect(statuses).toHaveLength(160);
    expect(new Set(statuses)).toEqual(new Set([201]));
    expect(reports.length).toBeGreaterThan(5);
    for (const report of reports) expect(report).toMatchObject({ status: 200, body: { ok: true } });
    expect(await readInvariants()).toMatchObject({
      body: { ok: true, checks: { ledger_equals_projection: passed(4) } },
    });
  }, 30_000);

  it('AC6: when the checks cannot run it returns a bare 500', async () => {
    const unreachable = createPool('postgres://ledger:ledger@127.0.0.1:1/ledger');
    const brokenApp = buildLedgerApp(unreachable);
    try {
      const response = await brokenApp.inject('/invariants');

      expect(response.statusCode).toBe(500);
      expect(response.json()).toStrictEqual({ error: 'internal_error' });
    } finally {
      await brokenApp.close();
      await unreachable.end();
    }
  });
});

/** Small amounts, so that sums often meet and every branch of the projection is taken. */
async function generateTransactions(count: number): Promise<CardEvent[][]> {
  const amountCents = fc.integer({ min: 1, max: 20 });
  const cardEvent: fc.Arbitrary<CardEvent> = fc.oneof(
    fc.record({ type: fc.constantFrom('authorization', 'reversal', 'refund'), amountCents }),
    fc.record({ type: fc.constant('capture'), amountCents, final: fc.boolean() }),
  );
  return fc.sample(fc.array(cardEvent, { minLength: 1, maxLength: 8 }), {
    numRuns: count,
    seed: 201,
  });
}

async function ingestTransactions(
  companyId: string,
  prefix: string,
  transactions: CardEvent[][],
): Promise<void> {
  for (const [index, events] of transactions.entries()) {
    const id = `${prefix}-${index}`;
    await ingest(
      ...events.map(({ amountCents, ...event }, position) =>
        eventBody(companyId, {
          ...event,
          event_id: `${id}-${position}`,
          network_transaction_id: id,
          amount_cents: amountCents,
        }),
      ),
    );
  }
}

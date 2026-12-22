import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { createCompany } from '../../src/ledger/companies.ts';
import { truncateLedger } from '../support/database.ts';
import { buildLedgerApp, type EventBody, eventBody, fundedCompany } from '../support/ledger-app.ts';

const ISO_UTC = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

const pool = createPool(loadConfig().DATABASE_URL);
let app: FastifyInstance;

beforeEach(async () => {
  await truncateLedger(pool);
  app = buildLedgerApp(pool);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

async function send(payload: EventBody): Promise<void> {
  const response = await app.inject({ method: 'POST', url: '/events', payload });
  expect(response.statusCode, response.body).toBe(201);
}

async function read(url: string): Promise<{ status: number; body: unknown }> {
  const response = await app.inject(url);
  return { status: response.statusCode, body: response.json() };
}

describe('GET /companies', () => {
  it('AC1: an empty ledger gives an empty list', async () => {
    expect(await read('/companies')).toStrictEqual({ status: 200, body: { companies: [] } });
  });

  it('AC1: lists companies newest first with exactly the documented fields', async () => {
    const first = await createCompany(pool, { name: 'First', initialFundingCents: 0 });
    const second = await createCompany(pool, { name: 'Second', initialFundingCents: 500 });

    expect(await read('/companies')).toStrictEqual({
      status: 200,
      body: {
        companies: [
          { id: second.id, name: 'Second', created_at: ISO_UTC },
          { id: first.id, name: 'First', created_at: ISO_UTC },
        ],
      },
    });
  });

  it('AC1: keeps the newest 100', async () => {
    await pool.query(
      `INSERT INTO companies (name, created_at)
       SELECT 'company ' || n, '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 second'
       FROM generate_series(1, 101) AS n`,
    );

    const { body } = await read('/companies');

    const names = (body as { companies: { name: string }[] }).companies.map(({ name }) => name);
    expect(names).toEqual(Array.from({ length: 100 }, (_, index) => `company ${101 - index}`));
  });
});

describe('GET /companies/:id/transactions', () => {
  it('AC2: lists the purchases of that company only, newest first', async () => {
    const companyId = await fundedCompany(pool, 100000);
    const otherId = await fundedCompany(pool, 100000);
    const hotel = { network_transaction_id: 'hotel' };
    await send(eventBody(companyId, { ...hotel, event_id: 'h1' }));
    await send(
      eventBody(companyId, { ...hotel, event_id: 'h2', type: 'capture', amount_cents: 24000 }),
    );
    await send(eventBody(otherId, { event_id: 'o1', network_transaction_id: 'other' }));
    await send(
      eventBody(companyId, {
        event_id: 'c1',
        network_transaction_id: 'coffee',
        type: 'capture',
        amount_cents: 450,
        final: false,
      }),
    );

    expect(await read(`/companies/${companyId}/transactions`)).toStrictEqual({
      status: 200,
      body: {
        transactions: [
          {
            network_transaction_id: 'coffee',
            created_at: ISO_UTC,
            event_count: 1,
            position: { hold_cents: 0, posted_cents: 450 },
            anomalies: ['MISSING_AUTHORIZATION'],
          },
          {
            network_transaction_id: 'hotel',
            created_at: ISO_UTC,
            event_count: 2,
            position: { hold_cents: 0, posted_cents: 24000 },
            anomalies: [],
          },
        ],
      },
    });
  });

  it('AC2: a company with no purchases gives an empty list', async () => {
    const companyId = await fundedCompany(pool, 100000);

    expect(await read(`/companies/${companyId}/transactions`)).toStrictEqual({
      status: 200,
      body: { transactions: [] },
    });
  });

  it('AC2: keeps the newest 100', async () => {
    const companyId = await fundedCompany(pool, 0);
    await pool.query(
      `INSERT INTO card_transactions (network_transaction_id, company_id, created_at)
       SELECT 'n' || n, $1, '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 second'
       FROM generate_series(1, 101) AS n`,
      [companyId],
    );

    const { body } = await read(`/companies/${companyId}/transactions`);

    const ids = (body as { transactions: { network_transaction_id: string }[] }).transactions.map(
      (transaction) => transaction.network_transaction_id,
    );
    expect(ids).toEqual(Array.from({ length: 100 }, (_, index) => `n${101 - index}`));
  });

  it.each([
    ['unknown', '3b241101-e2bb-4255-8caf-4136c566a962'],
    ['malformed', 'not-a-uuid'],
  ])('AC3: an %s id returns 404 company_not_found', async (_case, id) => {
    expect(await read(`/companies/${id}/transactions`)).toStrictEqual({
      status: 404,
      body: { error: 'company_not_found' },
    });
  });
});

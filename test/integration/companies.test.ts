import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { buildServer } from '../../src/http/server.ts';
import { getAccountBalances } from '../../src/ledger/balances.ts';
import { createCompany } from '../../src/ledger/companies.ts';
import { countAllRows, truncateLedger } from '../support/database.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMPTY = { companies: 0, accounts: 0, card_events: 0, card_transactions: 0, transfers: 0 };

const pool = createPool(loadConfig().DATABASE_URL);
let app: FastifyInstance;

beforeEach(async () => {
  await truncateLedger(pool);
  app = buildServer({
    pingDatabase: async () => true,
    createCompany: (input) => createCompany(pool, input),
  });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

function postCompany(payload: unknown) {
  return app.inject({ method: 'POST', url: '/companies', payload: payload as object });
}

describe('POST /companies', () => {
  it('AC5: onboarding with 100000 creates company, four accounts and one funding transfer', async () => {
    const response = await postCompany({ name: 'Acme', initial_funding_cents: 100000 });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(Object.keys(body).sort()).toEqual(['id', 'initial_funding_cents', 'name']);
    expect(body).toEqual({
      id: expect.stringMatching(UUID),
      name: 'Acme',
      initial_funding_cents: 100000,
    });

    expect(await countAllRows(pool)).toEqual({ ...EMPTY, companies: 1, accounts: 4, transfers: 1 });

    const accounts = await pool.query<{ type: string }>(
      'SELECT type FROM accounts WHERE company_id = $1 ORDER BY type',
      [body.id],
    );
    expect(accounts.rows.map((row) => row.type)).toEqual([
      'available',
      'funding',
      'pending',
      'settlement',
    ]);

    const transfer = await pool.query<{
      from_type: string;
      to_type: string;
      amount_cents: string;
      card_transaction_id: string | null;
    }>(
      `SELECT f.type AS from_type, t.type AS to_type, tr.amount_cents, tr.card_transaction_id
       FROM transfers tr
       JOIN accounts f ON f.id = tr.from_account_id
       JOIN accounts t ON t.id = tr.to_account_id
       WHERE f.company_id = $1`,
      [body.id],
    );
    expect(transfer.rows).toEqual([
      {
        from_type: 'funding',
        to_type: 'available',
        amount_cents: '100000',
        card_transaction_id: null,
      },
    ]);

    const balances = await getAccountBalances(pool, body.id);
    expect(balances).toEqual({ available: 100000, pending: 0, settlement: 0, funding: -100000 });
    expect(balances.available + balances.pending + balances.settlement + balances.funding).toBe(0);
  });

  it('AC6: zero initial funding creates no transfer and all balances are 0', async () => {
    const response = await postCompany({ name: 'Zero Co', initial_funding_cents: 0 });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toEqual({
      id: expect.stringMatching(UUID),
      name: 'Zero Co',
      initial_funding_cents: 0,
    });
    expect(await countAllRows(pool)).toEqual({ ...EMPTY, companies: 1, accounts: 4 });
    expect(await getAccountBalances(pool, body.id)).toEqual({
      available: 0,
      pending: 0,
      settlement: 0,
      funding: 0,
    });
  });

  const invalidBodies: Array<[string, unknown]> = [
    ['initial_funding_cents missing', { name: 'Acme' }],
    ['initial_funding_cents negative', { name: 'Acme', initial_funding_cents: -1 }],
    ['initial_funding_cents float', { name: 'Acme', initial_funding_cents: 100.5 }],
    ['initial_funding_cents string', { name: 'Acme', initial_funding_cents: '100' }],
    [
      'initial_funding_cents above MAX_SAFE_INTEGER',
      { name: 'Acme', initial_funding_cents: Number.MAX_SAFE_INTEGER + 1 },
    ],
    ['name missing', { initial_funding_cents: 100 }],
    ['name empty', { name: '', initial_funding_cents: 100 }],
    ['name not a string', { name: 42, initial_funding_cents: 100 }],
    ['name containing a NUL character', { name: 'Ac\u0000me', initial_funding_cents: 100 }],
    ['name longer than 200 chars', { name: 'x'.repeat(201), initial_funding_cents: 100 }],
    ['unknown extra field', { name: 'Acme', initial_funding_cents: 100, currency: 'USD' }],
    ['body is an array', [{ name: 'Acme', initial_funding_cents: 100 }]],
  ];

  it.each(invalidBodies)(
    'AC7: rejects invalid body (%s) with 422 and writes nothing',
    async (_, payload) => {
      const response = await postCompany(payload);

      expect(response.statusCode).toBe(422);
      const body = response.json();
      expect(body.error).toBe('invalid_payload');
      expect(Array.isArray(body.issues)).toBe(true);
      expect(body.issues.length).toBeGreaterThan(0);
      expect(await countAllRows(pool)).toEqual(EMPTY);
    },
  );

  const unparseableBodies: Array<[string, number, string | undefined, string]> = [
    ['malformed JSON', 400, 'application/json', '{"name":"Acme",'],
    ['empty body with a JSON content type', 400, 'application/json', ''],
    [
      'unsupported content type',
      415,
      'application/x-www-form-urlencoded',
      'name=Acme&initial_funding_cents=100',
    ],
  ];

  it('AC7: rejects a text/plain body with 422 invalid_payload and writes nothing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/companies',
      headers: { 'content-type': 'text/plain' },
      body: '{"name":"Acme","initial_funding_cents":100}',
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe('invalid_payload');
    expect(await countAllRows(pool)).toEqual(EMPTY);
  });

  it.each(unparseableBodies)(
    'AC7: rejects an unparseable body (%s) with %i bad_request and writes nothing',
    async (_, status, contentType, rawBody) => {
      const response = await app.inject({
        method: 'POST',
        url: '/companies',
        headers: contentType === undefined ? {} : { 'content-type': contentType },
        body: rawBody,
      });

      expect(response.statusCode).toBe(status);
      const body = response.json();
      expect(body.error).toBe('bad_request');
      expect(typeof body.message).toBe('string');
      expect(await countAllRows(pool)).toEqual(EMPTY);
    },
  );

  it('AC7: onboarding is atomic when an insert fails', async () => {
    await pool.query(`
      CREATE FUNCTION test_fail_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'forced failure in transfers insert';
      END;
      $$;
      CREATE TRIGGER test_fail_transfer BEFORE INSERT ON transfers
        FOR EACH ROW EXECUTE FUNCTION test_fail_transfer();
    `);
    try {
      const response = await postCompany({ name: 'Acme', initial_funding_cents: 100000 });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'internal_error' });
      expect(response.body).not.toMatch(/forced failure|transfers|INSERT|at /);
      expect(await countAllRows(pool)).toEqual(EMPTY);
    } finally {
      await pool.query(`
        DROP TRIGGER IF EXISTS test_fail_transfer ON transfers;
        DROP FUNCTION IF EXISTS test_fail_transfer();
      `);
    }
  });
});

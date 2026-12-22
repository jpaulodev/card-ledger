import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { truncateLedger } from '../support/database.ts';
import { balance, buildLedgerApp, eventBody, fundedCompany } from '../support/ledger-app.ts';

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

describe('GET /companies/:id/balance', () => {
  it.each([0, 100000])(
    'AC7: a company funded with %i and no events has only that available',
    async (funding) => {
      const companyId = await fundedCompany(pool, funding);
      await fundedCompany(pool, 555); // Another company's money must not leak in.

      const response = await app.inject(`/companies/${companyId}/balance`);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toStrictEqual(balance(funding, 0, 0));
    },
  );

  it('AC7: available goes negative when an unfunded company has a final capture of 5000', async () => {
    const companyId = await fundedCompany(pool, 0);
    const capture = eventBody(companyId, { type: 'capture', amount_cents: 5000 });
    const posted = await app.inject({ method: 'POST', url: '/events', payload: capture });
    expect(posted.statusCode).toBe(201);

    const response = await app.inject(`/companies/${companyId}/balance`);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual(balance(-5000, 0, 5000));
  });

  it.each([
    ['unknown', '3b241101-e2bb-4255-8caf-4136c566a962'],
    ['malformed', 'not-a-uuid'],
    ['malformed, longer than the default router limit', 'x'.repeat(500)],
    ['malformed, containing an encoded NUL', 'a%00b'],
  ])('AC7: an %s id returns 404 company_not_found', async (_, id) => {
    const response = await app.inject(`/companies/${id}/balance`);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toStrictEqual({ error: 'company_not_found' });
  });
});

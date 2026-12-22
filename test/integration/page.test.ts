import { readdirSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { FUNDING_CENTS, planChaos } from '../../web/chaos-plan.js';
import { truncateLedger } from '../support/database.ts';
import { balance, buildLedgerApp, fundedCompany } from '../support/ledger-app.ts';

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

describe('dashboard page', () => {
  it('AC4: / is the page', async () => {
    const response = await app.inject('/');

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(response.body).toContain('<title>Card Ledger</title>');
  });

  it('AC4: every other file of web/ is served with its type', async () => {
    const files = readdirSync(new URL('../../web/', import.meta.url));
    expect(files).toContain('app.js');
    for (const file of files.filter((name) => name !== 'index.html')) {
      const response = await app.inject(`/${file}`);

      expect(response.statusCode, file).toBe(200);
      expect(response.headers['content-type']).toBe(
        `text/${file.endsWith('.css') ? 'css' : 'javascript'}; charset=utf-8`,
      );
    }
  });

  it.each(['/package.json', '/web/app.js', '/..%2fpackage.json', '/../package.json'])(
    'AC4: %s is not served',
    async (url) => {
      expect((await app.inject(url)).statusCode).toBe(404);
    },
  );
});
describe('dashboard chaos plan', () => {
  it('AC6: sends 130 events of 60 purchases and 39 copies, shuffled', () => {
    const { purchases, deliveries, expected } = planChaos('run');

    const ids = deliveries.map((delivery) => delivery.event_id);
    expect(new Set(purchases).size).toBe(60);
    expect(new Set(ids).size).toBe(130);
    expect(ids).toHaveLength(169);
    expect(expected.duplicates).toBe(39);
    expect(planChaos('run').deliveries.map((delivery) => delivery.event_id)).not.toEqual(ids);
  });

  it('AC6: the real server ends with exactly the balance and duplicates it expects', async () => {
    const companyId = await fundedCompany(pool, FUNDING_CENTS);
    const { deliveries, expected } = planChaos('run');

    const responses = await Promise.all(
      deliveries.map((delivery) =>
        app.inject({
          method: 'POST',
          url: '/events',
          payload: {
            ...delivery,
            company_id: companyId,
            currency: 'USD',
            occurred_at: '2026-12-22T10:00:00Z',
          },
        }),
      ),
    );

    const statuses = responses.map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 201)).toHaveLength(130);
    expect(statuses.filter((status) => status === 200)).toHaveLength(expected.duplicates);
    // By hand, for ten rounds: holds 60 + 30, posted 240 + 4.50 + 80 + 170 dollars.
    const byHand = balance(1_000_000 - 90_000 - 494_500, 90_000, 494_500);
    expect((await app.inject(`/companies/${companyId}/balance`)).json()).toStrictEqual(byHand);
    const { duplicates: _, ...expectedBalance } = expected;
    expect(expectedBalance).toStrictEqual(byHand);
    expect((await app.inject('/invariants')).json()).toMatchObject({ ok: true });
  });
});

import { readdirSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { truncateLedger } from '../support/database.ts';
import { buildLedgerApp } from '../support/ledger-app.ts';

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

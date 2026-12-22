import type pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool, pingDatabase } from '../../src/db/pool.ts';
import { buildServer } from '../../src/http/server.ts';

const UNREACHABLE_DATABASE_URL = 'postgres://ledger:ledger@127.0.0.1:1/ledger';

// /health never touches the ledger; the stubs only satisfy ServerDeps.
const unused = async () => {
  throw new Error('ledger use cases are not used by the health tests');
};
const ledgerStubs = {
  createCompany: unused,
  getCompanyBalance: unused,
  ingestEvent: unused,
  checkInvariants: unused,
  getTransactionDetail: unused,
  listCompanies: unused,
  listCompanyTransactions: unused,
};

describe('GET /health', () => {
  const pools: pg.Pool[] = [];

  function poolFor(databaseUrl: string): pg.Pool {
    const pool = createPool(databaseUrl);
    pools.push(pool);
    return pool;
  }

  afterAll(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
  });

  it("AC1: returns 200 {status:'ok',database:'up'} when select 1 succeeds", async () => {
    const pool = poolFor(loadConfig().DATABASE_URL);
    const app = buildServer({ pingDatabase: () => pingDatabase(pool), ...ledgerStubs });

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.json()).toEqual({ status: 'ok', database: 'up' });
    await app.close();
  });

  it("AC2: returns 503 {status:'degraded',database:'down'} when the database is unreachable", async () => {
    const pool = poolFor(UNREACHABLE_DATABASE_URL);
    const app = buildServer({ pingDatabase: () => pingDatabase(pool), ...ledgerStubs });

    const startedAt = performance.now();
    const first = await app.inject({ method: 'GET', url: '/health' });
    const elapsedMs = performance.now() - startedAt;

    expect(first.statusCode).toBe(503);
    expect(first.headers['content-type']).toMatch(/^application\/json/);
    // toEqual on the exact object proves no message, stack or connection details leak.
    expect(first.json()).toEqual({ status: 'degraded', database: 'down' });
    expect(elapsedMs).toBeLessThan(5000);

    const second = await app.inject({ method: 'GET', url: '/health' });
    expect(second.statusCode).toBe(503);
    expect(second.json()).toEqual({ status: 'degraded', database: 'down' });
    await app.close();
  });

  it('AC3: buildServer is exercised with inject without listening', async () => {
    const app = buildServer({ pingDatabase: async () => true, ...ledgerStubs });

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(app.server.listening).toBe(false);
    await app.close();
  });
});

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { readSnapshot } from '../../src/db/snapshot.ts';
import { truncateLedger } from '../support/database.ts';

const COUNT_COMPANIES = 'SELECT count(*)::int AS count FROM companies';

// One connection, so a client that is not given back or not replaced blocks the next checkout.
const appPool = createPool(loadConfig().DATABASE_URL);
appPool.options.max = 1;
const pool = createPool(loadConfig().DATABASE_URL);

beforeEach(async () => {
  await truncateLedger(pool);
});

afterAll(async () => {
  await Promise.all([appPool.end(), pool.end()]);
});

describe('readSnapshot', () => {
  it('AC6: every statement sees the same data, whatever commits in between', async () => {
    const counts = await readSnapshot(appPool, async (client) => {
      const before = await client.query(COUNT_COMPANIES);
      await pool.query(`INSERT INTO companies (name) VALUES ('Acme')`);
      const after = await client.query(COUNT_COMPANIES);
      return [before.rows[0], after.rows[0]];
    });

    expect(counts).toEqual([{ count: 0 }, { count: 0 }]);
    expect((await appPool.query(COUNT_COMPANIES)).rows).toEqual([{ count: 1 }]);
  });

  it('AC6: writing is refused, and the client is usable afterwards', async () => {
    await expect(
      readSnapshot(appPool, (client) =>
        client.query(`INSERT INTO companies (name) VALUES ('Acme')`),
      ),
    ).rejects.toThrow('read-only transaction');

    expect((await appPool.query(COUNT_COMPANIES)).rows).toEqual([{ count: 0 }]);
  });

  it('AC6: a connection lost while reading rejects, and the client is replaced', async () => {
    await expect(
      readSnapshot(appPool, async (client) => {
        const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
        await pool.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
        return client.query(COUNT_COMPANIES);
      }),
    ).rejects.toThrow();

    expect((await appPool.query(COUNT_COMPANIES)).rows).toEqual([{ count: 0 }]);
  });
});

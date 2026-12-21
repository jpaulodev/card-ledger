import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';

export const LEDGER_TABLES = [
  'companies',
  'accounts',
  'card_events',
  'card_transactions',
  'transfers',
] as const;

export type LedgerTable = (typeof LEDGER_TABLES)[number];

/** Empties every ledger table in one statement; foreign keys block a partial truncate. */
export async function truncateLedger(pool: pg.Pool): Promise<void> {
  await pool.query(`TRUNCATE ${LEDGER_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
}

export async function countRows(pool: pg.Pool, table: LedgerTable): Promise<number> {
  // Table names cannot be parameters; `table` is restricted to the constant list above.
  const { rows } = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${table}`,
  );
  return rows[0]?.count ?? 0;
}

export async function countAllRows(pool: pg.Pool): Promise<Record<LedgerTable, number>> {
  const entries = await Promise.all(
    LEDGER_TABLES.map(async (table) => [table, await countRows(pool, table)] as const),
  );
  return Object.fromEntries(entries) as Record<LedgerTable, number>;
}

export interface ScratchDatabase {
  url: string;
  pool: pg.Pool;
  drop: () => Promise<void>;
}

/**
 * Creates an empty throwaway database next to DATABASE_URL, so migration tests never touch the
 * developer's database. The docker `ledger` user is a superuser and may create databases.
 */
export async function createScratchDatabase(): Promise<ScratchDatabase> {
  const baseUrl = loadConfig().DATABASE_URL;
  const name = `ledger_migrate_test_${randomBytes(6).toString('hex')}`;
  await withAdminClient(baseUrl, (client) => client.query(`CREATE DATABASE ${name}`));

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const pool = createPool(url.toString());
  return {
    url: url.toString(),
    pool,
    drop: async () => {
      await pool.end();
      await withAdminClient(baseUrl, (client) =>
        client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
      );
    },
  };
}

async function withAdminClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  // A plain client without the app pool's 2 s query timeout: CREATE DATABASE can be slower.
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

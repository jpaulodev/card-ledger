import { loadConfig } from '../../src/config.ts';
import { migrate } from '../../src/db/migrate.ts';
import { createMigrationPool } from '../../src/db/pool.ts';

/** Brings DATABASE_URL up to date once before any test file runs. Idempotent; drops nothing. */
export default async function setup(): Promise<void> {
  const pool = createMigrationPool(loadConfig().DATABASE_URL);
  try {
    await migrate(pool);
  } finally {
    await pool.end();
  }
}

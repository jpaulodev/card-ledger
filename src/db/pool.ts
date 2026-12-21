import pg from 'pg';

// Keeps an unreachable or blackholed database from stalling /health past its 5 s budget.
const CONNECTION_TIMEOUT_MS = 2000;
const QUERY_TIMEOUT_MS = 2000;

/**
 * Creates the application's connection pool. `onIdleClientError` receives errors from idle
 * clients (e.g. Postgres restarting); without a listener they would crash the process.
 */
export function createPool(
  databaseUrl: string,
  onIdleClientError: (error: Error) => void = () => {
    // Default for tests and scripts: pg already discards the broken client, and the next
    // checkout reconnects, so there is nothing else to do here.
  },
): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  pool.on('error', onIdleClientError);
  return pool;
}

/**
 * Creates a pool for the migration runner. It keeps the connection timeout, so an unreachable
 * database still fails fast, but has no `query_timeout`: `pg_advisory_lock` must be able to wait
 * for another runner however long it takes, and a migration may legitimately run for minutes
 * (an index on a populated table). A client-side timeout would also abandon the statement while
 * Postgres keeps running it.
 */
export function createMigrationPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    max: 1,
  });
  pool.on('error', () => {
    // A broken idle client is discarded by pg; migrate() checks out a fresh one.
  });
  return pool;
}

/** Returns true when the database answers `select 1`, false on any failure. */
export async function pingDatabase(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('select 1');
    return true;
  } catch {
    return false;
  }
}

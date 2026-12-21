import pg from "pg";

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
  pool.on("error", onIdleClientError);
  return pool;
}

/** Returns true when the database answers `select 1`, false on any failure. */
export async function pingDatabase(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query("select 1");
    return true;
  } catch {
    return false;
  }
}

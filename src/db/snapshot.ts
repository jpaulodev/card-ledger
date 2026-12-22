import type pg from 'pg';

/**
 * Runs `read` in a read-only transaction whose statements all see the same data, so events
 * committed in between cannot make two reads disagree. Every query must use the given client.
 */
export async function readSnapshot<T>(
  pool: pg.Pool,
  read: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let clientBroken = false;
  // Same handling as `ingestEvent`: pg-pool does not listen for errors on checked-out clients,
  // and an unhandled one would crash the process.
  const onConnectionError = () => {
    clientBroken = true;
  };
  client.on('error', onConnectionError);
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await read(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      // The transaction may still be open: never reuse this connection.
      clientBroken = true;
    });
    throw error;
  } finally {
    client.removeListener('error', onConnectionError);
    client.release(clientBroken);
  }
}

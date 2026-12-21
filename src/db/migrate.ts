import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

const MIGRATION_FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;

// Arbitrary constant shared by every runner (tests, CLI, dev): two runners that both saw a
// version as missing would otherwise try to apply it twice.
export const MIGRATION_LOCK_KEY = 7_340_101;

interface MigrationFile {
  version: string;
  name: string;
  path: string;
}

/**
 * Applies every migration in `migrationsDir` that is not yet recorded in `schema_migrations`,
 * in ascending numeric order, each file in its own transaction. Returns the applied versions.
 * Stops at the first failing file: it is rolled back and later files are not attempted.
 *
 * Pass a pool from `createMigrationPool`: the app pool's client-side query timeout would make
 * the advisory lock give up instead of waiting for a concurrent runner.
 */
export async function migrate(
  pool: pg.Pool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  const migrations = await listMigrations(migrationsDir);
  const client = await pool.connect();
  let clientBroken = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        name text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const recorded = await client.query<{ version: string }>(
      'SELECT version FROM schema_migrations',
    );
    const done = new Set(recorded.rows.map((row) => row.version));

    const applied: string[] = [];
    for (const migration of migrations) {
      if (done.has(migration.version)) continue;
      await applyMigration(client, migration);
      applied.push(migration.version);
    }
    return applied;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } catch {
      // The session lock dies with the connection, and release(true) below destroys it.
      clientBroken = true;
    }
    client.release(clientBroken);
  }
}

async function applyMigration(client: pg.PoolClient, migration: MigrationFile): Promise<void> {
  const sql = await readFile(migration.path, 'utf8');
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [
      migration.version,
      migration.name,
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw new Error(`migration ${migration.name} failed`, { cause: error });
  }
}

async function listMigrations(dir: string): Promise<MigrationFile[]> {
  const entries = await readdir(dir);
  const migrations: MigrationFile[] = [];
  const byVersion = new Map<string, string>();
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const match = MIGRATION_FILE.exec(name);
    const version = match?.[1];
    if (version === undefined) {
      throw new Error(`invalid migration file name: ${name} (expected NNNN_name.sql)`);
    }
    const clash = byVersion.get(version);
    if (clash !== undefined) {
      throw new Error(`duplicate migration version ${version}: ${clash} and ${name}`);
    }
    byVersion.set(version, name);
    migrations.push({ version, name, path: join(dir, name) });
  }
  return migrations.sort((a, b) => Number.parseInt(a.version, 10) - Number.parseInt(b.version, 10));
}

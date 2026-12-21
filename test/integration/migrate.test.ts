import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_MIGRATIONS_DIR, migrate } from '../../src/db/migrate.ts';
import { createScratchDatabase, type ScratchDatabase } from '../support/database.ts';

const UNREACHABLE_DATABASE_URL = 'postgres://ledger:ledger@127.0.0.1:1/ledger';
const EXPECTED_TABLES = [
  'accounts',
  'card_events',
  'card_transactions',
  'companies',
  'schema_migrations',
  'transfers',
];

async function shippedVersions(): Promise<string[]> {
  const files = await readdir(DEFAULT_MIGRATIONS_DIR);
  return files
    .filter((file) => file.endsWith('.sql'))
    .map((file) => file.slice(0, 4))
    .sort();
}

async function publicTables(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' ORDER BY table_name`,
  );
  return rows.map((row) => row.table_name);
}

async function recordedVersions(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version',
  );
  return rows.map((row) => row.version);
}

async function migrationsDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ledger-migrations-'));
  for (const [name, sql] of Object.entries(files)) {
    await writeFile(join(dir, name), sql);
  }
  return dir;
}

interface CliResult {
  code: number | null;
  stdout: string;
}

async function runCli(databaseUrl: string, args: string[] = []): Promise<CliResult> {
  // Through npm, so the test also proves the `db:migrate` script wiring.
  const child = spawn('npm', ['run', '--silent', 'db:migrate', '--', ...args], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  const [code] = (await once(child, 'exit')) as [number | null];
  return { code, stdout };
}

describe('migrate', () => {
  const scratch: ScratchDatabase[] = [];
  const tempDirs: string[] = [];

  async function freshDatabase(): Promise<ScratchDatabase> {
    const database = await createScratchDatabase();
    scratch.push(database);
    return database;
  }

  async function tempMigrations(files: Record<string, string>): Promise<string> {
    const dir = await migrationsDir(files);
    tempDirs.push(dir);
    return dir;
  }

  afterAll(async () => {
    await Promise.all(scratch.map((database) => database.drop()));
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('AC1: applies all migrations to an empty database and records them', async () => {
    const { pool } = await freshDatabase();
    const expected = await shippedVersions();

    const applied = await migrate(pool);

    expect(applied).toEqual(expected);
    expect(applied).toContain('0001');
    expect(await publicTables(pool)).toEqual(expect.arrayContaining(EXPECTED_TABLES));
    expect(await recordedVersions(pool)).toEqual(expected);
  });

  it('AC1: second run applies nothing', async () => {
    const { pool } = await freshDatabase();
    await migrate(pool);
    const tablesBefore = await publicTables(pool);
    const versionsBefore = await recordedVersions(pool);

    const applied = await migrate(pool);

    expect(applied).toEqual([]);
    expect(await publicTables(pool)).toEqual(tablesBefore);
    expect(await recordedVersions(pool)).toEqual(versionsBefore);
  });

  it('AC1: applies files in numeric order, not directory order', async () => {
    const { pool } = await freshDatabase();
    // 0002 depends on 0001; 0010 depends on 0002. Lexical order of these names is numeric too,
    // so the assertion is on the recorded order rather than on a failure.
    const dir = await tempMigrations({
      '0010_c.sql': 'CREATE TABLE c (b_id int REFERENCES b (id));',
      '0001_a.sql': 'CREATE TABLE a (id int PRIMARY KEY);',
      '0002_b.sql': 'CREATE TABLE b (id int PRIMARY KEY, a_id int REFERENCES a (id));',
    });

    const applied = await migrate(pool, dir);

    expect(applied).toEqual(['0001', '0002', '0010']);
  });

  it('AC1: concurrent runs are serialized and apply each file once', async () => {
    const { pool } = await freshDatabase();

    const [first, second] = await Promise.all([migrate(pool), migrate(pool)]);

    const all = await shippedVersions();
    expect([...first, ...second].sort()).toEqual(all);
    expect(await recordedVersions(pool)).toEqual(all);
  });

  it('AC1: rejects a misnamed file or a duplicate version before applying anything', async () => {
    const { pool } = await freshDatabase();
    const misnamed = await tempMigrations({
      '0001_ok.sql': 'CREATE TABLE ok_a (id int);',
      '2_bad-name.sql': 'CREATE TABLE ok_b (id int);',
    });
    const duplicate = await tempMigrations({
      '0001_one.sql': 'CREATE TABLE dup_a (id int);',
      '0001_two.sql': 'CREATE TABLE dup_b (id int);',
    });

    await expect(migrate(pool, misnamed)).rejects.toThrow(/2_bad-name\.sql/);
    await expect(migrate(pool, duplicate)).rejects.toThrow(/0001/);
    expect(await publicTables(pool)).not.toEqual(expect.arrayContaining(['ok_a']));
    expect(await publicTables(pool)).not.toEqual(expect.arrayContaining(['dup_a']));
  });

  it('AC2: a failing migration rolls back and stops', async () => {
    const { pool } = await freshDatabase();
    const dir = await tempMigrations({
      '0001_ok.sql': 'CREATE TABLE a (id int PRIMARY KEY);',
      '0002_bad.sql': 'CREATE TABLE b (id int PRIMARY KEY);\nTHIS IS NOT SQL;',
      '0003_later.sql': 'CREATE TABLE c (id int PRIMARY KEY);',
    });

    await expect(migrate(pool, dir)).rejects.toThrow(/0002_bad\.sql/);

    const tables = await publicTables(pool);
    expect(tables).toContain('a');
    expect(tables).not.toContain('b');
    expect(tables).not.toContain('c');
    expect(await recordedVersions(pool)).toEqual(['0001']);
  });

  it('AC2: npm run db:migrate exits 0 when applying and when up to date', async () => {
    const { url } = await freshDatabase();

    const first = await runCli(url);
    expect(first.code).toBe(0);
    expect(first.stdout).toMatch(/applied.*0001/);

    const second = await runCli(url);
    expect(second.code).toBe(0);
    expect(second.stdout).toMatch(/nothing to apply/);
  }, 30_000);

  it('AC2: npm run db:migrate exits non-zero on a failed migration or unreachable DB', async () => {
    const { url } = await freshDatabase();
    const dir = await tempMigrations({ '0001_bad.sql': 'NOT SQL AT ALL;' });

    const failed = await runCli(url, [dir]);
    expect(failed.code).not.toBe(0);

    const unreachable = await runCli(UNREACHABLE_DATABASE_URL);
    expect(unreachable.code).not.toBe(0);
  }, 30_000);
});

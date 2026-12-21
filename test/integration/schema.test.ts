import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { countRows, truncateLedger } from '../support/database.ts';

const CHECK_VIOLATION = '23514';
const FOREIGN_KEY_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';

const pool = createPool(loadConfig().DATABASE_URL);

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await truncateLedger(pool);
});

async function sqlStateOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  throw new Error('expected the statement to be rejected');
}

interface Fixture {
  companyId: string;
  accounts: Record<'available' | 'pending' | 'settlement' | 'funding', string>;
  cardTransactionId: string;
}

async function seed(): Promise<Fixture> {
  const company = await pool.query<{ id: string }>(
    "INSERT INTO companies (name) VALUES ('Acme') RETURNING id",
  );
  const companyId = company.rows[0]?.id ?? '';
  const accountRows = await pool.query<{ id: string; type: keyof Fixture['accounts'] }>(
    `INSERT INTO accounts (company_id, type)
     SELECT $1, t FROM unnest(ARRAY['available', 'pending', 'settlement', 'funding']) AS t
     RETURNING id, type`,
    [companyId],
  );
  const accounts = Object.fromEntries(
    accountRows.rows.map((row) => [row.type, row.id]),
  ) as Fixture['accounts'];
  const transaction = await pool.query<{ id: string }>(
    `INSERT INTO card_transactions (network_transaction_id, company_id)
     VALUES ('ntx-1', $1) RETURNING id`,
    [companyId],
  );
  return { companyId, accounts, cardTransactionId: transaction.rows[0]?.id ?? '' };
}

function insertTransfer(
  from: string,
  to: string,
  amountCents: number,
  cardTransactionId: string | null = null,
): Promise<pg.QueryResult> {
  return pool.query(
    `INSERT INTO transfers (from_account_id, to_account_id, amount_cents, card_transaction_id)
     VALUES ($1, $2, $3, $4)`,
    [from, to, amountCents, cardTransactionId],
  );
}

interface EventOverrides {
  eventId?: string;
  type?: string;
  amountCents?: number;
  currency?: string;
  final?: boolean | null;
}

function insertEvent(companyId: string, overrides: EventOverrides = {}): Promise<pg.QueryResult> {
  const type = overrides.type ?? 'authorization';
  const final = overrides.final !== undefined ? overrides.final : type === 'capture' ? true : null;
  return pool.query(
    `INSERT INTO card_events
       (event_id, type, network_transaction_id, company_id, amount_cents, currency, final,
        occurred_at, payload_hash)
     VALUES ($1, $2, 'ntx-1', $3, $4, $5, $6, now(), 'hash')`,
    [
      overrides.eventId ?? 'evt-1',
      type,
      companyId,
      overrides.amountCents ?? 30000,
      overrides.currency ?? 'USD',
      final,
    ],
  );
}

describe('schema constraints', () => {
  it('AC3: transfers reject amount_cents of 0 or negative (23514)', async () => {
    const { accounts } = await seed();

    expect(await sqlStateOf(insertTransfer(accounts.funding, accounts.available, 0))).toBe(
      CHECK_VIOLATION,
    );
    expect(await sqlStateOf(insertTransfer(accounts.funding, accounts.available, -1))).toBe(
      CHECK_VIOLATION,
    );
  });

  it('AC3: transfers reject from_account_id = to_account_id (23514)', async () => {
    const { accounts } = await seed();

    expect(await sqlStateOf(insertTransfer(accounts.available, accounts.available, 100))).toBe(
      CHECK_VIOLATION,
    );
  });

  it('AC3: transfers reject unknown accounts or card transaction (23503)', async () => {
    const { accounts } = await seed();
    const unknown = randomUUID();

    expect(await sqlStateOf(insertTransfer(unknown, accounts.available, 100))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
    expect(await sqlStateOf(insertTransfer(accounts.funding, unknown, 100))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
    expect(
      await sqlStateOf(insertTransfer(accounts.funding, accounts.available, 100, unknown)),
    ).toBe(FOREIGN_KEY_VIOLATION);
  });

  it('AC3: transfers accept a NULL card_transaction_id and a known one', async () => {
    const { accounts, cardTransactionId } = await seed();

    await insertTransfer(accounts.funding, accounts.available, 100, null);
    await insertTransfer(accounts.available, accounts.pending, 50, cardTransactionId);

    expect(await countRows(pool, 'transfers')).toBe(2);
  });

  it('AC3: accounts reject a second account of the same type per company (23505)', async () => {
    const { companyId } = await seed();

    const duplicate = pool.query("INSERT INTO accounts (company_id, type) VALUES ($1, 'pending')", [
      companyId,
    ]);

    expect(await sqlStateOf(duplicate)).toBe(UNIQUE_VIOLATION);
  });

  it('AC3: accounts reject a type outside the four known types (23514)', async () => {
    const company = await pool.query<{ id: string }>(
      "INSERT INTO companies (name) VALUES ('Other') RETURNING id",
    );

    const invalid = pool.query("INSERT INTO accounts (company_id, type) VALUES ($1, 'savings')", [
      company.rows[0]?.id,
    ]);

    expect(await sqlStateOf(invalid)).toBe(CHECK_VIOLATION);
  });

  it('AC3: card_events reject a duplicate event_id (23505)', async () => {
    const { companyId } = await seed();
    await insertEvent(companyId, { eventId: 'evt-dup' });

    expect(await sqlStateOf(insertEvent(companyId, { eventId: 'evt-dup' }))).toBe(UNIQUE_VIOLATION);
  });

  it('AC3: card_events reject amount_cents of 0 or negative (23514)', async () => {
    const { companyId } = await seed();

    expect(await sqlStateOf(insertEvent(companyId, { eventId: 'e0', amountCents: 0 }))).toBe(
      CHECK_VIOLATION,
    );
    expect(await sqlStateOf(insertEvent(companyId, { eventId: 'e1', amountCents: -5 }))).toBe(
      CHECK_VIOLATION,
    );
  });

  it("AC3: card_events reject a currency other than 'USD' (23514)", async () => {
    const { companyId } = await seed();

    expect(await sqlStateOf(insertEvent(companyId, { currency: 'EUR' }))).toBe(CHECK_VIOLATION);
  });

  it('AC3: card_events store final for captures only (23514 otherwise)', async () => {
    const { companyId } = await seed();

    await insertEvent(companyId, { eventId: 'cap', type: 'capture', final: false });
    expect(
      await sqlStateOf(
        insertEvent(companyId, { eventId: 'cap-null', type: 'capture', final: null }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlStateOf(
        insertEvent(companyId, { eventId: 'auth-final', type: 'authorization', final: true }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(await sqlStateOf(insertEvent(companyId, { eventId: 'x', type: 'chargeback' }))).toBe(
      CHECK_VIOLATION,
    );
  });

  it('AC3: card_transactions reject a duplicate network_transaction_id (23505)', async () => {
    const { companyId } = await seed();

    const duplicate = pool.query(
      `INSERT INTO card_transactions (network_transaction_id, company_id) VALUES ('ntx-1', $1)`,
      [companyId],
    );

    expect(await sqlStateOf(duplicate)).toBe(UNIQUE_VIOLATION);
  });

  it('AC3: all money columns are bigint', async () => {
    const { rows } = await pool.query<{
      table_name: string;
      column_name: string;
      data_type: string;
    }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name LIKE '%cents'
       ORDER BY table_name, column_name`,
    );

    expect(rows.map((row) => `${row.table_name}.${row.column_name}`)).toEqual([
      'card_events.amount_cents',
      'transfers.amount_cents',
    ]);
    for (const row of rows) {
      expect(row.data_type).toBe('bigint');
    }
  });
});

describe('card_events immutability', () => {
  async function storedEvent(): Promise<unknown> {
    const { rows } = await pool.query("SELECT * FROM card_events WHERE event_id = 'evt-1'");
    return rows[0];
  }

  it('AC4: UPDATE on card_events is rejected and the row is unchanged', async () => {
    const { companyId } = await seed();
    await insertEvent(companyId);
    const before = await storedEvent();

    await expect(
      pool.query("UPDATE card_events SET amount_cents = 1 WHERE event_id = 'evt-1'"),
    ).rejects.toThrow(/append-only/);

    expect(await storedEvent()).toEqual(before);
  });

  it('AC4: DELETE on card_events is rejected and the row is unchanged', async () => {
    const { companyId } = await seed();
    await insertEvent(companyId);
    const before = await storedEvent();

    await expect(pool.query("DELETE FROM card_events WHERE event_id = 'evt-1'")).rejects.toThrow(
      /append-only/,
    );

    expect(await storedEvent()).toEqual(before);
    expect(await countRows(pool, 'card_events')).toBe(1);
  });

  it('AC4: TRUNCATE still works', async () => {
    const { companyId } = await seed();
    await insertEvent(companyId);

    await truncateLedger(pool);

    expect(await countRows(pool, 'card_events')).toBe(0);
  });
});

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { project } from '../../src/domain/project.ts';
import type { CardEvent } from '../../src/domain/types.ts';
import { countAllRows, truncateLedger } from '../support/database.ts';
import {
  balance,
  buildLedgerApp,
  type EventBody,
  eventBody,
  fundedCompany,
} from '../support/ledger-app.ts';

// The app gets its own pool, so the tests can inspect and block it from outside.
const appPool = createPool(loadConfig().DATABASE_URL);
const pool = createPool(loadConfig().DATABASE_URL);
let app: FastifyInstance;
let baseUrl: string;
let companyId: string;

beforeEach(async () => {
  await truncateLedger(pool);
  companyId = await fundedCompany(pool, 100000);
  app = buildLedgerApp(appPool);
  baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await Promise.all([appPool.end(), pool.end()]);
});

async function post(body: EventBody): Promise<number> {
  const response = await fetch(`${baseUrl}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await response.arrayBuffer();
  return response.status;
}

async function readBalance(): Promise<unknown> {
  return (await fetch(`${baseUrl}/companies/${companyId}/balance`)).json();
}

function countStatuses(statuses: number[]): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const status of statuses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
}

function captureOf1000(index: number): EventBody {
  return eventBody(companyId, {
    event_id: `cap-${index}`,
    type: 'capture',
    amount_cents: 1000,
    final: false,
  });
}

/** The position `project` gives for the stored events, to compare with the ledger. */
async function projectStoredEvents() {
  const { rows } = await pool.query<{ type: string; amount: number; final: boolean | null }>(
    'SELECT type, amount_cents::int AS amount, final FROM card_events',
  );
  return project(
    rows.map((row) => ({ type: row.type, amountCents: row.amount, final: row.final }) as CardEvent),
  );
}

/** Runs `whileLocked` while another session holds the lock on the `ntx-1` transaction row. */
async function withTransactionRowLocked(whileLocked: () => Promise<void>): Promise<void> {
  const blocker = await pool.connect();
  try {
    await blocker.query('BEGIN');
    const { rowCount } = await blocker.query(
      `SELECT 1 FROM card_transactions WHERE network_transaction_id = 'ntx-1' FOR UPDATE`,
    );
    expect(rowCount).toBe(1);
    await whileLocked();
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
}

async function waitForLockWaiters(count: number): Promise<number[]> {
  const deadline = Date.now() + 1500; // Inside the pool's 2 s query timeout.
  for (;;) {
    const { rows }: pg.QueryResult<{ pid: number }> = await pool.query(
      `SELECT pid FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows.length === count) return rows.map((row) => row.pid);
    if (Date.now() > deadline) throw new Error(`${rows.length} lock waiters, expected ${count}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('POST /events under concurrency', () => {
  it('AC5: 20 simultaneous copies of one new event apply the money once', async () => {
    const statuses = await Promise.all(
      Array.from({ length: 20 }, () => post(eventBody(companyId))),
    );

    expect(countStatuses(statuses)).toEqual({ 201: 1, 200: 19 });
    expect(await readBalance()).toEqual(balance(70000, 30000, 0));
    // Two transfers: the funding and one hold.
    expect(await countAllRows(pool)).toEqual({
      companies: 1,
      accounts: 4,
      card_events: 1,
      card_transactions: 1,
      transfers: 2,
    });
  });

  it('AC5: 19 distinct captures, each sent twice at once, are each applied exactly once', async () => {
    expect(await post(eventBody(companyId))).toBe(201);
    const captures = Array.from({ length: 19 }, (_, index) => captureOf1000(index));

    const statuses = await Promise.all([...captures, ...captures].map(post));

    expect(countStatuses(statuses)).toEqual({ 201: 19, 200: 19 });
    expect(await readBalance()).toEqual(balance(70000, 11000, 19000));
    expect(await countAllRows(pool)).toMatchObject({ card_events: 20, card_transactions: 1 });
    expect(await projectStoredEvents()).toMatchObject({ holdCents: 11000, postedCents: 19000 });
  });

  it('AC5: two events forced to wait on the same transaction both see each other', async () => {
    expect(await post(eventBody(companyId))).toBe(201);

    // Both release the hold. If either missed the other's event, it would be released twice and
    // pending would go negative; two plain captures would add up correctly even from stale reads.
    const events = [
      eventBody(companyId, { event_id: 'cap', type: 'capture', amount_cents: 24000 }),
      eventBody(companyId, { event_id: 'rev', type: 'reversal', amount_cents: 5000 }),
    ];
    let responses: Promise<number[]> = Promise.resolve([]);
    await withTransactionRowLocked(async () => {
      responses = Promise.all(events.map(post));
      await waitForLockWaiters(2);
    });

    expect(await responses).toEqual([201, 201]);
    expect(await readBalance()).toEqual(balance(76000, 0, 24000));
  });

  it('AC5: a connection lost mid-ingestion gives 500, and the retry is applied once', async () => {
    expect(await post(eventBody(companyId))).toBe(201);

    await withTransactionRowLocked(async () => {
      const response = post(captureOf1000(1));
      const [pid] = await waitForLockWaiters(1);
      await pool.query('SELECT pg_terminate_backend($1)', [pid]);
      expect(await response).toBe(500);
    });

    expect(await countAllRows(pool)).toMatchObject({ card_events: 1 });
    expect(await post(captureOf1000(1))).toBe(201);
    expect(await readBalance()).toEqual(balance(70000, 29000, 1000));
  });

  it('AC5: a client stuck past the query timeout leaves the pool, and the retry is applied', async () => {
    expect(await post(eventBody(companyId))).toBe(201);
    const poolSize = appPool.totalCount;

    await withTransactionRowLocked(async () => {
      // The lock wait times out after 2 s and the ROLLBACK queued behind it after 2 s more.
      expect(await post(captureOf1000(1))).toBe(500);
      expect(appPool.totalCount).toBe(poolSize - 1);
    });

    expect(await post(captureOf1000(1))).toBe(201);
    expect(await readBalance()).toEqual(balance(70000, 29000, 1000));
  }, 15_000);
});

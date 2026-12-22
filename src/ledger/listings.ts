import type pg from 'pg';
import { readSnapshot } from '../db/snapshot.ts';
import { project } from '../domain/project.ts';
import type { CardEvent, Projection } from '../domain/types.ts';
import { type CardEventRow, toCardEvent } from './events.ts';

/** Both lists feed a page, not a report, so they are capped instead of paged (SPEC A8). */
const LIST_LIMIT = 100;

export interface CompanySummary {
  id: string;
  name: string;
  createdAt: Date;
}

export type ListCompanies = () => Promise<CompanySummary[]>;

/** The newest companies, newest first. */
export async function listCompanies(pool: pg.Pool): Promise<CompanySummary[]> {
  const { rows } = await pool.query<{ id: string; name: string; created_at: Date }>(
    'SELECT id, name, created_at FROM companies ORDER BY created_at DESC, id LIMIT $1',
    [LIST_LIMIT],
  );
  return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at }));
}

export interface TransactionSummary {
  networkTransactionId: string;
  /** When the first event of the purchase was stored. */
  createdAt: Date;
  eventCount: number;
  projection: Projection;
}

export type ListCompanyTransactions = (companyId: string) => Promise<TransactionSummary[] | null>;

/** A company's newest purchases, newest first, or null when there is no such company. */
export async function listCompanyTransactions(
  pool: pg.Pool,
  companyId: string,
): Promise<TransactionSummary[] | null> {
  return readSnapshot(pool, async (client) => {
    const company = await client.query('SELECT 1 FROM companies WHERE id = $1', [companyId]);
    if (company.rowCount === 0) return null;

    const { rows: transactions } = await client.query<{ id: string; created_at: Date }>(
      `SELECT network_transaction_id AS id, created_at
       FROM card_transactions
       WHERE company_id = $1
       ORDER BY created_at DESC, network_transaction_id COLLATE "C"
       LIMIT $2`,
      [companyId, LIST_LIMIT],
    );
    const events = await loadEventsByTransaction(
      client,
      transactions.map((transaction) => transaction.id),
    );
    return transactions.map(({ id, created_at }) => {
      const own = events.get(id) ?? [];
      return {
        networkTransactionId: id,
        createdAt: created_at,
        eventCount: own.length,
        projection: project(own),
      };
    });
  });
}

/** One query for the whole list, instead of one per purchase. */
async function loadEventsByTransaction(
  client: pg.PoolClient,
  networkTransactionIds: string[],
): Promise<Map<string, CardEvent[]>> {
  const { rows } = await client.query<CardEventRow & { network_transaction_id: string }>(
    `SELECT network_transaction_id, type, amount_cents, final
     FROM card_events
     WHERE network_transaction_id = ANY($1::text[])`,
    [networkTransactionIds],
  );
  const events = new Map<string, CardEvent[]>();
  for (const row of rows) {
    const own = events.get(row.network_transaction_id);
    if (own === undefined) events.set(row.network_transaction_id, [toCardEvent(row)]);
    else own.push(toCardEvent(row));
  }
  return events;
}

import type pg from 'pg';
import { readSnapshot } from '../db/snapshot.ts';
import type { AccountType } from '../domain/accounts.ts';
import { project } from '../domain/project.ts';
import type { CardEvent, Projection } from '../domain/types.ts';
import { type CardEventRow, toCardEvent } from './events.ts';
import { parseCents } from './money.ts';

export type RecordedEvent = CardEvent & {
  eventId: string;
  currency: string;
  occurredAt: Date;
  receivedAt: Date;
};

export interface RecordedTransfer {
  /** A bigint in the database, so it stays a string. */
  id: string;
  from: AccountType;
  to: AccountType;
  amountCents: number;
  createdAt: Date;
}

export interface TransactionDetail {
  networkTransactionId: string;
  companyId: string;
  /** What the events add up to. Comparing it with the transfers is the invariant checker's job. */
  projection: Projection;
  events: RecordedEvent[];
  transfers: RecordedTransfer[];
}

export type GetTransactionDetail = (
  networkTransactionId: string,
) => Promise<TransactionDetail | null>;

/** One purchase as a single snapshot of the ledger, or null when there is no such transaction. */
export async function getTransactionDetail(
  pool: pg.Pool,
  networkTransactionId: string,
): Promise<TransactionDetail | null> {
  return readSnapshot(pool, async (client) => {
    const { rows } = await client.query<{ id: string; company_id: string }>(
      'SELECT id, company_id FROM card_transactions WHERE network_transaction_id = $1',
      [networkTransactionId],
    );
    const transaction = rows[0];
    if (transaction === undefined) return null;

    const events = await loadRecordedEvents(client, networkTransactionId);
    return {
      networkTransactionId,
      companyId: transaction.company_id,
      projection: project(events),
      events,
      transfers: await loadTransfers(client, transaction.id),
    };
  });
}

async function loadRecordedEvents(
  client: pg.PoolClient,
  networkTransactionId: string,
): Promise<RecordedEvent[]> {
  const { rows } = await client.query<
    CardEventRow & { event_id: string; currency: string; occurred_at: Date; received_at: Date }
  >(
    `SELECT event_id, type, amount_cents, currency, final, occurred_at, received_at
     FROM card_events
     WHERE network_transaction_id = $1
     ORDER BY received_at, event_id COLLATE "C"`,
    [networkTransactionId],
  );
  return rows.map((row) => ({
    ...toCardEvent(row),
    eventId: row.event_id,
    currency: row.currency,
    occurredAt: row.occurred_at,
    receivedAt: row.received_at,
  }));
}

async function loadTransfers(
  client: pg.PoolClient,
  cardTransactionId: string,
): Promise<RecordedTransfer[]> {
  const { rows } = await client.query<{
    id: string;
    from_type: AccountType;
    to_type: AccountType;
    amount_cents: string;
    created_at: Date;
  }>(
    `SELECT t.id, f.type AS from_type, d.type AS to_type, t.amount_cents, t.created_at
     FROM transfers t
     JOIN accounts f ON f.id = t.from_account_id
     JOIN accounts d ON d.id = t.to_account_id
     WHERE t.card_transaction_id = $1
     ORDER BY t.id`,
    [cardTransactionId],
  );
  return rows.map((row) => ({
    id: row.id,
    from: row.from_type,
    to: row.to_type,
    amountCents: parseCents(row.amount_cents),
    createdAt: row.created_at,
  }));
}

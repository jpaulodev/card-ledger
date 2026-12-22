import type pg from 'pg';
import { type PlannedTransfer, type Position, planTransfers } from '../domain/position.ts';
import { project } from '../domain/project.ts';
import type { CardEvent, EventType } from '../domain/types.ts';
import type { NetworkEvent } from './events.ts';
import { parseCents } from './money.ts';
import { hashPayload } from './payload-hash.ts';

export type IngestOutcome =
  | 'applied'
  | 'duplicate'
  | 'conflict'
  | 'unknown_company'
  | 'company_mismatch'
  | 'amount_out_of_range';

export type IngestEvent = (event: NetworkEvent) => Promise<IngestOutcome>;

/**
 * Stores a network event at most once and moves the ledger by the difference it makes, in one
 * database transaction (SPEC A7). Every outcome but `applied` rolls back and leaves no trace.
 *
 * READ COMMITTED is enough: writers of one card transaction queue on its row lock.
 */
export async function ingestEvent(pool: pg.Pool, event: NetworkEvent): Promise<IngestOutcome> {
  const client = await pool.connect();
  let clientBroken = false;
  // pg-pool listens for errors on idle clients only. Without this listener, a connection lost
  // while the client is checked out would crash the process.
  const onConnectionError = () => {
    clientBroken = true;
  };
  client.on('error', onConnectionError);
  try {
    await client.query('BEGIN');
    const outcome = await applyEvent(client, event);
    await client.query(outcome === 'applied' ? 'COMMIT' : 'ROLLBACK');
    return outcome;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      // The transaction may still be open and holding locks: never reuse this connection.
      clientBroken = true;
    });
    throw error;
  } finally {
    client.removeListener('error', onConnectionError);
    client.release(clientBroken);
  }
}

async function applyEvent(client: pg.PoolClient, event: NetworkEvent): Promise<IngestOutcome> {
  const stored = await storeEvent(client, event);
  if (stored !== 'stored') return stored;

  const transaction = await lockCardTransaction(client, event);
  if (transaction.companyId !== event.companyId) return 'company_mismatch';

  // Must be its own statement, after the lock: a statement's snapshot is taken when it starts, so
  // loading events while waiting for the lock would miss those committed in the meantime.
  const events = await loadEvents(client, event.networkTransactionId);
  const projected = projectInRange(events);
  if (projected === null) return 'amount_out_of_range';

  const recorded = await readRecordedPosition(client, transaction.id);
  for (const transfer of planTransfers(recorded, projected)) {
    await insertTransfer(client, transaction, transfer);
  }
  return 'applied';
}

/** Inserts the event, or tells why it cannot be: already there, or for no known company. */
async function storeEvent(
  client: pg.PoolClient,
  event: NetworkEvent,
): Promise<'stored' | 'duplicate' | 'conflict' | 'unknown_company'> {
  const payloadHash = hashPayload(event);
  try {
    const inserted = await client.query(
      `INSERT INTO card_events (event_id, type, network_transaction_id, company_id, amount_cents,
                                currency, final, occurred_at, payload_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        event.eventId,
        event.type,
        event.networkTransactionId,
        event.companyId,
        event.amountCents,
        event.currency,
        event.type === 'capture' ? event.final : null,
        event.occurredAt,
        payloadHash,
      ],
    );
    if (inserted.rowCount === 1) return 'stored';
  } catch (error) {
    if (isUnknownCompany(error)) return 'unknown_company';
    throw error;
  }

  const { rows } = await client.query<{ payload_hash: string }>(
    'SELECT payload_hash FROM card_events WHERE event_id = $1',
    [event.eventId],
  );
  const existing = rows[0];
  if (existing === undefined) throw new Error('conflicting card_events row not found');
  return existing.payload_hash === payloadHash ? 'duplicate' : 'conflict';
}

function isUnknownCompany(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code, constraint } = error as Partial<pg.DatabaseError>;
  return code === '23503' && constraint === 'card_events_company_id_fkey';
}

interface CardTransaction {
  id: string;
  companyId: string;
}

async function lockCardTransaction(
  client: pg.PoolClient,
  event: NetworkEvent,
): Promise<CardTransaction> {
  await client.query(
    `INSERT INTO card_transactions (network_transaction_id, company_id) VALUES ($1, $2)
     ON CONFLICT (network_transaction_id) DO NOTHING`,
    [event.networkTransactionId, event.companyId],
  );
  // DO NOTHING does not lock a row that was already there, so the lock is always taken here.
  const { rows } = await client.query<{ id: string; company_id: string }>(
    'SELECT id, company_id FROM card_transactions WHERE network_transaction_id = $1 FOR UPDATE',
    [event.networkTransactionId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('card_transactions row not found after upsert');
  return { id: row.id, companyId: row.company_id };
}

async function loadEvents(
  client: pg.PoolClient,
  networkTransactionId: string,
): Promise<CardEvent[]> {
  const { rows } = await client.query<{
    type: EventType;
    amount_cents: string;
    final: boolean | null;
  }>('SELECT type, amount_cents, final FROM card_events WHERE network_transaction_id = $1', [
    networkTransactionId,
  ]);
  return rows.map(({ type, amount_cents, final }) => {
    const amountCents = parseCents(amount_cents);
    return type === 'capture'
      ? { type, amountCents, final: final === true }
      : { type, amountCents };
  });
}

/** The projected position, or null when a sum of the events' amounts is not a safe integer. */
function projectInRange(events: readonly CardEvent[]): Position | null {
  try {
    return project(events);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** Position the ledger holds now: net transfers into `pending` and into `settlement`. */
async function readRecordedPosition(
  client: pg.PoolClient,
  cardTransactionId: string,
): Promise<Position> {
  const { rows } = await client.query<{ hold_cents: string; posted_cents: string }>(
    `SELECT COALESCE(SUM(m.amount_cents) FILTER (WHERE a.type = 'pending'), 0)::text AS hold_cents,
            COALESCE(SUM(m.amount_cents) FILTER (WHERE a.type = 'settlement'), 0)::text
              AS posted_cents
     FROM transfers t
     CROSS JOIN LATERAL (
       VALUES (t.to_account_id, t.amount_cents), (t.from_account_id, -t.amount_cents)
     ) AS m (account_id, amount_cents)
     JOIN accounts a ON a.id = m.account_id
     WHERE t.card_transaction_id = $1`,
    [cardTransactionId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('aggregate over transfers returned no row');
  return { holdCents: parseCents(row.hold_cents), postedCents: parseCents(row.posted_cents) };
}

async function insertTransfer(
  client: pg.PoolClient,
  transaction: CardTransaction,
  { from, to, amountCents }: PlannedTransfer,
): Promise<void> {
  const inserted = await client.query(
    `INSERT INTO transfers (from_account_id, to_account_id, amount_cents, card_transaction_id)
     SELECT f.id, t.id, $4, $5
     FROM accounts f JOIN accounts t ON t.company_id = f.company_id
     WHERE f.company_id = $1 AND f.type = $2 AND t.type = $3`,
    [transaction.companyId, from, to, amountCents, transaction.id],
  );
  // A company missing an account would otherwise lose the movement silently.
  if (inserted.rowCount !== 1) throw new Error(`no ${from} to ${to} account pair for the company`);
}

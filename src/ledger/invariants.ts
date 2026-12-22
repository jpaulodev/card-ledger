import type pg from 'pg';
import { readSnapshot } from '../db/snapshot.ts';
import type { Position } from '../domain/position.ts';
import { parseCents } from './money.ts';

export interface Check<Violation> {
  /** How many transactions or companies were examined; 0 means the check proved nothing. */
  checked: number;
  violations: Violation[];
}

export interface PositionMismatch {
  networkTransactionId: string;
  /** Null when there are events but no `card_transactions` row. */
  companyId: string | null;
  recorded: Position;
  projected: Position;
}

export interface PendingMismatch {
  companyId: string;
  pendingCents: number;
  openHoldsCents: number;
}

export interface NonZeroSum {
  companyId: string;
  balanceSumCents: number;
}

export interface InvariantReport {
  ledgerEqualsProjection: Check<PositionMismatch>;
  pendingMatchesOpenHolds: Check<PendingMismatch>;
  zeroSum: Check<NonZeroSum>;
}

export type CheckInvariants = () => Promise<InvariantReport>;

/** Runs the three checks of SPEC A9 over one snapshot of the ledger. */
export async function checkInvariants(pool: pg.Pool): Promise<InvariantReport> {
  return readSnapshot(pool, async (client) => ({
    ledgerEqualsProjection: await checkLedgerEqualsProjection(client),
    pendingMatchesOpenHolds: await checkPendingMatchesOpenHolds(client),
    zeroSum: await checkZeroSum(client),
  }));
}

/**
 * SPEC A5 written again in SQL, on purpose: calling `project()` would compare the function with
 * itself. A change to the projection rules must be made in both places.
 */
const PROJECTED = `projected AS (
  SELECT network_transaction_id,
         CASE WHEN closed THEN 0 ELSE GREATEST(0, authorized - reversed - captured) END
           AS hold_cents,
         captured - LEAST(refunded, captured) AS posted_cents
  FROM (
    SELECT network_transaction_id,
           COALESCE(SUM(amount_cents) FILTER (WHERE type = 'authorization'), 0) AS authorized,
           COALESCE(SUM(amount_cents) FILTER (WHERE type = 'capture'), 0) AS captured,
           COALESCE(SUM(amount_cents) FILTER (WHERE type = 'reversal'), 0) AS reversed,
           COALESCE(SUM(amount_cents) FILTER (WHERE type = 'refund'), 0) AS refunded,
           COALESCE(bool_or(final), false) AS closed
    FROM card_events
    GROUP BY network_transaction_id
  ) AS sums
)`;

/** Each transfer seen from both of its accounts: received is positive, sent is negative. */
const MOVEMENTS = `movements AS (
  SELECT m.account_id, m.amount_cents, t.card_transaction_id
  FROM transfers t
  CROSS JOIN LATERAL (
    VALUES (t.to_account_id, t.amount_cents), (t.from_account_id, -t.amount_cents)
  ) AS m (account_id, amount_cents)
)`;

async function checkLedgerEqualsProjection(
  client: pg.PoolClient,
): Promise<Check<PositionMismatch>> {
  const { checked, violations } = await runCheck<{
    network_transaction_id: string;
    company_id: string | null;
    recorded_hold: string;
    recorded_posted: string;
    projected_hold: string;
    projected_posted: string;
  }>(
    client,
    `WITH ${PROJECTED}, ${MOVEMENTS},
     recorded AS (
       SELECT m.card_transaction_id,
              SUM(m.amount_cents) FILTER (WHERE a.type = 'pending') AS hold_cents,
              SUM(m.amount_cents) FILTER (WHERE a.type = 'settlement') AS posted_cents
       FROM movements m
       JOIN accounts a ON a.id = m.account_id
       WHERE m.card_transaction_id IS NOT NULL
       GROUP BY m.card_transaction_id
     ),
     positions AS (
       SELECT COALESCE(ct.network_transaction_id, p.network_transaction_id)
                AS network_transaction_id,
              ct.company_id,
              COALESCE(r.hold_cents, 0) AS recorded_hold,
              COALESCE(r.posted_cents, 0) AS recorded_posted,
              COALESCE(p.hold_cents, 0) AS projected_hold,
              COALESCE(p.posted_cents, 0) AS projected_posted
       FROM card_transactions ct
       LEFT JOIN recorded r ON r.card_transaction_id = ct.id
       FULL JOIN projected p ON p.network_transaction_id = ct.network_transaction_id
     )
     SELECT count(*)::int AS checked,
            json_agg(json_build_object(
              'network_transaction_id', network_transaction_id,
              'company_id', company_id,
              'recorded_hold', recorded_hold::text,
              'recorded_posted', recorded_posted::text,
              'projected_hold', projected_hold::text,
              'projected_posted', projected_posted::text
            ) ORDER BY network_transaction_id COLLATE "C")
              FILTER (WHERE recorded_hold <> projected_hold OR recorded_posted <> projected_posted)
              AS violations
     FROM positions`,
  );
  return {
    checked,
    violations: violations.map((row) => ({
      networkTransactionId: row.network_transaction_id,
      companyId: row.company_id,
      recorded: {
        holdCents: parseCents(row.recorded_hold),
        postedCents: parseCents(row.recorded_posted),
      },
      projected: {
        holdCents: parseCents(row.projected_hold),
        postedCents: parseCents(row.projected_posted),
      },
    })),
  };
}

/**
 * Uses the projected holds: holds read from `transfers` would hide a wrong transfer that is linked
 * to a transaction.
 */
async function checkPendingMatchesOpenHolds(
  client: pg.PoolClient,
): Promise<Check<PendingMismatch>> {
  const { checked, violations } = await runCheck<{
    company_id: string;
    pending: string;
    open_holds: string;
  }>(
    client,
    `WITH ${PROJECTED}, ${MOVEMENTS},
     pending AS (
       SELECT a.company_id, SUM(m.amount_cents) AS cents
       FROM accounts a
       JOIN movements m ON m.account_id = a.id
       WHERE a.type = 'pending'
       GROUP BY a.company_id
     ),
     open_holds AS (
       SELECT ct.company_id, SUM(p.hold_cents) AS cents
       FROM card_transactions ct
       JOIN projected p ON p.network_transaction_id = ct.network_transaction_id
       GROUP BY ct.company_id
     ),
     totals AS (
       SELECT c.id AS company_id,
              COALESCE(pending.cents, 0) AS pending,
              COALESCE(open_holds.cents, 0) AS open_holds
       FROM companies c
       LEFT JOIN pending ON pending.company_id = c.id
       LEFT JOIN open_holds ON open_holds.company_id = c.id
     )
     SELECT count(*)::int AS checked,
            json_agg(json_build_object(
              'company_id', company_id,
              'pending', pending::text,
              'open_holds', open_holds::text
            ) ORDER BY company_id) FILTER (WHERE pending <> open_holds) AS violations
     FROM totals`,
  );
  return {
    checked,
    violations: violations.map((row) => ({
      companyId: row.company_id,
      pendingCents: parseCents(row.pending),
      openHoldsCents: parseCents(row.open_holds),
    })),
  };
}

/**
 * Sums through `accounts`, per company. Summed over `transfers` alone, every amount is added and
 * subtracted once, so the total is zero whatever the ledger holds.
 */
async function checkZeroSum(client: pg.PoolClient): Promise<Check<NonZeroSum>> {
  const { checked, violations } = await runCheck<{ company_id: string; balance_sum: string }>(
    client,
    `WITH ${MOVEMENTS},
     totals AS (
       SELECT c.id AS company_id, COALESCE(SUM(m.amount_cents), 0) AS balance_sum
       FROM companies c
       LEFT JOIN accounts a ON a.company_id = c.id
       LEFT JOIN movements m ON m.account_id = a.id
       GROUP BY c.id
     )
     SELECT count(*)::int AS checked,
            json_agg(json_build_object(
              'company_id', company_id,
              'balance_sum', balance_sum::text
            ) ORDER BY company_id) FILTER (WHERE balance_sum <> 0) AS violations
     FROM totals`,
  );
  return {
    checked,
    violations: violations.map((row) => ({
      companyId: row.company_id,
      balanceSumCents: parseCents(row.balance_sum),
    })),
  };
}

/**
 * Runs a query that returns one row: `checked` and the violating rows as a JSON array, or NULL
 * when there are none. Amounts must be text inside it, or JSON.parse would round large ones.
 */
async function runCheck<Row>(client: pg.PoolClient, sql: string): Promise<Check<Row>> {
  const { rows } = await client.query<{ checked: number; violations: Row[] | null }>(sql);
  const row = rows[0];
  if (row === undefined) throw new Error('invariant check returned no row');
  return { checked: row.checked, violations: row.violations ?? [] };
}

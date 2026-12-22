import type pg from 'pg';
import { ACCOUNT_TYPES, type AccountBalances, type AccountType } from '../domain/accounts.ts';
import { parseCents } from './money.ts';

type Queryable = pg.Pool | pg.PoolClient;

/**
 * Balances of a company's four accounts, aggregated from `transfers` (there is no balance
 * column). Convention: balance = sum of amounts received - sum of amounts sent.
 */
export async function getAccountBalances(
  db: Queryable,
  companyId: string,
): Promise<AccountBalances> {
  // SUM(bigint) is numeric; COALESCE keeps an account with no transfers at 0 rather than NULL.
  const { rows } = await db.query<{ type: AccountType; balance_cents: string }>(
    `SELECT a.type,
            (COALESCE((SELECT SUM(t.amount_cents) FROM transfers t WHERE t.to_account_id = a.id), 0)
             - COALESCE((SELECT SUM(t.amount_cents) FROM transfers t WHERE t.from_account_id = a.id), 0)
            )::text AS balance_cents
     FROM accounts a
     WHERE a.company_id = $1`,
    [companyId],
  );

  const balances = Object.fromEntries(ACCOUNT_TYPES.map((type) => [type, 0])) as AccountBalances;
  for (const row of rows) {
    balances[row.type] = parseCents(row.balance_cents);
  }
  return balances;
}

export interface CompanyBalance {
  availableCents: number;
  pendingCents: number;
  postedCents: number;
}

export type GetCompanyBalance = (companyId: string) => Promise<CompanyBalance | null>;

/** The balances a company sees (SPEC A8), or null when there is no such company. */
export async function getCompanyBalance(
  db: Queryable,
  companyId: string,
): Promise<CompanyBalance | null> {
  // Companies are never deleted, so the two reads do not need a transaction.
  const company = await db.query('SELECT 1 FROM companies WHERE id = $1', [companyId]);
  if (company.rowCount === 0) return null;

  const balances = await getAccountBalances(db, companyId);
  return {
    availableCents: balances.available,
    pendingCents: balances.pending,
    postedCents: balances.settlement,
  };
}

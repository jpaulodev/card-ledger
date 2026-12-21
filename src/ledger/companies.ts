import type pg from 'pg';
import { ACCOUNT_TYPES, type AccountType } from '../domain/accounts.ts';

export interface NewCompany {
  name: string;
  initialFundingCents: number;
}

export interface Company {
  id: string;
  name: string;
  initialFundingCents: number;
}

export type CreateCompany = (input: NewCompany) => Promise<Company>;

/**
 * Onboards a company atomically: the company, its four accounts and, when the initial funding
 * is positive, one `funding → available` transfer. All statements run on one checked-out client
 * inside one transaction; `pool.query` per statement could commit them separately.
 */
export async function createCompany(pool: pg.Pool, input: NewCompany): Promise<Company> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const company = await client.query<{ id: string }>(
      'INSERT INTO companies (name) VALUES ($1) RETURNING id',
      [input.name],
    );
    const companyId = company.rows[0]?.id;
    if (companyId === undefined) throw new Error('INSERT INTO companies returned no row');

    const accounts = await client.query<{ id: string; type: AccountType }>(
      `INSERT INTO accounts (company_id, type)
       SELECT $1, account_type FROM unnest($2::text[]) AS account_type
       RETURNING id, type`,
      [companyId, ACCOUNT_TYPES],
    );
    const accountId = new Map(accounts.rows.map((row) => [row.type, row.id]));

    if (input.initialFundingCents > 0) {
      await client.query(
        `INSERT INTO transfers (from_account_id, to_account_id, amount_cents)
         VALUES ($1, $2, $3)`,
        [accountId.get('funding'), accountId.get('available'), input.initialFundingCents],
      );
    }

    await client.query('COMMIT');
    return { id: companyId, name: input.name, initialFundingCents: input.initialFundingCents };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

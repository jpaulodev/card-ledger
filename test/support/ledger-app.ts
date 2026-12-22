import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { buildServer, type ServerDeps } from '../../src/http/server.ts';
import { getCompanyBalance } from '../../src/ledger/balances.ts';
import { createCompany } from '../../src/ledger/companies.ts';
import { ingestEvent } from '../../src/ledger/ingest.ts';
import { checkInvariants } from '../../src/ledger/invariants.ts';
import { getTransactionDetail } from '../../src/ledger/transactions.ts';

/** The real app over a real pool, wired as in src/main.ts. `overrides` is for injecting faults. */
export function buildLedgerApp(
  pool: pg.Pool,
  overrides: Partial<ServerDeps> = {},
): FastifyInstance {
  return buildServer({
    pingDatabase: async () => true,
    createCompany: (input) => createCompany(pool, input),
    getCompanyBalance: (companyId) => getCompanyBalance(pool, companyId),
    ingestEvent: (event) => ingestEvent(pool, event),
    checkInvariants: () => checkInvariants(pool),
    getTransactionDetail: (networkTransactionId) =>
      getTransactionDetail(pool, networkTransactionId),
    ...overrides,
  });
}

export async function fundedCompany(pool: pg.Pool, initialFundingCents: number): Promise<string> {
  return (await createCompany(pool, { name: 'Acme', initialFundingCents })).id;
}

/** Balance body in the order the acceptance criteria write it: available / pending / posted. */
export function balance(available: number, pending: number, posted: number) {
  return { available_cents: available, pending_cents: pending, posted_cents: posted };
}

export type EventBody = Record<string, unknown> & { event_id: string };

/** A valid authorization of 30000 on transaction `ntx-1`; override what the test is about. */
export function eventBody(companyId: string, overrides: Record<string, unknown> = {}): EventBody {
  return {
    event_id: 'evt-1',
    type: 'authorization',
    network_transaction_id: 'ntx-1',
    company_id: companyId,
    amount_cents: 30000,
    currency: 'USD',
    occurred_at: '2026-12-22T10:00:00Z',
    ...overrides,
  };
}

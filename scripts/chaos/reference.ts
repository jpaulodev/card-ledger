import { project } from '../../src/domain/project.ts';
import type { WorkloadCompany, WorkloadEvent } from './workload.ts';

export type ReferenceBalance = {
  availableCents: number;
  pendingCents: number;
  postedCents: number;
};

export type ComputeReference = (
  companies: readonly WorkloadCompany[],
  events: readonly WorkloadEvent[],
) => ReferenceBalance[];

/**
 * The balances each company must end with, in the order of `companies` (SPEC A10).
 *
 * Shares only `project` with the server. Importing anything from `src/ledger` would let one bug
 * be wrong on both sides and go unnoticed.
 */
export const computeReference: ComputeReference = (companies, events) => {
  const unique = [...new Map(events.map((event) => [event.eventId, event])).values()];

  return companies.map(({ initialFundingCents }, companyIndex) => {
    const own = unique.filter((event) => event.companyIndex === companyIndex);
    let pendingCents = 0;
    let postedCents = 0;
    for (const group of Map.groupBy(own, (event) => event.networkTransactionId).values()) {
      const { holdCents, postedCents: posted } = project(group);
      pendingCents += holdCents;
      postedCents += posted;
    }
    return {
      availableCents: initialFundingCents - pendingCents - postedCents,
      pendingCents,
      postedCents,
    };
  });
};

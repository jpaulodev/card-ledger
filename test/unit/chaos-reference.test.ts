import { describe, expect, it } from 'vitest';
import { computeReference } from '../../scripts/chaos/reference.ts';
import type { WorkloadEvent } from '../../scripts/chaos/workload.ts';
import type { CardEvent } from '../../src/domain/types.ts';

let nextId = 0;

function event(companyIndex: number, networkTransactionId: string, card: CardEvent): WorkloadEvent {
  nextId += 1;
  return {
    ...card,
    eventId: `evt-${nextId}`,
    networkTransactionId,
    companyIndex,
    occurredAt: '2026-01-01T00:00:00.000Z',
  };
}

const companies = [
  { name: 'Funded', initialFundingCents: 100_000 },
  { name: 'Unfunded', initialFundingCents: 0 },
  { name: 'Idle', initialFundingCents: 70_000 },
];

const events = [
  event(0, 'hotel', { type: 'authorization', amountCents: 30_000 }),
  event(0, 'hotel', { type: 'capture', amountCents: 24_000, final: true }),
  event(0, 'open', { type: 'authorization', amountCents: 30_000 }),
  event(0, 'lone', { type: 'capture', amountCents: 5_000, final: false }),
  event(1, 'unfunded', { type: 'capture', amountCents: 5_000, final: true }),
];

const expected = [
  { availableCents: 41_000, pendingCents: 30_000, postedCents: 29_000 },
  { availableCents: -5_000, pendingCents: 0, postedCents: 5_000 },
  { availableCents: 70_000, pendingCents: 0, postedCents: 0 },
];

describe('computeReference', () => {
  it('AC2: gives the hand-computed balances of each company, in company order', () => {
    expect(computeReference(companies, events)).toEqual(expected);
  });

  it('AC2: repeating every event does not change the result', () => {
    const repeated = [...events, ...events.map((original) => ({ ...original }))];
    expect(computeReference(companies, repeated)).toEqual(expected);
  });

  it('AC2: without events every company keeps its funding', () => {
    expect(computeReference(companies, [])).toEqual([
      { availableCents: 100_000, pendingCents: 0, postedCents: 0 },
      { availableCents: 0, pendingCents: 0, postedCents: 0 },
      { availableCents: 70_000, pendingCents: 0, postedCents: 0 },
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { generateWorkload, type WorkloadEvent } from '../../scripts/chaos/workload.ts';
import { project } from '../../src/domain/project.ts';
import { ANOMALIES, EVENT_TYPES } from '../../src/domain/types.ts';

const SEEDS = [0, 1, 7, 42, 1234567, 4294967295];

function withoutIds({ eventId, networkTransactionId, ...rest }: WorkloadEvent) {
  return rest;
}

function byTransaction(events: readonly WorkloadEvent[]): WorkloadEvent[][] {
  return [...Map.groupBy(events, (event) => event.networkTransactionId).values()];
}

describe('generateWorkload', () => {
  it('AC1: the same arguments give a deeply equal workload', () => {
    const options = { seed: 42, events: 1000, runId: 'run-a' };
    expect(generateWorkload(options)).toEqual(generateWorkload(options));
  });

  it('AC1: another runId changes only event and transaction ids', () => {
    const a = generateWorkload({ seed: 42, events: 300, runId: 'run-a' });
    const b = generateWorkload({ seed: 42, events: 300, runId: 'run-b' });

    expect(b.companies).toEqual(a.companies);
    expect(b.events.map(withoutIds)).toEqual(a.events.map(withoutIds));
    expect(b.deliveries.map(withoutIds)).toEqual(a.deliveries.map(withoutIds));
    // The grouping into transactions is the same too.
    expect(byTransaction(b.events).map((group) => group.length)).toEqual(
      byTransaction(a.events).map((group) => group.length),
    );

    const idsOf = (events: WorkloadEvent[]) =>
      new Set(events.flatMap((event) => [event.eventId, event.networkTransactionId]));
    expect(idsOf(a.events).isDisjointFrom(idsOf(b.events))).toBe(true);
  });

  it('AC1: another seed changes the events', () => {
    const a = generateWorkload({ seed: 42, events: 300, runId: 'run-a' });
    const b = generateWorkload({ seed: 43, events: 300, runId: 'run-a' });
    expect(b.events).not.toEqual(a.events);
  });

  it('AC1: seed 42 with 1000 events gives 1000 unique events and 1300 shuffled deliveries', () => {
    const { events, deliveries } = generateWorkload({ seed: 42, events: 1000, runId: 'run-a' });

    expect(events).toHaveLength(1000);
    const originals = new Map(events.map((event) => [event.eventId, event]));
    expect(originals.size).toBe(1000);

    expect(deliveries).toHaveLength(1300);
    expect(new Set(deliveries.map((delivery) => delivery.eventId)).size).toBe(1000);
    for (const delivery of deliveries) {
      expect(delivery).toEqual(originals.get(delivery.eventId));
    }

    const firstArrivals = [...new Set(deliveries.map((delivery) => delivery.eventId))];
    expect(firstArrivals).not.toEqual([...originals.keys()]);
  });

  it.each(SEEDS)(
    'AC1: 200 events from seed %i cover every type, anomaly and a busy one',
    (seed) => {
      const { events } = generateWorkload({ seed, events: 200, runId: 'run-a' });
      const transactions = byTransaction(events);

      expect(new Set(events.map((event) => event.type))).toEqual(new Set(EVENT_TYPES));
      const finals = events.flatMap((event) => (event.type === 'capture' ? [event.final] : []));
      expect(new Set(finals)).toEqual(new Set([true, false]));
      expect(new Set(transactions.flatMap((group) => project(group).anomalies))).toEqual(
        new Set(ANOMALIES),
      );
      expect(Math.max(...transactions.map((group) => group.length))).toBeGreaterThanOrEqual(15);
    },
  );

  it.each(SEEDS)('AC1: every event from seed %i is one the API accepts', (seed) => {
    const { companies, events } = generateWorkload({ seed, events: 1000, runId: 'run-a' });

    expect(companies).toHaveLength(5);
    expect(companies.filter((company) => company.initialFundingCents === 0)).toHaveLength(1);
    expect(new Set(events.map((event) => event.companyIndex))).toEqual(new Set([0, 1, 2, 3, 4]));
    for (const event of events) {
      expect(Number.isInteger(event.amountCents)).toBe(true);
      expect(event.amountCents).toBeGreaterThanOrEqual(1);
      expect(event.amountCents).toBeLessThanOrEqual(100_000);
      expect(new Date(event.occurredAt).toISOString()).toBe(event.occurredAt);
    }
    // The server answers 422 company_mismatch when a transaction spans two companies.
    for (const group of byTransaction(events)) {
      expect(new Set(group.map((event) => event.companyIndex)).size).toBe(1);
    }
  });

  it.each([
    [1, 1],
    [10, 13],
    [61, 79],
    [10_000, 13_000],
  ])('AC1: %i events give %i deliveries', (count, expectedDeliveries) => {
    const { events, deliveries } = generateWorkload({ seed: 42, events: count, runId: 'run-a' });
    expect(events).toHaveLength(count);
    expect(deliveries).toHaveLength(expectedDeliveries);
  });
});

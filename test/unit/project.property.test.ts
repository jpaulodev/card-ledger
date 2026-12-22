import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { project } from '../../src/domain/project.ts';
import type { CardEvent } from '../../src/domain/types.ts';

// 12 events of at most 1_000_000 cents keep every sum far below MAX_SAFE_INTEGER.
const amountCents = fc.integer({ min: 1, max: 1_000_000 });

const cardEvent: fc.Arbitrary<CardEvent> = fc.oneof(
  fc.record({ type: fc.constant('authorization' as const), amountCents }),
  fc.record({ type: fc.constant('capture' as const), amountCents, final: fc.boolean() }),
  fc.record({ type: fc.constant('reversal' as const), amountCents }),
  fc.record({ type: fc.constant('refund' as const), amountCents }),
);

const cardEvents = fc.array(cardEvent, { maxLength: 12 });

const eventsWithPermutation = cardEvents.chain((events) =>
  fc.tuple(
    fc.constant(events),
    // Without minLength this would generate subsets, not permutations.
    fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length }),
  ),
);

// fast-check 5: fc.assert returns a promise; without await a failing property would go unnoticed.
describe('project properties', () => {
  it('AC5: every permutation of the events gives the same projection', async () => {
    await fc.assert(
      fc.property(eventsWithPermutation, ([events, permutation]) => {
        expect(permutation).toHaveLength(events.length);
        expect(project(permutation)).toEqual(project(events));
      }),
      { numRuns: 1000 },
    );
  });

  it('AC5: the input is not mutated', async () => {
    await fc.assert(
      fc.property(cardEvents, (events) => {
        const before = structuredClone(events);
        project(events);
        expect(events).toEqual(before);
      }),
    );
  });

  it('AC6: hold and posted are safe integers >= 0', async () => {
    await fc.assert(
      fc.property(cardEvents, (events) => {
        const { holdCents, postedCents } = project(events);
        for (const cents of [holdCents, postedCents]) {
          expect(Number.isSafeInteger(cents)).toBe(true);
          expect(cents).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 1000 },
    );
  });
});

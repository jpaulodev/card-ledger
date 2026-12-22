import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type PlannedTransfer, type Position, planTransfers } from '../../src/domain/position.ts';

const at = (holdCents: number, postedCents: number): Position => ({ holdCents, postedCents });

describe('planTransfers', () => {
  const cases: Array<[string, Position, Position, PlannedTransfer[]]> = [
    ['no change', at(30000, 10000), at(30000, 10000), []],
    ['hold up', at(0, 0), at(30000, 0), [{ from: 'available', to: 'pending', amountCents: 30000 }]],
    [
      'hold down',
      at(30000, 0),
      at(20000, 0),
      [{ from: 'pending', to: 'available', amountCents: 10000 }],
    ],
    [
      'posted up',
      at(0, 0),
      at(0, 24000),
      [{ from: 'available', to: 'settlement', amountCents: 24000 }],
    ],
    [
      'posted down',
      at(0, 24000),
      at(0, 20000),
      [{ from: 'settlement', to: 'available', amountCents: 4000 }],
    ],
    [
      'hold down with posted up',
      at(30000, 0),
      at(0, 24000),
      [
        { from: 'pending', to: 'available', amountCents: 30000 },
        { from: 'available', to: 'settlement', amountCents: 24000 },
      ],
    ],
  ];

  it.each(cases)('AC1: %s', (_, recorded, projected, expected) => {
    expect(planTransfers(recorded, projected)).toEqual(expected);
  });

  it('AC4: property: the plan moves any recorded position to the projected one, amounts positive', async () => {
    const cents = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
    const position = fc.record({ holdCents: cents, postedCents: cents });

    await fc.assert(
      fc.property(position, position, (recorded, projected) => {
        // bigint, so adding large balances in the test itself cannot lose precision.
        const balances = {
          available: 0n,
          pending: BigInt(recorded.holdCents),
          settlement: BigInt(recorded.postedCents),
          funding: 0n,
        };
        for (const { from, to, amountCents } of planTransfers(recorded, projected)) {
          expect(amountCents).toBeGreaterThan(0);
          balances[from] -= BigInt(amountCents);
          balances[to] += BigInt(amountCents);
        }
        expect(balances.pending).toBe(BigInt(projected.holdCents));
        expect(balances.settlement).toBe(BigInt(projected.postedCents));
      }),
    );
  });
});

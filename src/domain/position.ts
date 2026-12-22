import type { AccountType } from './accounts.ts';
import type { Projection } from './types.ts';

/** Money position of one card transaction, whether recorded in transfers or projected. */
export type Position = Pick<Projection, 'holdCents' | 'postedCents'>;

export type PlannedTransfer = { from: AccountType; to: AccountType; amountCents: number };

/**
 * Transfers that move the ledger from the recorded position to the projected one (SPEC A7
 * step 5). Only the difference moves, so an unchanged position gives an empty list.
 */
export function planTransfers(recorded: Position, projected: Position): PlannedTransfer[] {
  return [
    ...move('pending', projected.holdCents - recorded.holdCents),
    ...move('settlement', projected.postedCents - recorded.postedCents),
  ];
}

/** Moves `deltaCents` from `available` into `account`, or back out when it is negative. */
function move(account: AccountType, deltaCents: number): PlannedTransfer[] {
  if (deltaCents === 0) return [];
  return deltaCents > 0
    ? [{ from: 'available', to: account, amountCents: deltaCents }]
    : [{ from: account, to: 'available', amountCents: -deltaCents }];
}

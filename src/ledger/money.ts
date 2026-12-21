const INTEGER = /^-?\d+$/;

/**
 * Parses a money amount that pg returned as a string (`bigint` and `numeric` both arrive as
 * strings). Throws when it is not an integer in the safe range: that is an infrastructure fault.
 */
export function parseCents(value: string): number {
  if (!INTEGER.test(value)) {
    throw new Error(`not an integer amount of cents: ${JSON.stringify(value)}`);
  }
  const cents = Number(value);
  if (!Number.isSafeInteger(cents)) {
    throw new Error(`amount of cents outside the safe integer range: ${value}`);
  }
  return cents;
}

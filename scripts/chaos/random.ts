/** Returns the next pseudo-random unsigned 32-bit integer. */
export type Random = () => number;

/** mulberry32: small, fast and fully determined by a 32-bit seed. Not for secrets. */
export function createRandom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return (mixed ^ (mixed >>> 14)) >>> 0;
  };
}

/** An integer from `min` to `max`, both included. The modulo bias is irrelevant for test data. */
export function integerBetween(random: Random, min: number, max: number): number {
  return min + (random() % (max - min + 1));
}

/** A shuffled copy; the input is not changed. */
export function shuffle<T>(random: Random, items: readonly T[]): T[] {
  const remaining = [...items];
  const shuffled: T[] = [];
  while (remaining.length > 0) {
    shuffled.push(...remaining.splice(integerBetween(random, 0, remaining.length - 1), 1));
  }
  return shuffled;
}

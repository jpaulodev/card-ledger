import { describe, expect, it } from 'vitest';
import { parseCents } from '../../src/ledger/money.ts';

describe('parseCents', () => {
  it.each([
    ['0', 0],
    ['100000', 100000],
    ['-100000', -100000],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
    ['-9007199254740991', Number.MIN_SAFE_INTEGER],
  ])('parses %s', (input, expected) => {
    expect(parseCents(input)).toBe(expected);
  });

  it.each(['1.5', '', ' 1', '1e3', 'abc', '9007199254740992', '-9007199254740992'])(
    'throws on %j',
    (input) => {
      expect(() => parseCents(input)).toThrow();
    },
  );
});

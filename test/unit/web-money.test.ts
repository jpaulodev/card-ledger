import { describe, expect, it } from 'vitest';
import { formatCents, parseDollars } from '../../web/money.js';

describe('dashboard money', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [24000, '$240.00'],
    [-5000, '-$50.00'],
    [Number.MAX_SAFE_INTEGER, '$90,071,992,547,409.91'],
  ])('AC5: %i cents is shown as %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });

  it.each([
    ['24', 2400],
    ['24.5', 2450],
    [' $1,000.05 ', 100005],
    ['0.29', 29],
    ['90071992547409.91', Number.MAX_SAFE_INTEGER],
  ])('AC5: %j is read as %i cents', (text, cents) => {
    expect(parseDollars(text)).toBe(cents);
  });

  it.each(['', 'abc', '0', '0.00', '-5', '1.234', '.', '1e3', '90071992547409.92'])(
    'AC5: %j is refused',
    (text) => {
      expect(parseDollars(text)).toBeNull();
    },
  );
});

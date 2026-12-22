import { describe, expect, it } from 'vitest';
import { formatCents } from '../../web/money.js';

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
});

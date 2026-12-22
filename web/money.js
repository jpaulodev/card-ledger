const DOLLARS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/**
 * Formats integer cents for display. The decimal point is placed in text, so no amount ever
 * becomes a floating-point number.
 * @param {number} cents
 */
export function formatCents(cents) {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  const amount = `${cents < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
  return DOLLARS.format(/** @type {`${number}`} */ (amount));
}

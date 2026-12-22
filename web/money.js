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

/**
 * Integer cents of an amount typed in dollars, or null when it is not a positive amount with at
 * most two decimals.
 * @param {string} text
 */
export function parseDollars(text) {
  const match = /^\$?(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim().replaceAll(',', ''));
  if (match === null) return null;
  const cents = Number(`${match[1]}${(match[2] ?? '').padEnd(2, '0')}`);
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}

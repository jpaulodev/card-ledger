import { ANOMALIES, type Anomaly, type CardEvent, type Projection } from './types.ts';

/**
 * Turns the events of one card transaction into its position and anomaly flags (SPEC A5).
 *
 * Precondition: all events belong to the same transaction and are already unique by `event_id`.
 * A repeated event is counted twice; removing duplicates is the caller's job.
 *
 * Only sums and "any" are used, so the order of the events cannot change the result.
 *
 * @throws RangeError if the sum of any event type is not a safe integer.
 */
export function project(events: readonly CardEvent[]): Projection {
  const sums = { authorization: 0, capture: 0, reversal: 0, refund: 0 };
  let hasAuthorization = false;
  let closed = false;

  for (const event of events) {
    sums[event.type] += event.amountCents;
    if (event.type === 'authorization') hasAuthorization = true;
    if (event.type === 'capture' && event.final) closed = true;
  }

  for (const [type, sum] of Object.entries(sums)) {
    if (!Number.isSafeInteger(sum)) {
      throw new RangeError(`Sum of ${type} amounts is not a safe integer`);
    }
  }

  const {
    authorization: authorized,
    capture: captured,
    reversal: reversed,
    refund: refunded,
  } = sums;

  const conditions: Record<Anomaly, boolean> = {
    MISSING_AUTHORIZATION: events.length > 0 && !hasAuthorization,
    OVER_CAPTURE: hasAuthorization && captured > Math.max(0, authorized - reversed),
    OVER_REVERSAL: reversed > authorized,
    OVER_REFUND: refunded > captured,
  };

  return {
    holdCents: closed ? 0 : Math.max(0, authorized - reversed - captured),
    postedCents: captured - Math.min(refunded, captured),
    // Filtering the constant list keeps the order fixed whatever order the events came in.
    anomalies: ANOMALIES.filter((anomaly) => conditions[anomaly]),
  };
}

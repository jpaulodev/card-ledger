import { createHash } from 'node:crypto';
import type { NetworkEvent } from './events.ts';

/**
 * Fingerprint of everything an event says; two events with the same `event_id` are duplicates
 * only when it matches. Hashing the normalized event, in a fixed field order, keeps JSON key
 * order, an omitted default and an equivalent timezone offset from looking like a conflict.
 */
export function hashPayload(event: NetworkEvent): string {
  const fields = [
    event.eventId,
    event.type,
    event.networkTransactionId,
    event.companyId,
    event.amountCents,
    event.currency,
    event.type === 'capture' ? event.final : null,
    event.occurredAt,
  ];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

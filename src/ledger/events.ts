import type { CardEvent, EventType } from '../domain/types.ts';
import { parseCents } from './money.ts';

/** A validated, normalized card-network event (SPEC A4). */
export type NetworkEvent = CardEvent & {
  eventId: string;
  networkTransactionId: string;
  /** Lower-case UUID. */
  companyId: string;
  currency: 'USD';
  /** UTC ISO 8601 with milliseconds. Stored, never used for ordering. */
  occurredAt: string;
};

/** The `card_events` columns that make a `CardEvent`, as pg returns them. */
export interface CardEventRow {
  type: EventType;
  amount_cents: string;
  final: boolean | null;
}

export function toCardEvent({ type, amount_cents, final }: CardEventRow): CardEvent {
  const amountCents = parseCents(amount_cents);
  return type === 'capture' ? { type, amountCents, final: final === true } : { type, amountCents };
}

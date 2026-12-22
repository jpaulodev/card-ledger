import type { CardEvent } from '../domain/types.ts';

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

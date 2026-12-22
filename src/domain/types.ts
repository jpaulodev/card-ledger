/** Card-network event types (SPEC A4). */
export const EVENT_TYPES = ['authorization', 'capture', 'reversal', 'refund'] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/** Anomaly flags in SPEC A5 table order, which is also the order `project` reports them in. */
export const ANOMALIES = [
  'MISSING_AUTHORIZATION',
  'OVER_CAPTURE',
  'OVER_REVERSAL',
  'OVER_REFUND',
] as const;

export type Anomaly = (typeof ANOMALIES)[number];

/** The part of a card event that affects money. Amounts are positive integer cents. */
export type CardEvent =
  | { type: Exclude<EventType, 'capture'>; amountCents: number }
  | { type: 'capture'; amountCents: number; final: boolean };

/** Position of one card transaction, plus what looks wrong about it. */
export type Projection = {
  holdCents: number;
  postedCents: number;
  anomalies: Anomaly[];
};

import type { CardEvent } from '../../src/domain/types.ts';
import { createRandom, integerBetween, type Random, shuffle } from './random.ts';

export type WorkloadCompany = { name: string; initialFundingCents: number };

/** A card event ready to send, except that the API assigns the company id later. */
export type WorkloadEvent = CardEvent & {
  eventId: string;
  networkTransactionId: string;
  /** Position of the company in `Workload.companies`. */
  companyIndex: number;
  occurredAt: string;
};

export type Workload = {
  companies: WorkloadCompany[];
  /** Unique events in canonical order: transaction by transaction, oldest first. */
  events: WorkloadEvent[];
  /** What to send, in send order: every event once, plus the repeated copies. */
  deliveries: WorkloadEvent[];
};

export type WorkloadOptions = {
  /** Unsigned 32-bit integer. Fixes everything except the ids. */
  seed: number;
  /** How many unique events, at least 1. */
  events: number;
  /** Goes into every id, so that two runs with one seed do not collide in the same database. */
  runId: string;
};

const COMPANY_COUNT = 5;
/** 30% of the events are sent again. The same event can be picked more than once. */
const COPIES_PER_TEN_EVENTS = 3;
const FIRST_EVENT_AT = Date.UTC(2026, 0, 1);

const authorization = (amountCents: number): CardEvent => ({ type: 'authorization', amountCents });
const reversal = (amountCents: number): CardEvent => ({ type: 'reversal', amountCents });
const refund = (amountCents: number): CardEvent => ({ type: 'refund', amountCents });
const capture = (amountCents: number, final: boolean): CardEvent => ({
  type: 'capture',
  amountCents,
  final,
});

/** Builds the events of one transaction. Amounts stay within 100,000 cents. */
type Scenario = (random: Random) => CardEvent[];

/** An amount for the main event, and a smaller one for whatever follows it. */
function amounts(random: Random): { whole: number; part: number } {
  const whole = integerBetween(random, 1_000, 50_000);
  return { whole, part: integerBetween(random, 1, whole - 1) };
}

const SCENARIOS: Scenario[] = [
  function finalCaptureBelowHold(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), capture(part, true)];
  },
  function openAuthorization(random) {
    return [authorization(amounts(random).whole)];
  },
  function splitShipment(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), capture(part, false), capture(whole - part, false)];
  },
  function cancelled(random) {
    const { whole } = amounts(random);
    return [authorization(whole), reversal(whole)];
  },
  function partlyReversed(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), reversal(part), capture(whole - part, true)];
  },
  function partlyRefunded(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), capture(whole, true), refund(part)];
  },
  function missingAuthorization(random) {
    return [capture(amounts(random).whole, random() % 2 === 0)];
  },
  function overCapture(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), capture(whole + part, true)];
  },
  function overReversal(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), reversal(whole + part)];
  },
  function overRefund(random) {
    const { whole, part } = amounts(random);
    return [authorization(whole), capture(whole, true), refund(whole + part)];
  },
  busyTransaction,
];

/** Many events on one transaction, so that concurrent requests compete for the same row lock. */
function busyTransaction(random: Random): CardEvent[] {
  const steps = Array.from({ length: integerBetween(random, 14, 39) }, () => {
    const amountCents = integerBetween(random, 1, 5_000);
    const kinds = [
      authorization,
      reversal,
      refund,
      (cents: number) => capture(cents, random() % 10 === 0),
    ];
    const build = kinds[random() % kinds.length] ?? authorization;
    return build(amountCents);
  });
  return [authorization(100_000), ...steps];
}

/** Pure: the same options always give the same workload. */
export function generateWorkload({ seed, events: count, runId }: WorkloadOptions): Workload {
  const random = createRandom(seed);

  const companies = Array.from({ length: COMPANY_COUNT }, (_, index) => ({
    name: `Chaos company ${index + 1}`,
    // The last company has no money, so its available balance must go negative.
    initialFundingCents:
      index === COMPANY_COUNT - 1 ? 0 : integerBetween(random, 1_000_000, 5_000_000),
  }));

  const events: WorkloadEvent[] = [];
  let transactions = 0;
  while (events.length < count) {
    // Each round uses every scenario once. A round has at most 62 events, so 200 cover them all.
    for (const scenario of shuffle(random, SCENARIOS)) {
      for (const cardEvent of scenario(random)) {
        events.push({
          ...cardEvent,
          eventId: `chaos-${runId}-event-${events.length + 1}`,
          networkTransactionId: `chaos-${runId}-transaction-${transactions + 1}`,
          companyIndex: transactions % COMPANY_COUNT,
          occurredAt: new Date(FIRST_EVENT_AT + events.length * 1_000).toISOString(),
        });
      }
      transactions += 1;
    }
  }
  // May cut the last transactions short. Any set of events is a valid one.
  events.length = count;

  const copies = Array.from({ length: Math.floor((count * COPIES_PER_TEN_EVENTS) / 10) }, () =>
    events.at(random() % count),
  ).filter((copy) => copy !== undefined);

  return { companies, events, deliveries: shuffle(random, [...events, ...copies]) };
}

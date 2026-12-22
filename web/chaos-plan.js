/**
 * What the page's chaos run sends, and the balance it must end with (SPEC A12). The hold and
 * posted amounts are worked out by hand, so they do not depend on the ledger's own rules.
 */
const SCENARIOS = [
  {
    name: 'hotel',
    events: [
      { type: 'authorization', amount_cents: 30000 },
      { type: 'capture', amount_cents: 24000 },
    ],
    hold: 0,
    posted: 24000,
  },
  {
    name: 'coffee',
    events: [
      { type: 'authorization', amount_cents: 450 },
      { type: 'capture', amount_cents: 450 },
    ],
    hold: 0,
    posted: 450,
  },
  {
    name: 'cancelled',
    events: [
      { type: 'authorization', amount_cents: 8000 },
      { type: 'reversal', amount_cents: 8000 },
    ],
    hold: 0,
    posted: 0,
  },
  {
    name: 'returned',
    events: [
      { type: 'authorization', amount_cents: 12000 },
      { type: 'capture', amount_cents: 12000 },
      { type: 'refund', amount_cents: 4000 },
    ],
    hold: 0,
    posted: 8000,
  },
  {
    name: 'open',
    events: [{ type: 'authorization', amount_cents: 6000 }],
    hold: 6000,
    posted: 0,
  },
  {
    name: 'shipments',
    events: [
      { type: 'authorization', amount_cents: 20000 },
      { type: 'capture', amount_cents: 12000, final: false },
      { type: 'capture', amount_cents: 5000, final: false },
    ],
    hold: 3000,
    posted: 17000,
  },
];

const PURCHASES_PER_SCENARIO = 10;
const COPIES_PERCENT = 30;
export const FUNDING_CENTS = 1_000_000;

/**
 * @param {string} runId makes the ids of this run unique
 * @param {() => number} random like Math.random
 */
export function planChaos(runId, random = Math.random) {
  const events = [];
  const purchases = [];
  let pending = 0;
  let posted = 0;
  for (let round = 1; round <= PURCHASES_PER_SCENARIO; round++) {
    for (const scenario of SCENARIOS) {
      const purchase = `${scenario.name}-${round}-${runId}`;
      purchases.push(purchase);
      pending += scenario.hold;
      posted += scenario.posted;
      scenario.events.forEach((event, index) => {
        events.push({
          ...event,
          event_id: `${purchase}-${index}`,
          network_transaction_id: purchase,
        });
      });
    }
  }
  const copies = shuffle(events, random).slice(0, (events.length * COPIES_PERCENT) / 100);
  return {
    purchases,
    deliveries: shuffle([...events, ...copies], random),
    expected: {
      duplicates: copies.length,
      available_cents: FUNDING_CENTS - pending - posted,
      pending_cents: pending,
      posted_cents: posted,
    },
  };
}

/** Fisher–Yates, on a copy. */
function shuffle(items, random) {
  const shuffled = [...items];
  for (let last = shuffled.length - 1; last > 0; last--) {
    const pick = Math.floor(random() * (last + 1));
    [shuffled[last], shuffled[pick]] = [shuffled[pick], shuffled[last]];
  }
  return shuffled;
}

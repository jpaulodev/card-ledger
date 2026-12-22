import { randomBytes } from 'node:crypto';
import { type Api, ApiError, createApi, type InvariantChecks, NoAnswerError } from './api.ts';
import { type ComputeReference, computeReference, type ReferenceBalance } from './reference.ts';
import { generateWorkload, type Workload } from './workload.ts';

export const CONCURRENCY = 50;
const REQUEST_TIMEOUT_MS = 10_000;

const INVARIANTS = ['ledger_equals_projection', 'pending_matches_open_holds', 'zero_sum'] as const;

export const BALANCES = [
  ['available', 'availableCents'],
  ['pending', 'pendingCents'],
  ['posted', 'postedCents'],
] as const;

export type ChaosOptions = {
  /** Origin of a running server, with no trailing slash. */
  url: string;
  seed: number;
  /** How many unique events to send. */
  events: number;
  /** Replaced by tests, to prove that a wrong reference is noticed. */
  computeReference?: ComputeReference;
  requestTimeoutMs?: number;
};

type Violation = InvariantChecks[keyof InvariantChecks]['violations'][number];

export type InvariantOutcome = {
  name: keyof InvariantChecks;
  checked: number;
  /** Violations that fail this run. */
  own: Violation[];
  /** Violations that were there before it, in data it did not write. */
  outside: Violation[];
};

export type BalanceComparison = {
  company: string;
  reference: ReferenceBalance;
  actual: ReferenceBalance;
};

/** A part is missing when the run stopped before it, and then `failures` says why. */
export type ChaosResult = {
  url: string;
  seed: number;
  events: number;
  /** Everything that went wrong. Empty means the run passed. */
  failures: string[];
  delivery?: { sent: number; applied: number; duplicates: number; elapsedMs: number };
  invariants?: InvariantOutcome[];
  balances?: BalanceComparison[];
};

/**
 * Runs the chaos simulation of SPEC A10 against a running server, only through its API. A server
 * that misbehaves gives a result with failures; only a bug in the simulator itself throws.
 */
export async function runChaos(options: ChaosOptions): Promise<ChaosResult> {
  const { url, seed, events } = options;
  const result: ChaosResult = { url, seed, events, failures: [] };
  try {
    await execute(options, result);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    result.failures.push(error.message);
  }
  return result;
}

/** Fills `result` step by step, so that a failed step keeps what the earlier ones found. */
async function execute(options: ChaosOptions, result: ChaosResult): Promise<void> {
  const { url, seed, events } = options;
  const { failures } = result;
  const api = createApi(url, options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS);
  await api.checkHealth();
  const baseline = await api.readInvariants();

  // Not from the seed: a second run with one seed must not repeat the ids of the first.
  const runId = randomBytes(4).toString('hex');
  const workload = generateWorkload({ seed, events, runId });
  const companyIds: string[] = [];
  for (const company of workload.companies) companyIds.push(await api.createCompany(company));

  const stopped = await deliver(api, workload, companyIds, result);
  if (stopped) return;

  const transactionIds = new Set(workload.events.map((event) => event.networkTransactionId));
  const after = await api.readInvariants();
  result.invariants = judge(baseline, after, companyIds, transactionIds, failures);

  const compute = options.computeReference ?? computeReference;
  const references = compute(workload.companies, workload.events);
  result.balances = await compareBalances(api, workload, companyIds, references, failures);
}

/**
 * Sends every delivery once, `CONCURRENCY` at a time. Returns true when it had to stop because a
 * request got no answer.
 */
async function deliver(
  api: Api,
  { events, deliveries }: Workload,
  companyIds: string[],
  result: ChaosResult,
): Promise<boolean> {
  const counts = { sent: 0, applied: 0, duplicates: 0 };
  const errors = new Map<string, number>();
  const countError = (message: string) => errors.set(message, (errors.get(message) ?? 0) + 1);
  const appliedIds = new Set<string>();
  let stopped = false;
  // Shared by all the workers, so each delivery is taken once and a slow request holds up only one.
  const queue = deliveries.values();

  async function work(): Promise<void> {
    for (const event of queue) {
      const companyId = companyIds[event.companyIndex];
      if (companyId === undefined) throw new Error(`no company at index ${event.companyIndex}`);
      counts.sent += 1;
      try {
        const status = await api.sendEvent(event, companyId);
        counts[status === 'applied' ? 'applied' : 'duplicates'] += 1;
        if (status === 'applied') {
          // The totals alone would miss this if a new event was answered as a duplicate too.
          if (appliedIds.has(event.eventId)) {
            countError('POST /events answered 201 twice for one event');
          }
          appliedIds.add(event.eventId);
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        countError(error.message);
        if (error instanceof NoAnswerError) stopped = true;
      }
      if (stopped) return;
    }
  }

  const startedAt = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, work));
  result.delivery = { ...counts, elapsedMs: Math.round(performance.now() - startedAt) };

  const { failures } = result;
  const { sent, applied, duplicates } = counts;
  const copies = deliveries.length - events.length;
  failures.push(...[...errors].map(([message, count]) => `${count} x ${message}`));
  if (stopped) {
    failures.push(`stopped sending after ${sent} of ${deliveries.length}; nothing was verified`);
    return true;
  }
  if (applied !== events.length) {
    failures.push(`${applied} events answered 201, expected ${events.length}`);
  }
  if (duplicates !== copies) {
    failures.push(`${duplicates} events answered 200, expected ${copies}`);
  }
  return false;
}

/**
 * `/invariants` covers the whole database. A violation counts against this run when it names its
 * data, or when it was not there before the run with the same difference. Comparing differences,
 * not amounts, lets other clients use a company that already had a violation.
 */
function judge(
  baseline: InvariantChecks,
  after: InvariantChecks,
  companyIds: string[],
  transactionIds: ReadonlySet<string>,
  failures: string[],
): InvariantOutcome[] {
  const ownIds = new Set<string | null>([...companyIds, ...transactionIds]);
  return INVARIANTS.map((name) => {
    const { checked } = after[name];
    const violations: Violation[] = after[name].violations;
    const baselineRows: Violation[] = baseline[name].violations;
    const known = new Map(baselineRows.map((row) => [keyOf(row), describeDifference(row)]));
    const isOwn = (row: Violation) =>
      known.get(keyOf(row)) !== describeDifference(row) ||
      ownIds.has(keyOf(row)) ||
      ownIds.has(row.company_id);
    const own = violations.filter(isOwn);

    const [first] = own;
    if (first !== undefined) {
      failures.push(`${name} failed for ${own.length} row(s), first: ${describeRow(first)}`);
    }
    // A check that skipped this run's data would pass without proving anything.
    const growth = checked - baseline[name].checked;
    const expected = name === 'ledger_equals_projection' ? transactionIds.size : companyIds.length;
    if (growth < expected) {
      failures.push(`${name} examined ${growth} more rows than before, expected ${expected}`);
    }
    return { name, checked, own, outside: violations.filter((row) => !isOwn(row)) };
  });
}

export function keyOf(row: Violation): string {
  return 'network_transaction_id' in row ? row.network_transaction_id : row.company_id;
}

/** How far a violating row is from what it should be. */
export function describeDifference(row: Violation): string {
  if ('balance_sum_cents' in row) return String(row.balance_sum_cents);
  if ('pending_cents' in row) return String(row.pending_cents - row.open_holds_cents);
  const hold = row.recorded_hold_cents - row.projected_hold_cents;
  return `hold ${hold}, posted ${row.recorded_posted_cents - row.projected_posted_cents}`;
}

function describeRow(row: object): string {
  return Object.entries(row)
    .map(([field, value]) => `${field} ${JSON.stringify(value)}`)
    .join(', ');
}

async function compareBalances(
  api: Api,
  { companies }: Workload,
  companyIds: string[],
  references: ReferenceBalance[],
  failures: string[],
): Promise<BalanceComparison[]> {
  const comparisons: BalanceComparison[] = [];
  for (const [index, { name }] of companies.entries()) {
    const id = companyIds[index];
    const reference = references[index];
    if (id === undefined || reference === undefined) continue;
    const actual = await api.readBalance(id);
    comparisons.push({ company: name, reference, actual });
    for (const [balance, field] of BALANCES) {
      if (actual[field] === reference[field]) continue;
      failures.push(
        `${name}: ${balance} is ${actual[field]}, the reference is ${reference[field]} (${id})`,
      );
    }
  }
  if (comparisons.length !== companies.length) {
    failures.push(`${comparisons.length} companies compared, expected ${companies.length}`);
  }
  return comparisons;
}

import type { ReferenceBalance } from './reference.ts';
import {
  BALANCES,
  type BalanceComparison,
  type ChaosResult,
  CONCURRENCY,
  describeDifference,
  type InvariantOutcome,
  keyOf,
} from './run.ts';

const COLUMNS = 100;
/** Keeps a failing report within 40 lines, like a passing one. */
const FAILURE_LINES = 9;

/** The report as lines, ending in PASS or FAIL. One line when no event was sent. */
export function formatReport(result: ChaosResult): string[] {
  const { url, seed, events, failures, delivery, invariants, balances } = result;
  if (delivery === undefined) return [`FAIL: ${url}: ${failures.join('; ')}`];

  const { sent, applied, duplicates, elapsedMs } = delivery;
  return [
    `Server   ${url}`,
    `Seed     ${seed}`,
    `Repeat   npm run chaos -- --events ${events} --seed ${seed} --url ${url}`,
    '',
    `Events   ${sent} sent in ${elapsedMs} ms, ${CONCURRENCY} at a time: ` +
      `${applied} applied (201), ${duplicates} duplicates (200)`,
    ...(invariants ? ['', ...invariants.flatMap(formatInvariant)] : []),
    ...(balances ? ['', ...formatBalances(balances)] : []),
    ...(failures.length > 0 ? ['', ...formatFailures(failures)] : []),
    '',
    failures.length === 0 ? 'PASS' : 'FAIL',
  ];
}

function formatInvariant({ name, checked, own, outside }: InvariantOutcome): string[] {
  const line = `${name.padEnd(28)}${own.length === 0 ? 'ok  ' : 'FAIL'}  ${checked} checked`;
  const [first] = outside;
  if (first === undefined) return [line];
  // The id goes last because it can be 200 characters long.
  const notice = `  outside this run: ${outside.length} violation(s), first off by ${describeDifference(first)}: ${keyOf(first)}`;
  return [line, notice.slice(0, COLUMNS)];
}

function formatBalances(balances: BalanceComparison[]): string[] {
  const row = (label: string, source: string, cells: readonly (string | number)[]) =>
    label.padEnd(18) + source.padEnd(10) + cells.map((cell) => String(cell).padStart(14)).join('');
  const cents = (balance: ReferenceBalance) => BALANCES.map(([, field]) => balance[field]);
  return [
    row(
      'Balances in cents',
      '',
      BALANCES.map(([name]) => name),
    ),
    ...balances.flatMap(({ company, reference, actual }) => {
      const differs = cents(reference).join() !== cents(actual).join();
      return [
        row(company, 'reference', cents(reference)),
        row('', 'actual', cents(actual)) + (differs ? '  <- differs' : ''),
      ];
    }),
  ];
}

function formatFailures(failures: string[]): string[] {
  const lines: string[] = [];
  let shown = 0;
  for (const failure of failures) {
    const wrapped = wrap(`- ${failure}`);
    if (shown > 0 && lines.length + wrapped.length > FAILURE_LINES) break;
    lines.push(...wrapped);
    shown += 1;
  }
  const hidden = failures.length - shown;
  return ['Problems', ...lines, ...(hidden > 0 ? [`  and ${hidden} more`] : [])];
}

/** Breaks at spaces, or inside a word that is longer than a line. */
function wrap(text: string): string[] {
  const parts = text.match(/.{1,96}(?:\s|$)|.{96}/g) ?? [];
  return parts.map((part, index) => `${index === 0 ? '' : '  '}${part.trimEnd()}`);
}

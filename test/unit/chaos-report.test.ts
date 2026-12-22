import { describe, expect, it } from 'vitest';
import { formatReport } from '../../scripts/chaos/report.ts';
import type { ChaosResult } from '../../scripts/chaos/run.ts';

const balance = { availableCents: 4_999_999, pendingCents: 1_200_000, postedCents: 3_400_000 };

function result(overrides: Partial<ChaosResult> = {}): ChaosResult {
  return {
    url: 'http://127.0.0.1:65535',
    seed: 4_294_967_295,
    events: 10_000,
    failures: [],
    delivery: { sent: 13_000, applied: 10_000, duplicates: 3_000, elapsedMs: 21_000 },
    invariants: [
      { name: 'ledger_equals_projection', checked: 3_400, own: [], outside: [] },
      { name: 'pending_matches_open_holds', checked: 5, own: [], outside: [] },
      { name: 'zero_sum', checked: 5, own: [], outside: [] },
    ],
    balances: [1, 2, 3, 4, 5].map((n) => ({
      company: `Chaos company ${n}`,
      reference: balance,
      actual: balance,
    })),
    ...overrides,
  };
}

function expectToFit(lines: string[]): void {
  expect(lines.length).toBeLessThanOrEqual(40);
  expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(100);
}

describe('formatReport', () => {
  it('AC3: a passing run fits in 40 lines of 100 columns and shows every result', () => {
    const lines = formatReport(result());
    const text = lines.join('\n');

    expectToFit(lines);
    expect(text).toContain('http://127.0.0.1:65535');
    expect(text).toMatch(/Seed +4294967295/);
    expect(text).toContain(
      'npm run chaos -- --events 10000 --seed 4294967295 --url http://127.0.0.1:65535',
    );
    expect(text).toMatch(/13000 sent.*10000 applied.*3000 duplicates/);
    expect(text).toMatch(/ledger_equals_projection +ok +3400 checked/);
    expect(text).toMatch(/pending_matches_open_holds +ok +5 checked/);
    expect(text).toMatch(/zero_sum +ok +5 checked/);
    expect(text).toMatch(/Chaos company 5 +reference +4999999 +1200000 +3400000/);
    expect(text.match(/actual +4999999 +1200000 +3400000/g)).toHaveLength(5);
    expect(lines.at(-1)).toBe('PASS');
  });

  it('AC6: a failing run names the problem, marks the company and ends in FAIL', () => {
    const failure = 'Chaos company 2: available is 1, the reference is 4999999';
    const balances = result().balances?.map((row, index) =>
      index === 1 ? { ...row, actual: { ...balance, availableCents: 1 } } : row,
    );
    const lines = formatReport(result({ failures: [failure], balances: balances ?? [] }));

    expect(lines.join('\n')).toContain(failure);
    expect(lines.filter((line) => line.includes('<- differs'))).toHaveLength(1);
    expect(lines.at(-1)).toBe('FAIL');
  });

  it('AC6: a long list of long failures is cut, with a count of the rest', () => {
    const failures = Array.from({ length: 30 }, (_, n) => `failure ${n} ${'word '.repeat(30)}`);
    const outside = [
      {
        network_transaction_id: 'x'.repeat(200),
        company_id: null,
        recorded_hold_cents: 0,
        recorded_posted_cents: 0,
        projected_hold_cents: 1,
        projected_posted_cents: 0,
      },
    ];
    const invariants = (result().invariants ?? []).map((row) => ({ ...row, outside }));
    const lines = formatReport(result({ failures, invariants }));
    const text = lines.join('\n');

    expectToFit(lines);
    const shown = failures.filter((_, n) => text.includes(`failure ${n} `)).length;
    expect(shown).toBeGreaterThan(2);
    expect(text).toContain('off by hold -1, posted 0');
    expect(text).toContain(`and ${30 - shown} more`);
    expect(lines.at(-1)).toBe('FAIL');
  });

  it('AC6: a failure longer than a line is wrapped without losing text', () => {
    const id = 'Q'.repeat(200);
    const lines = formatReport(result({ failures: [`zero_sum failed for ${id} today`] }));

    expectToFit(lines);
    expect(lines.join('').match(/Q/g)).toHaveLength(200);
    expect(lines.join('\n')).toContain('today');
  });

  it('AC4: a run that never sent anything is one line naming the address', () => {
    const lines = formatReport({
      url: 'http://localhost:3000',
      seed: 1,
      events: 10,
      failures: ['GET /health answered 503'],
    });

    expect(lines).toEqual(['FAIL: http://localhost:3000: GET /health answered 503']);
  });

  it('AC7: violations outside this run are shown and do not fail it', () => {
    const invariants = (result().invariants ?? []).map((row) =>
      row.name === 'zero_sum'
        ? { ...row, outside: [{ company_id: 'bystander', balance_sum_cents: 5 }] }
        : row,
    );
    const lines = formatReport(result({ invariants }));

    expect(lines.join('\n')).toMatch(/outside this run: 1.*off by 5: bystander/);
    expect(lines.at(-1)).toBe('PASS');
  });
});

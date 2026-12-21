import { describe, expect, it } from 'vitest';
import { countedLines, countsTowardLimit, parseNumstat } from '../../scripts/pr-size.ts';

describe('pr-size', () => {
  it('counts code and SQL, not tests, docs or the lockfile', () => {
    expect(countsTowardLimit('src/ledger/ingest.ts')).toBe(true);
    expect(countsTowardLimit('src/db/migrations/0002_x.sql')).toBe(true);
    expect(countsTowardLimit('.claude/workflows/deliver.js')).toBe(true);
    expect(countsTowardLimit('test/integration/ingest.test.ts')).toBe(false);
    expect(countsTowardLimit('TASKS.md')).toBe(false);
    expect(countsTowardLimit('.claude/agents/discovery.md')).toBe(false);
    expect(countsTowardLimit('package-lock.json')).toBe(false);
    expect(countsTowardLimit('package.json')).toBe(true);
  });

  it('parses numstat, treating binary files as zero', () => {
    expect(parseNumstat('10\t2\tsrc/a.ts\n-\t-\tlogo.png\n')).toEqual([
      { path: 'src/a.ts', added: 10, deleted: 2 },
      { path: 'logo.png', added: 0, deleted: 0 },
    ]);
  });

  it('sums additions and deletions of counted files only', () => {
    const changes = parseNumstat('100\t20\tsrc/a.ts\n300\t0\ttest/a.test.ts\n5\t5\tSPEC.md\n');
    expect(countedLines(changes)).toBe(120);
  });

  it('measures PR #3 (T-101) as within the limit: 381 code lines of 1297', () => {
    const pr3 = parseNumstat(
      [
        '279\t0\ttest/integration/schema.test.ts',
        '262\t0\ttest/integration/migrate.test.ts',
        '206\t0\ttest/integration/companies.test.ts',
        '102\t0\tsrc/db/migrate.ts',
        '75\t0\ttest/support/database.ts',
        '72\t0\tsrc/db/migrations/0001_initial_schema.sql',
        '57\t0\tsrc/ledger/companies.ts',
        '33\t3\tTASKS.md',
        '34\t0\tsrc/http/routes/companies.ts',
        '31\t0\tsrc/ledger/balances.ts',
        '21\t0\ttest/unit/money.test.ts',
        '17\t2\tsrc/db/pool.ts',
        '17\t1\tsrc/http/server.ts',
        '16\t0\tsrc/ledger/money.ts',
        '15\t0\tscripts/migrate.ts',
        '13\t0\ttest/setup/global-setup.ts',
        '12\t0\ttest/integration/health.test.ts',
        '11\t1\tSPEC.md',
        '7\t0\tsrc/main.ts',
        '6\t0\tsrc/domain/accounts.ts',
        '3\t0\tpackage.json',
        '1\t0\tvitest.config.ts',
      ].join('\n'),
    );
    expect(countedLines(pr3)).toBe(381);
  });
});

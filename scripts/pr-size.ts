import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Rule from project-standards: a PR changes at most this many counted lines.
export const PR_SIZE_LIMIT = 500;

// Decided by João on 2026-12-21: only code and SQL count. Tests, docs and the lockfile do not.
const EXCLUDED = [/^test\//, /\.md$/, /(^|\/)package-lock\.json$/];

export interface FileChange {
  path: string;
  added: number;
  deleted: number;
}

export function countsTowardLimit(path: string): boolean {
  return !EXCLUDED.some((pattern) => pattern.test(path));
}

/** Parses `git diff --numstat` output. Binary files ("-\t-\tpath") count as zero lines. */
export function parseNumstat(output: string): FileChange[] {
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [added = '0', deleted = '0', ...rest] = line.split('\t');
      return {
        path: rest.join('\t'),
        added: added === '-' ? 0 : Number(added),
        deleted: deleted === '-' ? 0 : Number(deleted),
      };
    });
}

export function countedLines(changes: FileChange[]): number {
  return changes
    .filter((change) => countsTowardLimit(change.path))
    .reduce((total, change) => total + change.added + change.deleted, 0);
}

function main(): void {
  // Usage: npm run pr:size -- [base=main] [head=HEAD]
  const base = process.argv[2] ?? 'main';
  const head = process.argv[3] ?? 'HEAD';
  const numstat = execFileSync('git', ['diff', '--numstat', '--no-renames', `${base}...${head}`], {
    encoding: 'utf8',
  });
  const changes = parseNumstat(numstat);
  for (const change of changes) {
    const lines = change.added + change.deleted;
    const note = countsTowardLimit(change.path) ? '' : '  (not counted)';
    console.log(`${String(lines).padStart(6)}  ${change.path}${note}`);
  }
  const total = countedLines(changes);
  const verdict = total <= PR_SIZE_LIMIT ? 'within limit' : 'OVER LIMIT: split this PR';
  console.log(`\ncounted lines in ${base}...${head}: ${total} / ${PR_SIZE_LIMIT} — ${verdict}`);
  process.exitCode = total <= PR_SIZE_LIMIT ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

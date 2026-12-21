---
name: project-standards
description: Code, test, git and PR conventions for this repository, the Definition of Done, and the quality-gate checklist. Load before writing, reviewing or gating any change. The engineers and the quality gate use the same checklist.
---

# Project standards

## Stack

TypeScript strict on Node ≥ 22, run with `tsx` (no build step; imports use explicit `.ts` extensions). Fastify, `pg` with hand-written SQL, zod, Vitest, fast-check, Biome. Postgres 16 on port 5433 (`npm run db:up`).

Before using a library API you have not already seen in this repository, check its current docs (Context7). Versions here are recent (zod 4, Vitest 5, Biome 2, TypeScript 7).

## Layout and dependency direction

```
src/domain/   pure logic, no I/O, no imports from other src/ folders
src/db/       pool, migrations (numbered .sql files), migration runner
src/ledger/   use cases; may import domain and db
src/http/     Fastify server, routes, zod schemas; may import ledger
scripts/      CLI entry points
test/unit/    no database
test/integration/  real Postgres via DATABASE_URL
web/          dashboard, talks to the API over HTTP only
```

`domain` must never import `db`, `ledger` or `http`.

## Code style

Decided by João on 2026-12-21 and enforced by Biome through `npm run check`, so the quality gate fails code that breaks them:

- Single quotes in `.ts` and `.js` (Biome keeps double quotes only when the string contains a single quote). Double quotes for JSX attributes.
- Semicolons always. 2-space indentation. Line width 100.
- `any` is a lint error everywhere (`noExplicitAny`).
- `console` is a lint error in `src/` (`noConsole`); allowed in `scripts/` and `test/`.

Run `npx biome check --write .` to apply formatting. `.claude/workflows/*.js` are outside Biome (it cannot parse their top-level `return`); keep them in the same style by hand.

## Code

- Money: integers in cents only (see `ledger-domain`).
- SQL: parameterized queries only (`$1`), never string concatenation of values. Schema changes only via a new numbered migration; never edit a merged migration.
- Validate every HTTP input with zod at the route; inside, trust the types.
- Errors: domain anomalies are data, not exceptions. Throw only for programmer errors or infrastructure failures. HTTP layer maps known errors to status codes; unknown errors → 500 with no internal detail in the body.
- No `any`, no non-null `!` without a comment saying why it is safe, no `@ts-ignore`.
- No `console` in `src/` (use the Fastify logger); Biome enforces it. Scripts may print.
- Names say what things are; comments say why, not what.
- Files stay focused; a file growing past ~250 lines is a signal to split.

## Tests

- Test-first for behaviour changes: write the failing test, see it fail, then implement.
- Every acceptance criterion in the task brief maps to at least one named test. Put the criterion id in the test name, e.g. `it("AC2: duplicate event returns 200 and changes nothing")`.
- Domain logic: unit tests with hand-computed expected values, plus property tests where an algebraic property exists.
- Anything touching SQL or concurrency: integration test against real Postgres. No mocking the database.
- Integration tests clean up after themselves (truncate in `beforeEach`), and never depend on order.
- A bug fix starts with a test that reproduces the bug.

## Git

- Branch: `feat/T-123-short-slug`, `fix/T-123-short-slug` or `chore/T-123-short-slug`, from up-to-date `main`.
- Conventional commits: `feat(ledger): …`, `fix(http): …`, `test(domain): …`, `docs: …`, `chore: …`. Reference the task id in the body.
- Small commits; tests in the same commit as the code they cover.
- End commit messages with the attribution line the session provides.
- Never commit `.env`, credentials, or generated files.
- Never push to `main`, never merge, never force-push a branch with an open PR.

## Pull requests

Use `.github/pull_request_template.md`. Fill every section: task, brief summary, acceptance criteria with the test that covers each, review rounds, quality-gate evidence, open minor findings.

## Definition of Done (author's checklist = quality-gate checklist)

Each item is checked by running something, and the evidence is the command, its exit code and the tail of its output.

| # | Check | How |
|---|---|---|
| Q1 | Typecheck, lint, format and tests pass | `npm run check` exits 0 |
| Q2 | Each acceptance criterion maps to a test that passes | Grep the `ACn:` ids in `test/`; every id from the brief is present |
| Q3 | Layering respected | `grep -rn "from \"\.\./\(db\|ledger\|http\)" src/domain` returns nothing |
| Q4 | No leftover debug code or secrets | `grep -rnE "console\.log|debugger|\.only\(|TODO|FIXME" src` — each hit justified or removed; no credentials in diff |
| Q5 | Money handled as integers | No `parseFloat`, `toFixed`, `/ 100`, or `numeric`/`real`/`double` in diff |
| Q6 | SQL is parameterized; schema changes are new migrations | Read the diff |
| Q7 | Ledger invariants still hold | When `src/ledger`, `src/db` or `src/domain` changed and the chaos script exists: `npm run chaos -- --events 200` exits 0 |
| Q8 | TASKS.md row is current and has a history line for this round | Read TASKS.md |
| Q9 | Docs updated if behaviour or commands changed | README / SPEC.md touched when needed |
| Q10 | Commits follow the convention and reference the task | `git log main..HEAD --format=%s%n%b` |

A check that does not apply is reported as `n/a` with the reason. A check reported without evidence counts as failed.

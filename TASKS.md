# Tasks

Epics and tasks for the card ledger. The design is in [SPEC.md](SPEC.md).

## Rules

- **Status values:** `todo` · `discovery` · `in_progress` · `code_review` · `quality_gate` · `pr_open` · `merged` · `uat` · `done` · `blocked`
- **The owning engineer agent updates its task's row every time the task is in its hands**: at start, at each hand-off to a gate, and after each rework round. It also appends one line to the task's history.
- Intake (`/deliver`) creates the row. `uat-validator` writes `merged`, `uat` and `done`.
- Status changes are committed on the task branch, so they appear in the pull request.
- A task is `done` only after UAT passes on merged code.
- "Built how": **direct** means built in the main session; **pipeline** means built through `/deliver` (SPEC.md, Part B).

## Board

### E0 — Foundation (direct)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-001 | Repository scaffold: git, TypeScript, Biome, Vitest, Docker Compose, `npm run check` | main session | done | — | 2026-12-21 |
| T-002 | Knowledge skills: `ledger-domain`, `project-standards`, `task-tracking` | main session | done | — | 2026-12-21 |
| T-003 | Agents: `discovery`, `backend-engineer`, `frontend-engineer`, `code-reviewer`, `quality-gate`, `uat-validator` | main session | done | — | 2026-12-21 |
| T-004 | Workflows `deliver` and `uat` (saved workflows, run as `/deliver` and `/uat`) | main session | done | — | 2026-12-21 |
| T-005 | GitHub repository and PR template | main session | done | [jpaulodev/card-ledger](https://github.com/jpaulodev/card-ledger) (private) | 2026-12-21 |
| T-006 | Pipeline smoke test: deliver `GET /health` end to end through `/deliver` and `/uat` | backend-engineer | done | [#1](https://github.com/jpaulodev/card-ledger/pull/1) | 2026-12-21 |
| T-007 | Code style: single quotes, `noExplicitAny` and `noConsole` (in `src/`) as errors | main session | done | [#2](https://github.com/jpaulodev/card-ledger/pull/2) | 2026-12-21 |
| T-008 | PR size limit: 500 counted lines (code + SQL), stacked PRs per slice | main session | done | [#4](https://github.com/jpaulodev/card-ledger/pull/4) | 2026-12-21 |
| T-009 | No commits on `main`: UAT records its result through a PR | main session | done | [#5](https://github.com/jpaulodev/card-ledger/pull/5) | 2026-12-22 |

### E1 — Ledger core (pipeline)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-101 | Schema, migrations and company onboarding (`POST /companies`) | backend-engineer | done | [#3](https://github.com/jpaulodev/card-ledger/pull/3) | 2026-12-21 |
| T-102 | Pure projection `project(events)` with anomalies; unit and property tests | backend-engineer | done | [#6](https://github.com/jpaulodev/card-ledger/pull/6) | 2026-12-22 |
| T-103 | Idempotent event ingestion (`POST /events`) and balance read (`GET /companies/:id/balance`) | backend-engineer | done | [#8](https://github.com/jpaulodev/card-ledger/pull/8) | 2026-12-22 |

### E2 — Proof (pipeline)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-201 | Invariant checker (`GET /invariants`) and transaction detail (`GET /transactions/:id`) | backend-engineer | done | [#10](https://github.com/jpaulodev/card-ledger/pull/10) (1/2), [#11](https://github.com/jpaulodev/card-ledger/pull/11) (2/2) | 2026-12-22 |
| T-202 | Chaos simulator (`npm run chaos`) | backend-engineer | done | [#13](https://github.com/jpaulodev/card-ledger/pull/13) (1/3), [#14](https://github.com/jpaulodev/card-ledger/pull/14) (2/3), [#15](https://github.com/jpaulodev/card-ledger/pull/15) (3/3) | 2026-12-22 |

### E3 — Dashboard (direct)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-301 | Dashboard: balances, purchases, invariants, sending events, chaos button | main session | pr_open | [#19](https://github.com/jpaulodev/card-ledger/pull/19) (1/3), [#20](https://github.com/jpaulodev/card-ledger/pull/20) (2/3), [#21](https://github.com/jpaulodev/card-ledger/pull/21) (3/3) | 2026-12-22 |

### E4 — Submission (direct and João)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-401 | README: how to run, how to run the demo | main session | done | [#17](https://github.com/jpaulodev/card-ledger/pull/17) | 2026-12-22 |
| T-402 | `WRITEUP.md`, one page | main session, reviewed by João | done | [#17](https://github.com/jpaulodev/card-ledger/pull/17) | 2026-12-22 |
| T-403 | Video script, about 5 minutes | main session, reviewed by João | in_progress | — | 2026-12-22 |
| T-404 | Record the video | João | todo | — | 2026-12-21 |
| T-405 | Send repository, video and write-up to the recruiter | João | todo | — | 2026-12-21 |

## Done when

| ID | Done when |
|---|---|
| T-001 | `npm run check` passes on an empty project and Postgres starts with one command |
| T-002 | Each skill exists and states its rules without contradicting SPEC.md |
| T-003 | Each agent exists with the tool limits in SPEC.md B3; reviewers have no write tools |
| T-004 | `/deliver` and `/uat` are listed after `/reload-skills` and start their workflows; the round caps and routing in SPEC.md B4 are in the script |
| T-005 | The repository exists and a PR opened from a branch uses the template |
| T-006 | A `GET /health` PR was produced by the pipeline, merged by João and passed UAT |
| T-007 | Biome enforces João's style choices; whole repository reformatted; `npm run check` passes |
| T-008 | `npm run pr:size` measures counted lines; discovery slices; `/deliver` opens one stacked PR per slice; gate Q11 enforces the limit |
| T-009 | `uat-validator` commits on a `chore/T-…-uat` branch and opens a PR; nothing in the pipeline commits on `main` |
| T-101 | Migrations create the five tables with their constraints; creating a company creates four accounts and a funding transfer |
| T-102 | The hotel case and each anomaly pass; the permutation property holds |
| T-103 | Duplicate returns 200, conflicting payload 409, out-of-order events converge, concurrent events on one transaction do not double-apply |
| T-201 | `/invariants` reports the three checks of SPEC.md A9 and names offending rows when a check fails |
| T-202 | About 1,000 shuffled, duplicated, concurrent events end with all invariants passing and balances equal to the reference |
| T-301 | The page shows live data, sends events and runs a small chaos check, using only the public API |
| T-401 | A reviewer can go from clone to a passing chaos run by following the README alone |
| T-402 | One page; covers problem, approach, trade-offs, AI use, next steps |
| T-403 | Fits in 5 minutes; covers problem, reason, design, code walkthrough, live demo |

## Task details

Discovery adds one section per task here: acceptance criteria, checklist per domain, and a history line per pipeline round.

### E0 — Foundation

**History**
- 2026-12-21 · T-001 · scaffold done: `npm run check` passes (typecheck, Biome, 3 tests); `npm run db:up` starts Postgres 16 on 5433
- 2026-12-21 · T-002 · skills `ledger-domain`, `project-standards`, `task-tracking` written; sign convention fixed (balance = in − out)
- 2026-12-21 · T-003 · six agents written; reviewers have no Edit/Write; skills preloaded via `skills:` frontmatter
- 2026-12-21 · T-004 · `deliver.js` and `uat.js` written and syntax-checked; entry-point skills dropped (a saved workflow is its own command); registration pending `/reload-skills`
- 2026-12-21 · T-004 · agents and `/deliver`, `/uat` registered in the session
- 2026-12-21 · T-005 · private repository created with João's approval, `main` pushed over HTTPS; template use is verified by T-006's PR
- 2026-12-21 · T-007 · style rules chosen by João after T-006: single quotes, semicolons always, width 100, `noExplicitAny` and `noConsole` (src/) as errors; reformatted on a separate PR so T-006's diff stayed reviewable
- 2026-12-21 · T-007 · PR #2 merged by João
- 2026-12-21 · T-008 · João: PRs over 500 lines are too hard to review (T-101's PR #3 had 1,297). Decided: count code + SQL only, split into stacked PRs, PR #3 reviewed as is (381 counted lines). Workflow control flow verified with a scripted fake agent (14 scenarios)
- 2026-12-21 · T-008 · PR #4 merged with João's go-ahead after rebasing on #3 (package.json conflict: kept both `db:migrate` and `pr:size`); a real stacked `/deliver` run is still unverified
- 2026-12-21 · T-009 · João: never commit directly on `main`, always by PR. The T-101 UAT and T-008 done commits moved from local `main` to this branch; `uat-validator` now opens a PR for TASKS.md
- 2026-12-22 · T-009 · PR #5 merged by João
- 2026-12-22 · T-401 · README written and followed step by step from a clean clone: `npm ci`, database, migration, server on port 3100, the hotel case in zsh and bash, chaos run ending in PASS, `npm run check` with 307 tests. Inline comments after commands removed: interactive zsh passes them as arguments
- 2026-12-22 · T-402 · `WRITEUP.md` written; rendered to one Letter page
- 2026-12-22 · T-403 · script drafted and handed to João; kept out of the repository because it is not part of the submission
- 2026-12-22 · T-401, T-402 · [#17](https://github.com/jpaulodev/card-ledger/pull/17) merged by João → done

### T-006 — Pipeline smoke test: `GET /health` with database connectivity

**Type:** feature · **Domains:** backend · **Branch:** feat/T-006-health-endpoint

**Acceptance criteria**
- AC1: With Postgres reachable at `DATABASE_URL`, `GET /health` returns `200`, content-type `application/json`, body exactly `{"status":"ok","database":"up"}`.
- AC2: With `DATABASE_URL` unreachable (e.g. `postgres://ledger:ledger@127.0.0.1:1/ledger`), `GET /health` returns `503` within 5 s with body exactly `{"status":"degraded","database":"down"}` (no error message, stack or connection details); the server keeps answering subsequent requests.
- AC3: `buildServer` (`src/http/server.ts`) returns a Fastify instance testable with `app.inject()` without listening on a port.
- AC4: `PORT=<p> npm start` serves `GET /health` on port `<p>` (default 3000); `npm run dev` runs the same server in tsx watch mode.
- AC5: SIGTERM or SIGINT stops the server, closes the pg pool and exits with code 0 within 5 s.
- AC6: `npm run check` exits 0 with Postgres running.

**Checklist**
- [x] backend: `src/db/pool.ts` — `createPool(databaseUrl)` with `connectionTimeoutMillis` and a pool `error` handler; `pingDatabase(pool)` runs `select 1` → boolean
- [x] backend: `src/http/server.ts` — `buildServer({ pingDatabase, logger })`, no `listen`, no import from `src/db`
- [x] backend: `GET /health` route — 200 / 503 with the exact bodies above
- [x] backend: `src/main.ts` — config, pool, server, `listen({ port })`, SIGTERM/SIGINT → `app.close()` then `pool.end()`, exit 0, guarded against double signal
- [x] backend: `package.json` scripts `start` (`tsx src/main.ts`) and `dev` (`tsx watch src/main.ts`)
- [x] backend: `test/integration/health.test.ts` (AC1–AC3) and `test/integration/shutdown.test.ts` (AC4–AC5)
- [x] backend: `npm run check` green (AC6)

**History**
- 2026-12-21 · intake · row added via `/deliver`, owner backend-engineer
- 2026-12-21 · discovery · brief written
- 2026-12-21 · in_progress · branch `feat/T-006-health-endpoint` created from `main`
- 2026-12-21 · code_review · implemented with tests first; 6 new tests (AC1–AC5), `npm run check` green with Postgres up (AC6); SPEC A8/A11 clarified
- 2026-12-21 · quality_gate · code review approved
- 2026-12-21 · pr_open · quality gate approved in round 1 (Q5–Q7 n/a, Q9 minor); PR [#1](https://github.com/jpaulodev/card-ledger/pull/1) opened with 4 open minor findings (CR1-1, CR1-2, CR1-3, QG1-1)
- 2026-12-21 · merged · PR #1 merged into `main` (9ceb0e9)
- 2026-12-21 · uat · passed: AC1–AC6 black-box on `main` (curl 200/503 exact bodies, 503 in ~2 s on blackholed DB, default port 3000, `npm run dev`, SIGTERM/SIGINT exit 0 in ~45 ms with pool closed, `app.inject()` without listening, `npm run check` exit 0) → done

### T-101 — Schema, migrations and company onboarding (`POST /companies`)

**Type:** feature · **Domains:** backend · **Branch:** feat/T-101-schema-and-onboarding

**Acceptance criteria**
- AC1: `migrate(pool, migrationsDir?)` (`src/db/migrate.ts`) applies every unrecorded `src/db/migrations/NNNN_<name>.sql` in numeric order, each in its own transaction, records it in `schema_migrations` and returns the applied versions. On an empty database it creates `schema_migrations`, `companies`, `accounts`, `card_events`, `card_transactions` and `transfers`. A second run returns `[]` and changes nothing.
- AC2: A migration with invalid SQL makes `migrate` reject. That file leaves no partial objects and no record, earlier files stay applied, and later files are not attempted. `npm run db:migrate` exits 0 when it succeeds (printing the applied versions or "nothing to apply") and non-zero on failure or an unreachable DB.
- AC3: Constraints, by SQLSTATE. `transfers`: amount <= 0 gives 23514, from = to gives 23514, an unknown account or card_transaction gives 23503, and a NULL `card_transaction_id` is accepted. `accounts`: a duplicate (company_id, type) gives 23505 and an unknown type gives 23514. `card_events`: a duplicate `event_id` gives 23505, amount <= 0 gives 23514 and currency other than 'USD' gives 23514. `card_transactions`: a duplicate `network_transaction_id` gives 23505. Money columns are `bigint`.
- AC4: `UPDATE` and `DELETE` on `card_events` raise an error and leave the row unchanged; `TRUNCATE` still works.
- AC5: `POST /companies {"name":"Acme","initial_funding_cents":100000}` returns 201 with `{id (uuid), name, initial_funding_cents}`. It creates 1 company, 4 accounts (one per type) and 1 transfer from funding to available for 100000 with `card_transaction_id` NULL. Balances: available 100000, funding -100000, pending 0, settlement 0, sum 0.
- AC6: `initial_funding_cents: 0` returns 201 and creates the company and its 4 accounts with no transfer; all balances are 0.
- AC7: An invalid body (bad or missing `initial_funding_cents`: negative, float, string, or above MAX_SAFE_INTEGER; bad or missing `name`; unknown fields) returns 422 `{"error":"invalid_payload","issues":[...]}` and writes nothing. If an insert fails mid-onboarding, nothing is persisted and the response is 500 with no internal detail.

**Checklist**
- [x] backend: `src/db/migrations/0001_initial_schema.sql`: five tables, CHECK/UNIQUE/FK constraints, indexes on `transfers(from_account_id)`, `transfers(to_account_id)`, `transfers(card_transaction_id)` and `card_events(network_transaction_id)`, and an immutability trigger on `card_events`
- [x] backend: `src/db/migrate.ts`: `migrate(pool, dir?)` with an advisory lock, numeric ordering, filename validation and one transaction per file
- [x] backend: `scripts/migrate.ts` and the `npm run db:migrate` script
- [x] backend: `src/ledger/balances.ts`: balance = Σ to − Σ from, bigint strings parsed with a safe-integer check
- [x] backend: `src/ledger/companies.ts`: `createCompany` in one DB transaction (one client, BEGIN/COMMIT/ROLLBACK, release)
- [x] backend: `src/http/routes/companies.ts`: zod strict schema, 201 / 422 / 500; `createCompany` injected through `ServerDeps` and wired in `src/main.ts`
- [x] backend: Vitest globalSetup runs migrations; AC1–AC2 use a scratch database; existing health tests updated for the new `ServerDeps`
- [x] backend: tests `AC1`–`AC7` named by criterion; `npm run check` green
- [x] backend: SPEC.md A8 documents the `POST /companies` contract

**History**
- 2026-12-21 · intake · row in E1 picked up via `/deliver`, owner backend-engineer
- 2026-12-21 · discovery · brief written
- 2026-12-21 · in_progress · branch `feat/T-101-schema-and-onboarding` created from `main`
- 2026-12-21 · code_review · implemented tests first; 49 new tests (AC1–AC7 plus `parseCents` unit tests), `npm run check` green with Postgres up (7 files, 58 tests); SPEC A6/A8 updated. Note for T-201: no constraint stops a transfer between accounts of different companies
- 2026-12-21 · code_review round 1 · changes requested · 1 major fixed (CR1-1: migrations run on `createMigrationPool` without the 2 s query_timeout, so the advisory lock waits; tests hold the lock past the timeout in-process and via `npm run db:migrate`), 3 minor fixed (CR1-2: 400/415 `bad_request` documented in SPEC A8 and tested; CR1-3: U+0000 in `name` is a 422; CR1-4: ordering test renamed); `npm run check` green (7 files, 65 tests) → code_review
- 2026-12-21 · code_review round 2 · approved → quality_gate
- 2026-12-21 · quality_gate round 1 · approved (Q1–Q6, Q8–Q10 pass; Q7 n/a, no chaos script)
- 2026-12-21 · pr_open · [#3](https://github.com/jpaulodev/card-ledger/pull/3) opened for human review; minor findings CR1-2, CR1-3, CR1-4, CR2-1 listed in the PR (CR2-1 still open)
- 2026-12-21 · merged · PR #3 merged into `main` (c8be8ba)
- 2026-12-21 · uat · passed: AC1–AC7 black-box on `main` against scratch databases (`npm run db:migrate` applied 0001 then "nothing to apply", schema dump unchanged; `migrate()` returned ["0001"] then []; bad 0002 rejected with 0001 kept, no partial table, 0003 not attempted; CLI exit 1 on unreachable or missing DB; psql SQLSTATEs 23514/23503/23505 as listed, money columns bigint; UPDATE/DELETE on card_events raise P0001, row unchanged, TRUNCATE works; curl POST /companies 201 with 4 accounts and funding→available 100000, balances sum 0; funding 0 gives no transfer; 9 invalid bodies 422 with no writes; injected transfer failure gives 500 `{"error":"internal_error"}` and nothing persisted) → done

### T-102 — Pure projection `project(events)` with anomalies

**Type:** feature · **Domains:** backend · **Branch:** feat/T-102-pure-projection

**Acceptance criteria** (positions written as hold/posted, in cents)
- AC1: Hotel case: auth 30000 + final capture 24000 gives 0/24000 with no anomalies, in either order. The capture alone gives 0/24000 with `MISSING_AUTHORIZATION`.
- AC2: Positions without anomalies: no events 0/0; auth 30000 → 30000/0; plus non-final capture 10000 → 20000/10000; plus final capture 5000 → 0/15000; auth 30000 + reversal 10000 → 20000/0; auth 30000 + reversal 30000 → 0/0; auth 30000 + final capture 24000 + refund 4000 → 0/20000; auths 10000 + 5000 → 15000/0.
- AC3: Each anomaly is flagged by its SPEC A5 condition, in table order, without blocking the position: non-final capture 5000 alone → 0/5000 `MISSING_AUTHORIZATION`; auth 10000 + final capture 12000 → 0/12000 `OVER_CAPTURE`; auth 30000 + reversal 10000 + final capture 25000 → 0/25000 `OVER_CAPTURE`; reversal 5000 alone → 0/0 `MISSING_AUTHORIZATION`, `OVER_REVERSAL`; auth 10000 + reversal 15000 → 0/0 `OVER_REVERSAL` only; the same plus non-final capture 1000 → 0/1000 `OVER_CAPTURE`, `OVER_REVERSAL`; auth 10000 + final capture 10000 + refund 12000 → 0/0 `OVER_REFUND`; refund 5000 alone → 0/0 `MISSING_AUTHORIZATION`, `OVER_REFUND`.
- AC4: Boundaries are strict: with an authorization present, captured = authorized − reversed, reversed = authorized (no captures), and refunded = captured each produce no anomaly.
- AC5: Property: any full, duplication-free permutation of any generated event list gives a deeply equal projection, anomalies included, and the input is not mutated.
- AC6: Results are safe integers >= 0. A per-type sum above `Number.MAX_SAFE_INTEGER` throws `RangeError` in every order; a sum of exactly that value is accepted.

**Checklist**
- [x] backend: first commit sets T-009 to `done` with PR #5 and adds its history line
- [x] backend: `src/domain/types.ts`: `EVENT_TYPES`, `ANOMALIES`, `CardEvent` (discriminated union, `final` only on captures), `Projection`
- [x] backend: `src/domain/project.ts`: `project(events)`, pure, SPEC A5 formulas, fixed anomaly order, safe-integer check on sums; doc comment states the precondition (one transaction, events unique by `event_id`)
- [x] backend: `test/unit/project.test.ts`: AC1–AC4 and AC6 with hand-computed values
- [x] backend: `test/unit/project.property.test.ts`: AC5 and AC6 with fast-check 5 (`await fc.assert`, full-length permutations)
- [x] backend: `npm run check` green; `npm run pr:size -- main` within the limit

**History**
- 2026-12-22 · intake · row in E1 picked up via `/deliver`, owner backend-engineer
- 2026-12-22 · discovery · brief written
- 2026-12-22 · in_progress · branch `feat/T-102-pure-projection` created from `main`
- 2026-12-22 · code_review · implemented tests first; 30 new tests (AC1–AC6), `npm run check` green with Postgres up (10 files, 99 tests); an order-dependent and an input-mutating version of `project` were each caught by the AC5 properties. Note for T-103: pass events unique by `event_id`, and decide how ingestion answers the `RangeError`
- 2026-12-22 · code_review round 1 · approved → quality_gate
- 2026-12-22 · quality_gate round 1 · approved → pr_open · [#6](https://github.com/jpaulodev/card-ledger/pull/6)
- 2026-12-22 · pr_open · rule change approved by João: OVER_CAPTURE compares with max(0, authorized − reversed), so an over-reversal with nothing captured is no longer flagged as over-capture; SPEC A5, skill, code and tests updated by the main session, outside the review loop
- 2026-12-22 · merged · PR #6 merged into `main` (8c17bca)
- 2026-12-22 · uat · passed: AC1–AC6 on `main` by calling the exported `project` from a script outside the repository (no HTTP surface until T-103, so no server or database was started): every listed position and anomaly list matched; 2,500 generated lists, 207,038 calls over permutations with frozen input, 0 order mismatches, 0 mutations, 0 differences from an independent SPEC A5 oracle; per-type sum of MAX_SAFE_INTEGER accepted and one above throws `RangeError` in every order → done

### T-201 — Invariant checker (`GET /invariants`) and transaction detail (`GET /transactions/:networkTransactionId`)

**Type:** feature · **Domains:** backend · **Branches:** feat/T-201-1-invariants (AC1–AC6), feat/T-201-2-transaction-detail (AC7–AC10)

**Acceptance criteria** (positions written as hold/posted, in cents)

Slice 1, `GET /invariants`
- AC1: An empty ledger returns 200, `ok: true`, and each check `{ok:true, checked:0, violations:[]}`. Two companies funded with 100000 and three transactions ingested over HTTP (hotel case capture-first, open authorization 30000, lone non-final capture 5000) return `ok: true`, no violations, and `checked` 3 / 2 / 2 for `ledger_equals_projection` / `pending_matches_open_holds` / `zero_sum`.
- AC2: With authorizations of 30000 on ntx-1 and ntx-2, a directly inserted `available → settlement` transfer of 500 linked to ntx-1 gives 200, `ok: false` and one `ledger_equals_projection` violation: ntx-1, its `company_id`, recorded 30000/500, projected 30000/0. The other checks stay ok. An authorization of 30000 inserted with no `card_transactions` row is reported with `company_id` null, recorded 0/0, projected 30000/0.
- AC3: With two funded companies and an authorization of 30000 on the first, a directly inserted unlinked `available → pending` transfer of 700 gives one `pending_matches_open_holds` violation `{company_id, pending_cents:30700, open_holds_cents:30000}`. The other checks stay ok.
- AC4: (a) An unlinked transfer of 900 from company A's `available` to company B's gives two `zero_sum` violations, A -900 and B 900. (b) A transfer of 900 into A's `available` from a non-existent account gives one, A 900. The other checks stay ok.
- AC5: After ingesting at least 100 generated transactions (all event types, final and non-final captures, every anomaly, one per-type sum of 9007199254740991), `/invariants` returns `ok: true` with `checked` equal to the number of transactions.
- AC6: Called repeatedly during concurrent ingestion on shared transactions, every response is 200 with `ok: true`. If the checks cannot run, the answer is 500 `{"error":"internal_error"}` with no internal detail.

Slice 2, `GET /transactions/:networkTransactionId`
- AC7: The hotel case (funding 100000, authorization 30000, final capture 24000) returns 200 with exactly the documented fields: position 0/24000, `anomalies` [], two events in arrival order (`final` only on the capture, no `payload_hash`), and transfers `available → pending` 30000, `pending → available` 30000, `available → settlement` 24000.
- AC8: Capture first gives 0/24000, `MISSING_AUTHORIZATION`, one event, one transfer. After the authorization: same position, no anomalies, two events, still one transfer. Duplicates change nothing. A lone reversal of 5000 gives 0/0, `MISSING_AUTHORIZATION` and `OVER_REVERSAL`, no transfers.
- AC9: Unknown, over 200 characters, or NUL-containing ids return 404 `{"error":"transaction_not_found"}`. A stored id with `/`, `%`, a space and a non-ASCII character is found when percent-encoded. Ids are case-sensitive. No data from other transactions appears.
- AC10: Read during concurrent ingestion on the same transaction, the net of the returned transfers into `pending` and `settlement` equals `position` in every response.

**Checklist**
- [x] backend (1): `src/db/snapshot.ts`: `readSnapshot(pool, fn)`, REPEATABLE READ READ ONLY on one client, with the broken-connection handling used by `ingestEvent`
- [x] backend (1): `src/ledger/invariants.ts`: `checkInvariants`, three checks in SQL, amounts as text through `parseCents`; `zero_sum` aggregates over `accounts`, per company
- [x] backend (1): `src/http/routes/invariants.ts`; `ServerDeps`, `src/main.ts`, `test/support/ledger-app.ts` and the health test stubs wired
- [x] backend (1): `test/integration/invariants.test.ts`: AC1–AC6, each check proven to fail by corrupting data directly
- [x] backend (1): SPEC.md A8 (`/invariants` contract) and A9 (per-company zero sum, SQL projection, one snapshot, known blind spots)
- [x] backend (2): `src/ledger/transactions.ts`: `getTransactionDetail`, position and anomalies from `project(events)`
- [x] backend (2): `src/http/routes/transactions.ts`; `NetworkId` moved to `src/http/schemas.ts`; row-to-`CardEvent` mapping shared with `ingest.ts`; deps wired
- [x] backend (2): `test/integration/transactions.test.ts`: AC7–AC10
- [x] backend (2): SPEC.md A8 (`/transactions/:networkTransactionId` contract)
- [x] backend (each slice): `npm run check` green; `npm run pr:size -- <base>` within the limit

**History**
- 2026-12-22 · intake · row in E2 picked up via `/deliver`, owner backend-engineer
- 2026-12-22 · discovery · brief written; two slices, about 240 and 220 counted lines
- 2026-12-22 · in_progress · slice 1: branch `feat/T-201-1-invariants` created from `main`
- 2026-12-22 · code_review · slice 1: implemented tests first; 13 new tests (AC1–AC6), `npm run check` green with Postgres up (17 files, 192 tests); 313 counted lines. Checked by hand: breaking the SQL projection, the FULL JOIN or the isolation level each fails a test. The byte-order sort is not proven by a test, because the Alpine image sorts in byte order anyway. Each check is a single statement, so the shared snapshot makes the three checks describe one moment rather than being what prevents false violations; `test/integration/snapshot.test.ts` (not in the brief) covers it directly
- 2026-12-22 · quality_gate · slice 1: code review approved; handed to the quality gate
- 2026-12-22 · quality_gate round 1 · slice 1: approved (Q7 n/a); [#10](https://github.com/jpaulodev/card-ledger/pull/10) opened for human review; 2 open minor findings listed in the PR (CR1-1, CR1-2). Status stays `quality_gate` until the PR of slice 2 is open
- 2026-12-22 · slice 1 · both minor findings closed at João's request by the main session, outside the review loop: CR1-1 lists the funding/available case in SPEC A9 as a known gap that T-202 must cover, CR1-2 adds an AC3 test for holds read from events
- 2026-12-22 · in_progress · slice 2: branch `feat/T-201-2-transaction-detail` created from `feat/T-201-1-invariants`
- 2026-12-22 · code_review · slice 2: implemented tests first; 14 new tests (AC7–AC10), `npm run check` green with Postgres up (18 files, 206 tests); 224 counted lines. Checked by hand: dropping the snapshot isolation fails AC10, and dropping either sort key fails AC7. As in slice 1, the byte-order collation itself is not proven, because the Alpine image sorts in byte order anyway
- 2026-12-22 · quality_gate · slice 2: code review approved; handed to the quality gate
- 2026-12-22 · pr_open · slice 2: quality gate approved in round 1 (Q7 n/a), no open minor findings; [#11](https://github.com/jpaulodev/card-ledger/pull/11) opened for human review, to be merged after [#10](https://github.com/jpaulodev/card-ledger/pull/10)
- 2026-12-22 · merged · [#10](https://github.com/jpaulodev/card-ledger/pull/10) and [#11](https://github.com/jpaulodev/card-ledger/pull/11) merged into `main`
- 2026-12-22 · uat · passed: AC1–AC10 on `main` (eee3ba2) over HTTP against a running server and a dedicated, freshly migrated database (dropped afterwards), corruptions injected with `psql`; 28 checks, 0 failures: each corruption reported only by the expected check with the exact amounts; 201 transactions / 667 events `ok: true` and equal to an independent SPEC A5 oracle; during concurrent ingestion 236 `/invariants` reads all `ok: true` and 270 detail reads all with transfers equal to `position` → done

### T-103 — Idempotent event ingestion (`POST /events`) and balance read (`GET /companies/:id/balance`)

**Type:** feature · **Domains:** backend · **Branch:** feat/T-103-idempotent-ingestion

**Acceptance criteria** (balances written as available/pending/posted, in cents)
- AC1: For a company funded with 100000, an authorization of 30000 returns 201 `{event_id, status:"applied"}` and the balance reads 70000/30000/0. A final capture of 24000 (`final` omitted) returns 201 and gives 76000/0/24000. A later refund of 4000 returns 201 and gives 80000/0/20000.
- AC2: Re-sending an accepted event returns 200 `{event_id, status:"duplicate"}` and changes no row count and no balance. JSON key order, `final` omitted versus `true` on a capture, and the same `occurred_at` instant with another offset count as the same payload.
- AC3: Re-sending an accepted `event_id` with any other field changed (still a valid body, even with an unknown company) returns 409 `{error:"event_conflict", event_id}` and changes no row count and no balance.
- AC4: With funding 100000, all 24 arrival orders of {authorization 30000, capture 10000 `final:false`, reversal 5000, refund 4000}, each sent twice, end at 79000/15000/6000. A final capture of 24000 before its authorization of 30000 gives 76000/0/24000 after the capture and after the authorization.
- AC5: Over real HTTP connections and Postgres: (a) 20 simultaneous copies of one new event give one 201 and nineteen 200, applied once; (b) with funding 100000 and an authorization of 30000 applied, 19 distinct non-final captures of 1000, each sent twice, all simultaneous, give nineteen 201 and nineteen 200 and end at 70000/11000/19000.
- AC6: Rejected events return 422 and write nothing. `invalid_payload` with `issues`: missing or unknown field, unknown type, bad `amount_cents` (0, negative, float, string, above MAX_SAFE_INTEGER), currency other than USD, `final` on a non-capture, `company_id` not a UUID, `event_id` or `network_transaction_id` empty, over 200 characters or containing U+0000, `occurred_at` without an offset or with a UTC year outside 0001–9999. `unknown_company`: no such company. `company_mismatch`: the transaction belongs to another company. `amount_out_of_range`: `project()` throws `RangeError` (authorization 1 after 9007199254740991); the earlier position is unchanged.
- AC7: `GET /companies/:id/balance` returns 200 with exactly `{available_cents, pending_cents, posted_cents}` as integers. Unfunded gives 0/0/0; funding 0 plus a final capture of 5000 gives -5000/0/5000. An unknown or malformed id returns 404 `{error:"company_not_found"}`.

**Checklist**
- [x] backend: `src/domain/position.ts`: pure `planTransfers(recorded, projected)`
- [x] backend: `src/ledger/payload-hash.ts`: SHA-256 over all normalized fields
- [x] backend: `src/ledger/ingest.ts`: `ingestEvent` in one DB transaction (SPEC A7); `FOR UPDATE` and the event load are separate statements; rejections roll back; a failed ROLLBACK destroys the client
- [x] backend: `src/ledger/balances.ts`: `getCompanyBalance`, null for an unknown company
- [x] backend: `src/http/routes/events.ts` and the balance route in `src/http/routes/companies.ts`; `ServerDeps` and `src/main.ts` wired; existing tests updated for the new deps
- [x] backend: unit tests for `planTransfers` and the payload hash
- [x] backend: integration tests `AC1`–`AC7` against Postgres, including real concurrent requests, forced lock contention and mid-ingestion failure
- [x] backend: SPEC.md A4, A7 and A8 document the contract, including 422 `amount_out_of_range` with rollback
- [x] backend: `npm run check` green; `npm run pr:size -- main` within the limit

**History**
- 2026-12-22 · intake · row in E1 picked up via `/deliver`, owner backend-engineer
- 2026-12-22 · discovery · brief written; one slice, about 360 counted lines
- 2026-12-22 · in_progress · branch `feat/T-103-idempotent-ingestion` created from `main`
- 2026-12-22 · code_review · implemented tests first; 77 new tests (AC1–AC7), `npm run check` green with Postgres up (15 files, 177 tests); 411 counted lines. Checked by hand: without `FOR UPDATE`, the forced-contention test (pending −5000) and the 19-captures test both fail. The contention test uses a final capture plus a reversal because two plain captures add up correctly even from stale reads. Beyond the brief: `ingestEvent` listens for connection errors, since a connection lost while checked out raised an uncaught error; `createCompany` still has that gap
- 2026-12-22 · code_review round 1 · approved → quality_gate
- 2026-12-22 · quality_gate round 1 · approved (Q7 n/a) → pr_open · [#8](https://github.com/jpaulodev/card-ledger/pull/8) opened for human review; 2 open minor findings listed in the PR (CR1-1, CR1-2)
- 2026-12-22 · pr_open · both minor findings closed at João's request by the main session, outside the review loop: CR1-1 rejects ids with unpaired surrogates (2 new AC6 rows), CR1-2 documented in SPEC A8
- 2026-12-22 · uat · passed: AC1–AC7 on `main` (fdd95da) over HTTP against a running server and a dedicated, freshly migrated database (dropped afterwards), 85 checks, 0 failures: all 24 arrival orders ended at 79000/15000/6000 in two duplication patterns; 20 rounds each of AC5 (a) and (b) gave the exact 201/200 counts and balances; 35 invalid bodies answered 422 `invalid_payload` and the row counts did not change → done

### T-202 — Chaos simulator (`npm run chaos`)

**Type:** feature · **Domains:** backend · **Branches:** feat/T-202-1-chaos-workload (AC1–AC2), feat/T-202-2-chaos-api (HTTP client, parts of AC3, AC4 and AC6), feat/T-202-3-chaos-run (AC3–AC7)

**Acceptance criteria** (balances written as available/pending/posted, in cents)

Slice 1, workload and reference
- AC1: `generateWorkload({ seed, events, runId })` is deterministic: the same arguments give a deeply equal result, another `runId` changes only event and transaction ids, and another seed changes the events. For seed 42 and 1000 events it returns exactly 1000 events with unique `event_id`s and 1300 deliveries: every event at least once plus 300 repeated copies identical to their original, in an order different from the canonical one. With 200 or more events, the set covers all four event types, final and non-final captures, each of the four anomalies, and at least one transaction with 15 or more events.
- AC2: `computeReference` returns the balances per company from the unique events in canonical order, using `project` per transaction and `available = funding - pending - posted`. Funding 100000 with the hotel case, an open authorization of 30000 and a lone non-final capture of 5000 gives 41000/30000/29000; funding 0 with a final capture of 5000 gives -5000/0/5000; a company with no events keeps its funding. Repeating an event does not change the result.

Slices 2 (the HTTP client) and 3 (the command), `npm run chaos`
- AC3: Against a running server on a non-default port, `npm run chaos -- --events 1000 --seed 42 --url http://127.0.0.1:<port>` exits 0 in under 60 s, with 1300 events sent over HTTP, 1000 answered 201, 300 answered 200 and a peak of 50 requests in flight. Output is at most 40 lines of at most 100 columns and shows the server address, the seed and the command that repeats the run; events sent, applied and duplicates; each of the three invariants with its `checked` count; reference and actual balances for each company; last line `PASS`. Without `--seed` a random seed is chosen and printed.
- AC4: The address is `--url`, else `http://localhost:$PORT`, else port 3000. Before any write, `GET /health` must answer 200 with exactly `{"status":"ok","database":"up"}`. An unreachable address, a 503, or another program answering 200 with a different body each give a one-line explanation naming the address, exit code 1 and no POST. An unknown flag or invalid value prints the usage and exits 1 without any request.
- AC5: The run reports `FAIL` and exits 1, naming the company, the balance, the reference and the actual value, for each corruption `/invariants` cannot see (SPEC A9): a duplicated initial funding, an unlinked `available → settlement` transfer, and a transaction's settlement transfer moved to another company's accounts. In all three the invariant lines still show ok. It also reports `FAIL` when the reference is wrong by 1 cent on a correct ledger.
- AC6: The run reports `FAIL` and exits 1 when any `POST /events` answers something other than 201 or 200 (each unexpected status is counted), when the 201 and 200 counts differ from the unique events and copies sent, when an invariant fails for this run's data (naming the check and an offending row), when a response body does not match the SPEC A8 contract, or when a request fails or times out. After a connection failure or timeout it stops sending new events. No stack trace is printed for these cases.
- AC7: On a database with existing data, every row that existed before the run is unchanged after it, in all five ledger tables. Two consecutive runs with the same seed on the same database both end in `PASS`. A violation that existed before the run is reported as outside this run and the result is still `PASS`; a violation on another company that appears during the run gives `FAIL`.

**Checklist**
- [x] backend (1): `scripts/chaos/random.ts`: seeded PRNG, integer range and shuffle
- [x] backend (1): `scripts/chaos/workload.ts`: scenarios, repeated copies and send order from the seed; ids carry a per-run id that does not come from the seed
- [x] backend (1): `scripts/chaos/reference.ts`: reference balances from `project`, with no import from `src/ledger`
- [x] backend (1): `test/unit/chaos-workload.test.ts` and `test/unit/chaos-reference.test.ts`: AC1–AC2
- [x] backend (2): `scripts/chaos/api.ts`: HTTP client with a timeout and zod response schemas; `test/integration/chaos-api.test.ts`
- [x] backend (3): `scripts/chaos/run.ts`: `/health` check, `/invariants` baseline, 50 workers, verification scoped to the run
- [x] backend (3): `scripts/chaos/report.ts`, `scripts/chaos.ts` and the `chaos` script in `package.json`
- [x] backend (3): `test/integration/chaos.test.ts` and `test/unit/chaos-report.test.ts`: AC3–AC7, faults injected through the server's dependencies
- [x] backend (3): SPEC.md A10 (how to run, what fails, limits of the seed) and A11 (layout); `project-standards` Q7 says the server must be running
- [x] backend (each slice): `npm run check` green; `npm run pr:size -- <base>` within the limit

**History**
- 2026-12-22 · intake · row in E2 picked up via `/deliver`, owner backend-engineer
- 2026-12-22 · discovery · brief written; two slices, about 200 and 340 counted lines
- 2026-12-22 · in_progress · slice 1: branch `feat/T-202-1-chaos-workload` created from `main`
- 2026-12-22 · code_review · slice 1: implemented tests first; 23 new unit tests (AC1–AC2), `npm run check` green with Postgres up (20 files, 230 tests); 216 counted lines. Checked by hand: removing the duplicate filter, the shuffle or the busy transaction, or letting the run id reach the seed, each fails a test
- 2026-12-22 · quality_gate · slice 1: code review approved; handed to the quality gate
- 2026-12-22 · slice 1 · quality gate approved in round 1 (Q7 n/a), no open minor findings; `main` merged into the branch to resolve a TASKS.md conflict; [#13](https://github.com/jpaulodev/card-ledger/pull/13) opened for human review. `pr_open` waits for the PR of slice 2
- 2026-12-22 · in_progress · slice 2 as first implemented had 530 counted lines, over the limit, so `/deliver` stopped before its review. The main session split it, following the size rule: slice 2 is the HTTP client with 18 new tests, slice 3 the command. The code is the owner's; review and gate run on both new slices
- 2026-12-22 · in_progress · one AC3 run in about 45 had shown 31 × `500` with sending taking 8 s. Checked with 25 runs of 1,000 events against `npm start`: all PASS, 1.1 s median, 7.7 s worst. The slow spells hit a busy machine (load average 40) and do not grow with the data; no code changed
- 2026-12-22 · code_review · slices 2 and 3 handed to the code reviewer
- 2026-12-22 · code_review round 1 · slice 2 approved; slice 3 changes requested · 1 major fixed (CR3-1: a violation older than the run that grew during it was excused, a false PASS; differences are now compared), 3 minor fixed (CR3-2 the notice shows the difference, CR3-3 one event answered 201 twice fails, CR2-1 slice count in the board)
- 2026-12-22 · code_review round 2 · slices 2 and 3 approved, no open findings → quality_gate; full suite green (307 tests); 159 and 394 counted lines
- 2026-12-22 · quality_gate round 1 · slices 2 and 3 approved, no findings → pr_open · [#14](https://github.com/jpaulodev/card-ledger/pull/14) and [#15](https://github.com/jpaulodev/card-ledger/pull/15) opened for human review, to be merged in order after #13
- 2026-12-22 · uat · passed on merged `main` (4846095): AC1–AC7 checked from the outside against a running server on port 3187 with its own database; faults injected with a proxy and SQL

### T-301 — Dashboard

**Type:** feature · **Domains:** backend, frontend · **Branches:** feat/T-301-1-read-endpoints, feat/T-301-2-page, feat/T-301-3-send-and-chaos

**Acceptance criteria**
- AC1: `GET /companies` lists companies newest first, at most 100, with exactly the fields of SPEC A8.
- AC2: `GET /companies/:id/transactions` lists only that company's purchases, newest first, at most 100, with the position and anomalies that `project` gives.
- AC3: `GET /companies/:id/transactions` answers `404 company_not_found` for an unknown or malformed id.
- AC4: `GET /` serves the page and its files with the right content types, and no other file of the repository.
- AC5: Amounts typed in dollars become integer cents without floating point, and anything that is not a positive amount with at most two decimals is refused.
- AC6: The page's chaos plan has the documented shape, and sending it to the real server gives exactly the expected balance and number of duplicates.
- AC7: In a browser: the hotel case sent out of order ends at $760 available and $240 posted, sending the last event again shows a duplicate, and the chaos button ends in a pass.

**Checklist**
- [x] backend: the two list endpoints (AC1, AC2, AC3)
- [x] frontend: balance and purchases (AC4)
- [x] frontend: sending events and chaos (AC5, AC6, AC7)

**History**
- 2026-12-22 · intake · João: the role is full stack and a page demonstrates the ledger better than a terminal. Scope changed from read-only: the page also sends events and runs chaos. Built directly instead of through `/deliver`, because the deadline is today
- 2026-12-22 · slices · the page came to about 890 lines, over the 500 limit, so it is two pull requests: showing the ledger, then sending events and chaos
- 2026-12-22 · verification · 342 tests pass; `npm run chaos` ends in PASS; in a browser, AC7 holds and the page reports a failure when a balance is changed by one cent. No independent code review or quality gate

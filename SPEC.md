# Card Ledger — Spec

Status: **approved by João on 2026-12-21; C2 defaults stand** · Last updated: 2026-12-21 · Submission deadline: 2026-12-22

This document is the single source of truth for what gets built. Task status lives in [TASKS.md](TASKS.md). No code is written until this spec is approved.

It has two parts:

- **Part A — the product:** a card-transaction ledger that stays correct when network events arrive duplicated and out of order.
- **Part B — the delivery pipeline:** the agents, skills and workflows that build Part A, one reviewed pull request at a time.

---

## Part A — The product

### A1. Problem

A corporate card issuer receives transaction events from the card network: authorizations, captures, reversals and refunds. The network delivers them at least once and in no guaranteed order. A capture can arrive before its authorization; the same event can arrive three times; two events for the same purchase can arrive at the same millisecond.

The company's balance must still be right. A hotel that authorizes $300 and captures $240 must leave the company exactly $240 poorer, whichever order the events land in.

### A2. Scope

In scope:

- Ingest four event types over HTTP, idempotently.
- Record money movement in a double-entry ledger.
- Expose available, pending and posted balances per company.
- Flag anomalies (for example, a capture with no authorization) without losing the money movement.
- Prove correctness with a chaos simulator and an invariant checker.
- Show all of it on one web page, where events can also be sent by hand (A12).

Out of scope, on purpose (these become "what I'd do next"):

- Authorization decisions and spend limits. This is why "balance never goes negative" is **not** an invariant here: a ledger that receives events the network already approved cannot refuse a capture.
- Multiple currencies and FX. USD only.
- Chargebacks and disputes, hold expiry, settlement-file reconciliation.
- Authentication, deployment.

### A3. Approach

Three options were considered for out-of-order events:

| Option | How it works | Why not |
|---|---|---|
| **A. Event log + projection (chosen)** | Store every event. On each new event, recompute the transaction's position from the full set of its events and write only the difference to the ledger. | Recomputes on every event; cheap, since a transaction has a handful of events. |
| B. State machine + parking lot | Apply events in arrival order; park events whose predecessor is missing and retry later. | Many transition combinations, each one a place to be wrong. Hard to prove. |
| C. Reorder window | Buffer for a few seconds and sort by timestamp. | Adds latency and still fails when an event arrives after the window. |

With option A the final position is a function of the **set** of events, not of their arrival order. That property can be stated as a test: any shuffle, with any duplicates, gives the same balances.

### A4. Events

`POST /events` accepts:

| Field | Notes |
|---|---|
| `event_id` | Unique id assigned by the network. The idempotency key. |
| `type` | `authorization`, `capture`, `reversal` or `refund` |
| `network_transaction_id` | Groups the events of one purchase |
| `company_id` | Must exist |
| `amount_cents` | Integer, greater than 0. Never a float. |
| `currency` | `USD` only |
| `final` | Captures only. `true` releases whatever hold remains. Default `true`. |
| `occurred_at` | Network timestamp. Stored, never used for ordering. |

Responses: `201` applied · `200` duplicate (same id, same payload) · `409` same id with a different payload · `422` invalid payload, unknown company, company mismatch within a transaction, or amount out of range.

`POST /events` contract:

- Every field is required except `final`. Unknown fields are rejected, and so is `final` on anything but a capture.
- `event_id` and `network_transaction_id` are 1 to 200 characters (UTF-16 code units) of well-formed Unicode (no unpaired surrogates) without U+0000. `company_id` is a UUID in either case. `amount_cents` is a safe integer.
- `occurred_at` is an ISO 8601 date and time with seconds and an offset (`Z` or `±hh:mm`), whose UTC year is between 0001 and 9999. It is kept with millisecond precision; further digits are dropped.
- `201 { "event_id", "status": "applied" }`.
- `200 { "event_id", "status": "duplicate" }`. Nothing is written.
- `409 { "error": "event_conflict", "event_id" }`. Nothing is written.
- `422 { "error": "invalid_payload", "issues": [...] }` for a body that parses but fails validation.
- `422 { "error": "unknown_company" }` when no company has that id.
- `422 { "error": "company_mismatch" }` when the transaction already belongs to another company. The first event stored fixes the company.
- `422 { "error": "amount_out_of_range" }` when the event would push the transaction's sum for its type past the safe integer range (`project()` throws `RangeError`).
- `400`, `415` and `500` behave as for `POST /companies` (A8). A `500` can follow a commit whose answer was lost, so re-sending is always the right reaction: it gets `200` or `201`.

**Same payload** means that the SHA-256 over all the validated, normalized fields is equal: `final` with its default applied, `company_id` in lower case, `occurred_at` as a UTC instant. JSON key order, an omitted `final: true` and another offset for the same instant are therefore not conflicts.

**A rejected event is not stored.** The whole database transaction rolls back, and the event is evaluated from scratch if it is sent again. `amount_out_of_range` is the one exception to order independence: which event crosses the limit, and is rejected, depends on arrival. It takes amounts near 90 trillion dollars.

### A5. Projection

`project(events)` is a pure function with no I/O. For the events of one transaction:

```
authorized = sum of authorization amounts
captured   = sum of capture amounts
reversed   = sum of reversal amounts
refunded   = sum of refund amounts
closed     = any capture has final = true

hold   = closed ? 0 : max(0, authorized - reversed - captured)
posted = captured - min(refunded, captured)
```

It uses only sums and "any", so it is commutative: order cannot change the result.

Anomalies are returned alongside the position. They flag; they never block:

| Anomaly | Condition |
|---|---|
| `MISSING_AUTHORIZATION` | There are events but no authorization yet |
| `OVER_CAPTURE` | An authorization exists and captured is more than authorized minus reversed, floored at zero (nothing captured is never over-capture) |
| `OVER_REVERSAL` | Reversed more than authorized |
| `OVER_REFUND` | Refunded more than captured |

Worked example, the hotel: authorization $300 then final capture $240 gives `hold = 0`, `posted = 24000`. If the capture arrives first, the position is `posted = 24000` with `MISSING_AUTHORIZATION`; when the authorization arrives the anomaly clears and the position is unchanged.

### A6. Data model

| Table | Purpose | Key constraints |
|---|---|---|
| `companies` | Card-holding companies | — |
| `accounts` | Four per company: `available`, `pending`, `settlement`, `funding` | unique (`company_id`, `type`) |
| `card_events` | Immutable log of every accepted event, with a payload hash | unique `event_id` |
| `card_transactions` | One row per `network_transaction_id`; the lock target | unique `network_transaction_id` |
| `transfers` | One row = one movement: `from_account_id`, `to_account_id`, amount, `card_transaction_id` (null for funding) | `amount_cents > 0`, from ≠ to |

Decisions:

- **A transfer row is balanced by construction.** One row holds both sides, so an unbalanced entry cannot be represented. This trades the classic "entries" table for a constraint the database cannot violate.
- **No balance column.** A balance is the sum of an account's transfers. Nothing to drift, at the cost of a read-time aggregate. Snapshots are a next step.
- **Idempotency lives in the database**, as a unique constraint, not in an application-level check that can race.
- **Ledger history is path-dependent; balances are not.** Two arrival orders may produce different transfer rows and always the same balances.
- **Schema details.** Companies and accounts use UUID ids (`gen_random_uuid()`). `card_events` keys on `event_id`, stores `network_transaction_id` as text with no foreign key (the event is inserted before the transaction row is upserted, A7), `final` only for captures (non-null exactly when `type = 'capture'`), plus `occurred_at` and `payload_hash`. A row-level trigger rejects `UPDATE` and `DELETE` on `card_events`; `TRUNCATE` is unaffected. Money columns are `bigint`.
- **Migrations** are numbered files `src/db/migrations/NNNN_<name>.sql`, applied in numeric order by `npm run db:migrate` (each file in its own transaction, serialized by an advisory lock) and recorded in `schema_migrations`. A merged migration is never edited.

### A7. Ingesting an event

One database transaction per event:

1. Insert into `card_events` with `ON CONFLICT (event_id) DO NOTHING`. If nothing was inserted, compare payload hashes (A4) and answer `200` or `409`. Stop.
2. Upsert the `card_transactions` row and lock it with `SELECT … FOR UPDATE`.
3. Load all events of that transaction and run `project`.
4. Read the current position from `transfers` for that transaction.
5. Insert transfers for the difference:
   - hold up: `available → pending`; hold down: `pending → available`
   - posted up: `available → settlement`; posted down: `settlement → available`
6. Commit. Any other outcome (duplicate, conflict, `422`, failure) rolls back and leaves nothing behind.

Isolation is `READ COMMITTED`. It is enough because every writer for a transaction queues on the same row lock, and the statement that loads events runs after the lock is granted, so it sees everything committed before it. Two concurrent inserts of the same `event_id` are serialized by the unique index.

### A8. Reads

| Endpoint | Returns |
|---|---|
| `POST /companies` | Creates a company, its four accounts and an initial funding transfer (contract below) |
| `GET /companies` | The newest 100 companies |
| `GET /companies/:id/balance` | `available_cents`, `pending_cents`, `posted_cents` |
| `GET /companies/:id/transactions` | The company's newest 100 purchases, each with position and anomalies |
| `GET /transactions/:networkTransactionId` | Events, transfers, current position, anomalies |
| `GET /invariants` | Result of each invariant check, with offending rows if any |
| `GET /health` | Liveness and database connectivity: `200 {"status":"ok","database":"up"}`, or `503 {"status":"degraded","database":"down"}` when `select 1` fails |

`POST /companies` contract:

- Request: `{ "name": string (1..200 chars), "initial_funding_cents": integer >= 0 }` (safe integer; unknown fields rejected).
- `201 { "id": uuid, "name", "initial_funding_cents" }`. The company, its four accounts and, when `initial_funding_cents > 0`, one `funding → available` transfer are written in one database transaction. Zero funding creates no transfer.
- `422 { "error": "invalid_payload", "issues": [...] }` for a body that parses but fails validation; nothing is written. `name` length is counted in UTF-16 code units and `name` must not contain U+0000.
- `400 { "error": "bad_request", "message" }` when the body cannot be parsed (malformed JSON, or an empty body sent as `application/json`), and `415` with the same shape for a content type the server has no parser for. Nothing is written.
- `500 { "error": "internal_error" }` on any unexpected failure, with no internal detail; nothing is written.

`GET /companies` contract:

- `200 { "companies": [{ "id", "name", "created_at" }] }`, newest first, at most 100. An empty ledger gives an empty list.

`GET /companies/:id/transactions` contract:

- `200`, read from one database snapshot:

  ```
  { "transactions": [{ "network_transaction_id", "created_at", "event_count",
                       "position": { "hold_cents", "posted_cents" }, "anomalies": [...] }] }
  ```

- Newest first by `created_at` (when the purchase's first event was stored), at most 100. There is no paging: this feeds the page of A12, it is not a report.
- `position` and `anomalies` are `project(events)`, as in the transaction detail.
- `404 { "error": "company_not_found" }` for an unknown or malformed id.

`GET /companies/:id/balance` contract:

- `200 { "available_cents", "pending_cents", "posted_cents" }`, all integers. `posted_cents` is the balance of the `settlement` account. `available_cents` may be negative (A2).
- `404 { "error": "company_not_found" }` for an unknown or malformed id.
- A URL that is not valid percent-encoding (`/companies/%zz/balance`) never reaches a route: the router answers `400` with Fastify's default error body.

`GET /transactions/:networkTransactionId` contract:

- The id is percent-encoded in the URL (`encodeURIComponent`) and is case-sensitive.
- `200`, read from one database snapshot:

  ```
  { "network_transaction_id", "company_id",
    "position": { "hold_cents", "posted_cents" },
    "anomalies": [...],
    "events": [{ "event_id", "type", "amount_cents", "currency", "final", "occurred_at", "received_at" }],
    "transfers": [{ "id", "from", "to", "amount_cents", "created_at" }] }
  ```

- `position` and `anomalies` are `project(events)`, the function ingestion uses. Comparing that with the transfers is the job of `/invariants`.
- `events` are sorted by `received_at`, then `event_id` in byte order. `final` is present on captures only.
- `transfers` are sorted by `id`, which is a string because it is a 64-bit integer. `from` and `to` are account types.
- Every `*_cents` is an integer. Timestamps are UTC ISO 8601 with milliseconds.
- `404 { "error": "transaction_not_found" }` for an unknown id, or one that no event can have (empty, over 200 characters, containing U+0000).
- An id that is not valid percent-encoding gets the router's `400`, as for the balance.

`GET /invariants` contract:

- `200` whenever the checks could run, even if one fails; callers assert on `ok`, which is true only when all three checks are ok:

  ```
  { "ok", "checks": {
      "ledger_equals_projection":   { "ok", "checked", "violations": [{ "network_transaction_id", "company_id",
                                        "recorded_hold_cents", "recorded_posted_cents",
                                        "projected_hold_cents", "projected_posted_cents" }] },
      "pending_matches_open_holds": { "ok", "checked", "violations": [{ "company_id", "pending_cents", "open_holds_cents" }] },
      "zero_sum":                   { "ok", "checked", "violations": [{ "company_id", "balance_sum_cents" }] } } }
  ```

- A check is `ok` when its `violations` is empty. `checked` is how many transactions (first check) or companies (the other two) were examined, so a caller can tell a pass from an empty ledger.
- All violations are listed, sorted by `network_transaction_id` in byte order or by `company_id`. Every `*_cents` is an integer. In the first check `company_id` is null when events exist without a `card_transactions` row.
- `500 { "error": "internal_error" }` when the checks cannot run, or when a violating amount is outside the safe integer range. Never `ok: true`.

### A9. Invariants

`GET /invariants` checks, in SQL:

1. **Ledger equals projection.** For every transaction, the position derived from `transfers` equals `project(events)`. This covers exactly-once application and convergence.
2. **Pending matches open holds.** Each company's `pending` balance equals the sum of holds of its transactions.
3. **Zero sum.** The balances of each company's accounts add up to zero. Checking per company names the offending rows, and is stricter than one global total: if every company sums to zero, so does the whole ledger.

How they are checked:

- The projection is written a second time, in SQL, instead of calling `project()`. The two implementations check each other, and a test compares them on generated events. A change to the A5 rules must be made in both.
- All three checks read one database snapshot, so the report describes a single moment even while events are being ingested.
- Known corruptions that pass all three checks include: an `available → settlement` transfer linked to no transaction; a transaction's settlement transfer booked entirely between another company's accounts; and a stray transfer between a company's own `funding` and `available`, such as a duplicated initial funding. The API writes none of them. Comparing every balance with an independent reference, `available` included, is what catches them (A10).

### A10. Proof

- **Unit tests** for `project`: hand-written cases with hand-computed results, including the hotel case and each anomaly.
- **Property tests** (fast-check): for any generated event set, every permutation with duplicates, applied incrementally, ends at the same position as `project` on the whole set.
- **Integration tests** against Postgres: duplicates, conflicting payload, out-of-order arrival, concurrent events on one transaction.
- **Chaos simulator** (`npm run chaos`): generates about 1,000 events across scenarios, duplicates about 30%, shuffles, sends them 50 at a time, then calls `/invariants` and compares balances against an in-memory reference run in canonical order. By default that is 1,000 unique events plus 300 repeated copies.

The simulator proves the plumbing: idempotency, locking and convergence under concurrency. It reuses `project`, so it does not prove the projection rules themselves; the hand-written unit tests do that.

Running the simulator:

```
npm run db:up && npm run db:migrate
npm start                              # one terminal
npm run chaos                          # another terminal
```

- `--events <n>` sets the unique events (1 to 10000, default 1000). `--seed <n>` repeats a run (0 to 4294967295, random by default; the report prints it). `--url <base>` is the server's scheme, host and port; without it the address is `http://localhost:$PORT`, or port 3000.
- If another program holds port 3000: `PORT=3100 npm start`, then `npm run chaos -- --url http://localhost:3100`. The simulator sends nothing unless `GET /health` answers exactly as in A8.
- It is an HTTP client of a running server. It creates its own five companies and only adds data through the API, so it can run on a database that already has data, and again with the same seed (ids carry a random part that does not come from the seed). The data it adds stays there.
- It ends in `PASS` with exit code 0, or in `FAIL` with exit code 1. Bad flags also exit 1. It fails when an event gets anything but `201` or `200`; when the number of `201` or `200` answers is not the number of unique events or copies, or one event gets `201` twice; when an answer breaks the A8 contract; when a request gets no answer within 10 s (it then stops sending); when an invariant fails, or did not examine this run's data; or when any available, pending or posted balance differs from the reference.
- Nothing is retried. If the machine stalls, the server's own 2 s database timeouts can answer `500`, which is reported as a failure like any other.
- `/invariants` covers the whole database. A violation that was already there before the run, by the same difference and in data the run did not write, is reported as outside this run and does not fail it. Any other violation does, including an old one that changed during the run.
- The seed fixes the events and the order they are sent in, not how the server interleaves 50 concurrent requests. Repeating a seed repeats the input, not the exact arrival order.

### A11. Stack and layout

TypeScript (strict) on Node 22+, Fastify, `pg` with explicit SQL, zod, Vitest, fast-check, Biome. Postgres 16 through Docker Compose on port 5433 (5432 is often taken by a local install). Library APIs are checked against current documentation before use.

```
src/domain/     project.ts, types.ts        pure, no I/O
src/db/         pool, migrate, migrations/  SQL lives here
src/ledger/     ingest, balances, invariants
src/http/       server, routes, schemas
src/main.ts     composition root: config, pool, server, signals
scripts/        chaos.ts, chaos/            simulator: CLI; workload, reference, HTTP client, report
test/           unit/, integration/
web/            dashboard: plain HTML, CSS and JavaScript (A12)
.claude/        agents/, skills/, workflows/
```

One command, `npm run check`, runs typecheck, lint, format check and all tests. It is the same command the quality gate runs.

### A12. Dashboard

One page, served by the same server at `/`, that makes the ledger visible. It has no framework and no build step, and it is only a client: it talks to the API of A4 and A8 like any other and contains no ledger rules.

- **Balance.** Available, pending and posted for the chosen company, and whether the invariants hold.
- **Purchases.** The company's purchases. Opening one shows its events, in the order they arrived, next to the transfers they caused.
- **Send an event.** A form for any event type, and a way to send the last event again to see it answered as a duplicate.
- **Chaos.** Creates a company, sends the events of 60 purchases shuffled, with repeated copies and in parallel, then compares the balance with expected values and reads `/invariants`.

The page's chaos run is a small demonstration; `npm run chaos` (A10) remains the proof. Its expected values are written by hand per scenario, so unlike the simulator it does not reuse `project`. A browser opens about six connections to one server, so that is how many requests really run at once.

Changed on 2026-12-22 by João: the page was planned as read-only. It now sends events and creates companies, through the endpoints that already existed.

---

## Part B — The delivery pipeline

### B1. Goal

Every feature or bug fix after the bootstrap goes through the same path: discovery, implementation, code review, quality gate, human-reviewed pull request, and user acceptance testing after merge. The author never approves their own work, and a human always owns the merge.

### B2. Flow

```mermaid
flowchart TD
  IN["/deliver: feature or bug"] --> DISC[discovery]
  DISC -->|open questions| HUMAN1[[human answers]]
  DISC --> BE[backend-engineer]
  BE --> FEQ{frontend needed?}
  FEQ -->|yes| FE[frontend-engineer]
  FEQ -->|no| CR
  FE --> CR[code-reviewer]
  CR -->|findings| FIX1[author fixes] --> CR
  CR -->|approved| QG[quality-gate]
  QG -->|findings| FIX2[author fixes] --> CR
  QG -->|approved| PR[open pull request]
  PR --> HUMAN2[[human review and merge]]
  HUMAN2 --> UAT["/uat: uat-validator"]
  UAT -->|pass| DONE([done])
  UAT -->|fail| BUG[new bug task] --> IN
```

| # | Step | Who | Output |
|---|---|---|---|
| 1 | Intake | Human, through `/deliver "<requirement or bug>"` | A task id; its TASKS.md row is written by the owner on the task branch |
| 2 | Discovery | `discovery` | A brief: acceptance criteria, domains involved, affected files, risks, test plan |
| 3 | Implementation | `backend-engineer`, then `frontend-engineer` if the brief says UI is involved | Commits on a task branch, tests included |
| 4 | Code review | `code-reviewer` | Verdict. Findings go back to the author and the loop repeats until approved. |
| 5 | Quality gate | `quality-gate` | Verdict with evidence. Findings go back to the author and the loop repeats until approved. |
| 6 | Pull request | The owning engineer opens it; a **human** reviews and merges | PR link — one per slice when the task is split (B9) |
| 7 | UAT | `uat-validator`, started with `/uat <task id>` after the merge | Pass or fail per acceptance criterion |

### B3. Agents

Defined in `.claude/agents/`. Reviewers have no Edit or Write tool, so they cannot fix what they find. They keep Bash to run `git diff` and the checks, with an instruction to use it read-only; that boundary is a prompt rule, not a hard one. Each agent preloads its knowledge skills through the `skills:` frontmatter field.

| Agent | Responsibility | Can write code? |
|---|---|---|
| `discovery` | Turns a request into a brief. Reads the code, the spec and TASKS.md. Asks instead of guessing: open questions stop the run and return to the human. | No |
| `backend-engineer` | Implements `src/`, `scripts/`, migrations and their tests, test-first. Owns the task row in TASKS.md. | Yes |
| `frontend-engineer` | Implements `web/` and its tests against the API contract the backend step produced. | Yes |
| `code-reviewer` | Reviews the diff for correctness: logic, edge cases, concurrency, money handling, whether the tests test the right thing. | No |
| `quality-gate` | Checks that the repository still meets the project standard, and shows evidence. | No |
| `uat-validator` | After merge, validates acceptance criteria through the public interface only. | TASKS.md only |

**Code review versus quality gate.** The reviewer reads the diff and asks "is this change correct?". The quality gate runs things and asks "does the project still meet its bar?": `npm run check`, a reduced chaos run, every acceptance criterion traced to a test, the standards checklist, TASKS.md and docs updated, no leftover debug code or secrets. The quality gate must attach the command, exit code and output tail for each check; a claim without evidence counts as a failure.

**Independence.** Each review round starts with a fresh context. The reviewer receives the brief and the diff, not the author's reasoning, so it cannot be talked into approving.

### B4. Verdicts and loops

Both gates return the same structure, enforced by a schema:

```
approved: boolean
findings: [{ severity: blocker | major | minor, owner: backend | frontend,
             file, line, problem, suggestion }]
```

- Approved means no `blocker` and no `major`. Minor findings do not block; they are listed in the PR description.
- Each finding names its owner, so it is routed to the agent that wrote the code.
- The author must fix each finding or rebut it with a reason. The next round sees the earlier findings and the rebuttals.
- **A fix requested by the quality gate goes back through code review** before the gate runs again. Otherwise a late fix would reach the PR unreviewed.
- **Each loop is capped at 3 rounds.** On the fourth, the task is marked `blocked` and the run stops with the open findings, for a human to decide. "Repeat until approved" without a cap can burn tokens forever on a disagreement between two agents.

### B5. Skills

Defined in `.claude/skills/`.

| Skill | Kind | Content |
|---|---|---|
| `ledger-domain` | Knowledge | Glossary, event semantics, projection rules, invariants, money rules. Condensed from Part A. |
| `project-standards` | Knowledge | Code and test conventions, branch and commit format, Definition of Done, the quality-gate checklist |
| `task-tracking` | Knowledge | TASKS.md format, the status machine, who writes what |

Agents load the knowledge skills they need: the engineers and the quality gate share `project-standards`, so the author and the gate work from the same checklist.

There are no entry-point skills: a saved workflow in `.claude/workflows/` is itself the command (`/deliver`, `/uat`). After adding or editing one, run `/reload-skills`.

### B6. Workflows

Defined in `.claude/workflows/deliver.js` and `uat.js`. A workflow is a script, so the control flow (loops, round caps, routing) is deterministic and not left to a model's judgment. Each step calls the project agent by name (`agentType`) and gets back a schema-validated result.

**`deliver`** — input: task id, type (`feature` or `bug`), request text.

```
brief = discovery(request)
if brief has open questions: stop, return them to the human

backend-engineer(brief)
if brief.domains includes frontend: frontend-engineer(brief)

repeat (max 3 quality rounds):
    repeat (max 3 review rounds):
        verdict = code-reviewer(brief, diff)
        if approved: break
        send findings to each owner, who fixes or rebuts
    if review not approved after 3 rounds: mark blocked, stop
    verdict = quality-gate(brief)
    if approved: break
    send findings to each owner, who fixes or rebuts

if quality gate not approved after 3 rounds: mark blocked, stop
owner opens the pull request, sets status pr_open
return PR link, round counts, minor findings
```

**`uat`** — input: task id. Checks out the merged `main`, starts Postgres and the server, runs each acceptance criterion as a black-box check (HTTP calls; a browser for UI), and returns evidence per criterion.

Steps 3 to 6 run once per **slice** (B9): a task that would exceed the PR size limit becomes several stacked PRs, each with its own review and gate loops.

The pipeline handles one task at a time, working on a task branch in the main checkout. Parallel deliveries would need a worktree per task and are out of scope.

### B7. Task tracking

[TASKS.md](TASKS.md) at the repository root lists epics and tasks. Its changes are committed on the task branch, so status travels with the code and shows up in the PR.

Status machine:

```
todo → discovery → in_progress → code_review → quality_gate → pr_open → merged → uat → done
                        ↑______________|______________|
                         (rework)                          any state → blocked
```

Who writes:

- **The owning engineer agent updates the task's status every time the task is in its hands**: at start, at each hand-off to a gate, and after each rework round. It also appends one line to the task's history (round, gate, outcome). When a gate approves on the first pass and there is nothing to rework, the workflow gives the owner a short turn only to advance the status.
- Intake and discovery are recorded by the owner when it creates the task branch: it adds the row if the task is new, the task details from the brief, and history lines for both steps. Discovery itself is read-only, and nothing is written on `main`.
- The owner sets `pr_open` when it opens the PR.
- `uat-validator` sets `merged → uat → done`, or `blocked` plus a new linked bug task on failure. It never commits on `main`: it records the result on a `chore/T-…-uat` branch and opens a PR that touches TASKS.md only, which a human merges. Nothing in the pipeline commits directly on `main`.

When a task involves both domains, the backend engineer owns the row and each engineer ticks its own items in the task's checklist.

### B8. Git and GitHub

- Branch per task: `feat/T-103-idempotent-ingestion`, `fix/T-210-…`.
- Conventional commits. Small commits; tests in the same commit as the code they cover.
- The PR description is generated from a template: brief, acceptance criteria, review rounds, quality-gate evidence, minor findings.
- **The pipeline never merges.** Merge is a human action.

### B9. Pull request size

Added on 2026-12-21 after T-101's PR reached 1,297 lines (381 of them code).

- **Limit:** 500 counted lines per PR. Only code and SQL count; tests, Markdown and `package-lock.json` do not. `npm run pr:size -- <base>` measures it and is check Q11 of the quality gate.
- **Discovery slices** a task estimated above ~400 counted lines into ordered slices. Each slice builds, passes `npm run check` and carries its own tests, so it can merge alone. Every acceptance criterion belongs to exactly one slice; the workflow refuses a brief where that is not true.
- **Stacked PRs:** slice 1 targets `main`; slice *n* branches from and targets slice *n−1*. Review and gate see only the slice's own diff. The human merges in order; GitHub retargets the next PR to `main` when the previous branch is deleted.
- **Trade-off:** stacking keeps one `/deliver` run per task and avoids waiting on merges mid-run, at the cost of a rebase if an earlier slice changes during human review. Sequential PRs from `main` would avoid that but need one run, and one human round trip, per slice.
- Pull requests need a GitHub repository. Creating it is a step that waits for explicit approval (see C2).

---

## Part C — Plan

### C1. Order of work

| Epic | Content | Built how |
|---|---|---|
| E0 Foundation | Repository scaffold, skills, agents, workflows, a smoke test of the pipeline | Directly in the main session. The pipeline cannot build itself. |
| E1 Ledger core | Schema, projection, ingestion, balances | Through `/deliver`, one PR per task |
| E2 Proof | Invariants, transaction detail, chaos simulator | Through `/deliver` |
| E3 Dashboard | One page: balances, purchases, invariants, sending events, a small chaos run (A12) | Directly in the main session, for time. |
| E4 Submission | README, one-page write-up, video script, recording | Direct, and by João |

The last task of E0 pushes a trivial change (`GET /health`) through the whole pipeline, to find problems in the pipeline before real work depends on it.

**Cut rule.** The ledger and its proof are the submission; the pipeline is how it gets built. If the pipeline costs more time than it saves, the remaining E1/E2 tasks are built directly and the write-up says so. E3 is dropped first.

### C2. Decisions to confirm in review

Each has a default. Silence means the default stands.

| # | Decision | Default |
|---|---|---|
| 1 | Include the dashboard (E3)? | Yes, as optional and last |
| 2 | GitHub repository visibility | Private during development, shared or made public at submission. **Not created until you say so.** |
| 3 | Loop cap | 3 rounds per gate, then `blocked` and a human decides |
| 4 | Quality-gate fixes go back through code review | Yes |
| 5 | How UAT starts | Manually, with `/uat <task id>` after you merge. Automatic start on merge is a next step. |
| 6 | Language of repository documents | English, since Jeeves reads the repository |
| 7 | Bootstrap E0 outside the pipeline | Yes |

### C3. Risks

| Risk | Mitigation |
|---|---|
| One day left and seven pipeline runs, each waiting on a human review | Coarse tasks, the cut rule above, E3 optional |
| Agents and workflows created mid-session may only register after a session restart | Verified in the E0 smoke test; restart if needed |
| Docker is not running on the development machine | Start Docker Desktop before E1; tests read `DATABASE_URL`, so a local Postgres works as a fallback |
| Token cost of review loops | Round caps; reviewers get the diff, not the repository |

### C4. Deliverables to Jeeves

1. Repository with README (how to run, how to run the demo).
2. `WRITEUP.md`, one page: problem, approach, decisions and trade-offs, how AI was used (this pipeline), what comes next.
3. Video of about 5 minutes, recorded by João: problem, why it was chosen, design, code walkthrough, live chaos demo.

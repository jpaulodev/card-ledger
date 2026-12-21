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
| T-006 | Pipeline smoke test: deliver `GET /health` end to end through `/deliver` and `/uat` | backend-engineer | todo | — | 2026-12-21 |

### E1 — Ledger core (pipeline)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-101 | Schema, migrations and company onboarding (`POST /companies`) | backend-engineer | todo | — | 2026-12-21 |
| T-102 | Pure projection `project(events)` with anomalies; unit and property tests | backend-engineer | todo | — | 2026-12-21 |
| T-103 | Idempotent event ingestion (`POST /events`) and balance read (`GET /companies/:id/balance`) | backend-engineer | todo | — | 2026-12-21 |

### E2 — Proof (pipeline)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-201 | Invariant checker (`GET /invariants`) and transaction detail (`GET /transactions/:id`) | backend-engineer | todo | — | 2026-12-21 |
| T-202 | Chaos simulator (`npm run chaos`) | backend-engineer | todo | — | 2026-12-21 |

### E3 — Dashboard (pipeline, optional)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-301 | Read-only dashboard: balances, transactions, anomalies, invariants | frontend-engineer | todo | — | 2026-12-21 |

### E4 — Submission (direct and João)

| ID | Task | Owner | Status | Branch / PR | Updated |
|---|---|---|---|---|---|
| T-401 | README: how to run, how to run the demo | main session | todo | — | 2026-12-21 |
| T-402 | `WRITEUP.md`, one page | main session, reviewed by João | todo | — | 2026-12-21 |
| T-403 | Video script, about 5 minutes | main session, reviewed by João | todo | — | 2026-12-21 |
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
| T-101 | Migrations create the five tables with their constraints; creating a company creates four accounts and a funding transfer |
| T-102 | The hotel case and each anomaly pass; the permutation property holds |
| T-103 | Duplicate returns 200, conflicting payload 409, out-of-order events converge, concurrent events on one transaction do not double-apply |
| T-201 | `/invariants` reports the three checks of SPEC.md A9 and names offending rows when a check fails |
| T-202 | About 1,000 shuffled, duplicated, concurrent events end with all invariants passing and balances equal to the reference |
| T-301 | The page shows live data from the API and needs no write endpoints |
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

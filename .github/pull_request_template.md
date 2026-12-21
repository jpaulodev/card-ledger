## Task

<!-- Stacked PR? Say so first: "[2/3] — merge after #12". -->

<!-- T-xxx — title. Link to the row in TASKS.md. -->

## What changed

<!-- Two or three sentences from the discovery brief. -->

## Acceptance criteria

| AC | Criterion | Covered by |
|---|---|---|
| AC1 |  | `test/...` › "AC1: ..." |

## Review

- Code review: approved in round _n_ of 3
- Quality gate: approved in round _n_ of 3

**Size:** `npm run pr:size -- <base>` → _n_ / 500 counted lines (code and SQL; tests and docs excluded)

### Quality-gate evidence

| Check | Command | Exit | Result |
|---|---|---|---|
| Q1 | `npm run check` | 0 | pass |

### Open minor findings

<!-- Minor findings that did not block, or "none". -->

## Human review checklist

- [ ] The change does what the task asked
- [ ] I would be comfortable debugging this at 3 a.m.

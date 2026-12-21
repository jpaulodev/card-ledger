---
name: task-tracking
description: How TASKS.md is structured and updated — status values, the status machine, who writes which status, and the history-line format. Load whenever you create, take, hand off or finish a task in this repository.
---

# Task tracking

`TASKS.md` at the repository root is the board. It has: a board table per epic, a "Done when" table, and a "Task details" section with one subsection per task.

## Status machine

```
todo → discovery → in_progress → code_review → quality_gate → pr_open → merged → uat → done
                        ↑______________|______________|      (rework)
any state → blocked
```

## Who writes what

| Status | Written by |
|---|---|
| `discovery` | Recorded by the owner as a history line when it creates the branch (discovery itself is read-only) |
| `in_progress`, `code_review`, `quality_gate`, `pr_open`, `blocked` | **The owning engineer** (the agent named in the Owner column) |
| `merged`, `uat`, `done`, or `blocked` after a failed UAT | `uat-validator` |

The owning engineer updates the row **every time the task is in its hands**: when it starts, when it hands off to a gate, after each rework round, and when it opens the PR. Reviewers and the quality gate never edit TASKS.md; they return verdicts and the owner records them.

When both engineers work on a task, the backend engineer owns the row; the frontend engineer only ticks its own checklist items in the task details.

## How to update

1. Board row: set `Status`, fill `Branch / PR`, set `Updated` to today's date (YYYY-MM-DD).
2. Task details: append one history line:

   ```
   - 2026-12-21 · code_review round 2 · changes requested · 2 major fixed, 1 minor rebutted
   ```

3. Commit the change on the task branch with the work it describes (`chore(tasks): T-103 → quality_gate`). Never commit on `main`, not even TASKS.md: every change reaches `main` through a pull request a human merges. `uat-validator` records its result on a `chore/T-…-uat` branch and opens a PR that touches TASKS.md only.

## Task details subsection (created by discovery, maintained by the owner)

```markdown
### T-103 — Idempotent event ingestion and balance read

**Type:** feature · **Domains:** backend · **Branch:** feat/T-103-idempotent-ingestion

**Acceptance criteria**
- AC1: …
- AC2: …

**Checklist**
- [ ] backend: …
- [ ] frontend: …   (only if the frontend domain is involved)

**History**
- 2026-12-21 · discovery · brief written
```

Keep acceptance criteria numbered `AC1`, `AC2`, … so tests and UAT can reference them.

## New bug from a failed UAT

`uat-validator` adds a row `T-<epic>9x` (next free id in the same epic) with status `todo`, type bug, a link to the failed task, and the failing criterion with its evidence. The failed task is set to `blocked` with a history line pointing to the new bug.

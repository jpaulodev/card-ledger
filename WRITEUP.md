# Card Ledger: write-up

**Problem.** A card network tells an issuer about purchases through events: authorizations, captures, reversals and refunds. They can arrive twice, out of order, or at the same instant. If the ledger trusts arrival order, the company sees the wrong balance. I picked this because it sits at the core of a corporate card product like Jeeves, it is small enough to finish properly, and "correct" can be proven instead of claimed.

**Approach.** Every event is stored once. When one arrives, the service locks that purchase, recalculates its position from *all* its events, and writes only the difference as double-entry transfers. The calculation uses only sums, so arrival order cannot change the result.

**Key decisions and trade-offs**

| Decision | What it costs |
|---|---|
| Recalculate from all events, instead of a state machine that parks early events | More reads per event; a purchase has only a few |
| Idempotency as a unique constraint in Postgres, not a check in code that can race | Every event needs a database write |
| One row per transfer, holding both sides, so an unbalanced entry cannot exist | Less flexible than separate entries, for example for fees |
| No stored balance, so nothing can drift | Reads get slower as history grows; snapshots would fix it |
| Strange events (a capture with no authorization) are flagged, never refused: the money already moved | Available balance can go negative |

**Proof.** A web page shows the ledger live and can send events out of order. `npm run chaos` sends 1,300 shuffled, duplicated, concurrent requests and compares every balance with a reference computed in memory. `GET /invariants` checks the ledger with the same rules written a second time, in SQL. The tests also corrupt the ledger on purpose, to show that these checks can fail.

**How I used AI.** I built it with Claude Code, starting from a spec that I approved before any product code. I set up a small delivery pipeline of agents: discovery, engineer, code reviewer, quality gate, and acceptance testing after the merge. The reviewers have no editing tools; they can only send code back. Every feature reached `main` through a pull request; the web page, added last, skipped the agent reviews for time. I decided the scope, the rules and what got merged.

- *It caught real bugs.* Review found migrations that would time out behind a lock, and a simulator that could print PASS while an old error was growing.
- *It needed steering.* After a 1,290-line pull request I added a 500-line limit, and an automatic check that later stopped an oversized one. One rule in the spec I had approved was wrong, and the AI implemented it faithfully: it flagged an over-capture when nothing had been captured.
- *It has a cost.* Each task took 6 to 34 minutes and roughly 0.4 to 1.1 million tokens. For code that moves money, I think that is the right trade.

**Limits.** One currency, no login, no deployment. The simulator reuses the calculation, so it proves concurrency and idempotency; hand-written tests prove the rules. On a stalled machine, a 2-second database timeout can answer 500; sending the event again is always safe.

**What I'd do next.** (1) Reconcile against the network's settlement file. (2) Expire old holds. (3) Balance snapshots. (4) Multiple currencies. (5) A database constraint against transfers between companies, which today only the code prevents.

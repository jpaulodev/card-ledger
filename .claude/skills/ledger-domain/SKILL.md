---
name: ledger-domain
description: Card-ledger domain rules for this repository — event types, the projection formula, anomalies, accounts, transfer direction, invariants and money handling. Load before discovering, writing, reviewing or testing anything under src/domain, src/ledger, src/db or scripts/chaos.
---

# Ledger domain

Condensed from SPEC.md Part A. If this file and SPEC.md disagree, SPEC.md wins: report the mismatch.

## The problem in one line

Card-network events arrive **at least once and in any order**; balances must end the same regardless.

## Events (`POST /events`)

| Type | Meaning |
|---|---|
| `authorization` | Reserve money (a hold) |
| `capture` | Money actually spent. `final: true` (default) releases whatever hold remains |
| `reversal` | Cancels part or all of an authorization |
| `refund` | Returns captured money |

- `event_id` is the idempotency key. Same id + same payload → `200` duplicate. Same id + different payload → `409`.
- `network_transaction_id` groups the events of one purchase.
- `occurred_at` is stored, **never** used for ordering.
- USD only. `amount_cents` is a positive integer.

## Projection — `project(events)` is pure

```
authorized = Σ authorization     captured = Σ capture
reversed   = Σ reversal          refunded = Σ refund
closed     = any capture with final = true

hold   = closed ? 0 : max(0, authorized - reversed - captured)
posted = captured - min(refunded, captured)
```

Only sums and "any": the result depends on the **set** of events, never on their order. Duplicates are removed by `event_id` before projecting.

| Anomaly | Condition |
|---|---|
| `MISSING_AUTHORIZATION` | events exist but no authorization |
| `OVER_CAPTURE` | an authorization exists and captured > max(0, authorized − reversed) |
| `OVER_REVERSAL` | reversed > authorized |
| `OVER_REFUND` | refunded > captured |

Anomalies **flag, never block**. Money the network already moved is always recorded.

Reference case (the hotel): auth 30000 + final capture 24000 → `hold 0`, `posted 24000`. Capture first → same position, plus `MISSING_AUTHORIZATION` until the auth arrives.

## Accounts and transfers

Each company has four accounts: `available`, `pending`, `settlement`, `funding`.

A transfer row = `from_account_id`, `to_account_id`, positive `amount_cents`. Balanced by construction.

**Sign convention:** balance of an account = Σ amounts where it is `to` − Σ amounts where it is `from`. Money flows *from* one account *to* another; `A → B` below means `from A, to B`. Every query uses this convention.

So after onboarding with 100000: `funding = -100000`, `available = 100000`. After a captured 24000: `available = 76000`, `settlement = 24000`. The four balances always sum to zero.

Applying the difference between the projected and the recorded position:

| Change | Transfer |
|---|---|
| hold up | `available → pending` |
| hold down | `pending → available` |
| posted up | `available → settlement` |
| posted down | `settlement → available` |

Company onboarding: one funding transfer `funding → available`.

**No balance column.** Balances are always aggregated from `transfers`.

## Ingestion — one DB transaction per event

1. `INSERT … ON CONFLICT (event_id) DO NOTHING`; if nothing inserted, compare payload hash → 200 or 409, stop.
2. Upsert `card_transactions`, then `SELECT … FOR UPDATE` on it.
3. Load all events of the transaction (after the lock), run `project`.
4. Read the recorded position from `transfers`.
5. Insert transfers for the difference only. Commit.

Isolation: `READ COMMITTED`. Correct because every writer of a transaction queues on the same row lock and loads events after acquiring it.

## Invariants (`GET /invariants`)

1. For every transaction, position derived from `transfers` == `project(events)`.
2. Each company's `pending` balance == Σ holds of its transactions.
3. All account balances sum to zero.

"Balance never negative" is **not** an invariant: the ledger cannot refuse a capture the network already approved.

## Money rules

- Integers in cents end to end: JSON, TypeScript (`number` within safe range, validated), SQL (`bigint`). Never floats, never `numeric` converted to float.
- `pg` returns `bigint` as string: parse explicitly and check `Number.isSafeInteger`.
- No rounding anywhere: there is no division in this domain. If you find yourself dividing, stop and ask.

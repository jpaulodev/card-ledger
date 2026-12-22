# Card Ledger

A ledger for corporate card transactions that keeps the right balance when the card network sends events **twice, late, out of order and at the same time**.

A hotel authorizes $300 and later captures $240. The company must end up exactly $240 poorer, even if the capture arrives first, or arrives three times. This service guarantees that, and ships with a chaos simulator that tries to prove it wrong.

- [WRITEUP.md](WRITEUP.md): the problem, decisions, trade-offs and use of AI, on one page
- [SPEC.md](SPEC.md): the full design and API contracts
- [TASKS.md](TASKS.md): what was built, in what order, with the review history

## Run it

You need **Node.js 22.12 or newer** and **Docker** (running).

```bash
npm ci
npm run db:up
npm run db:migrate
npm start
```

This starts Postgres 16 on port 5433 and the server on http://localhost:3000. Check it from another terminal: `curl localhost:3000/health` answers `{"status":"ok","database":"up"}`.

There is nothing to configure. To change the defaults, set these environment variables:

| Variable | Default |
|---|---|
| `PORT` | `3000` |
| `DATABASE_URL` | `postgres://ledger:ledger@localhost:5433/ledger` |

If port 3000 is taken, use `PORT=3100 npm start` and replace 3000 with 3100 in the commands below.

## Run the demo

With the server running, open http://localhost:3000:

![The dashboard after a chaos run](docs/dashboard.jpg)

- **The hotel, in the wrong order** sends the capture, then the authorization, then the capture again. The balance is right after every step.
- **Run chaos** sends the events of 60 purchases to a new company, shuffled, repeated and in parallel, and compares the balance with expected values.
- **Send any other event** is a form for trying your own cases.

### The full chaos run

The complete proof runs from another terminal:

```bash
npm run chaos
```

It creates five companies and sends 1,000 card events plus 300 repeated copies, shuffled, 50 at a time, over HTTP. Then it checks the ledger's invariants and compares every balance with a reference computed in memory. It takes a few seconds and ends in `PASS` or `FAIL`:

```
Events   1300 sent in 1025 ms, 50 at a time: 1000 applied (201), 300 duplicates (200)

ledger_equals_projection    ok    217 checked
pending_matches_open_holds  ok    5 checked
zero_sum                    ok    5 checked
...
PASS
```

The report prints a seed; `npm run chaos -- --seed <n>` sends the same events again. Use `--url http://localhost:3100` for a server on another port. It only adds data, so you can run it as often as you like.

### The hotel case by hand

The capture arrives first, then the authorization, then the capture again:

```bash
BASE=http://localhost:3000

COMPANY=$(curl -s $BASE/companies -H 'content-type: application/json' \
  -d '{"name":"Acme","initial_funding_cents":100000}' | node -pe 'JSON.parse(fs.readFileSync(0)).id')

send() {
  curl -s $BASE/events -H 'content-type: application/json' -d "{
    \"event_id\":\"$COMPANY-$1\", \"type\":\"$1\", \"amount_cents\":$2, \"currency\":\"USD\",
    \"network_transaction_id\":\"hotel-$COMPANY\", \"company_id\":\"$COMPANY\",
    \"occurred_at\":\"2026-12-22T10:00:00Z\"}"; echo
}

send capture 24000
send authorization 30000
send capture 24000

curl -s $BASE/companies/$COMPANY/balance; echo
curl -s $BASE/transactions/hotel-$COMPANY; echo
```

The three events answer `applied`, `applied` and `duplicate`. The balance is `{"available_cents":76000,"pending_cents":0,"posted_cents":24000}`: $240 poorer, nothing left on hold. The last command shows the events, transfers, position and anomalies behind it.

## API

| Endpoint | What it does |
|---|---|
| `POST /companies` | Creates a company with its accounts and initial funding |
| `GET /companies` | The newest 100 companies |
| `POST /events` | Takes a network event: `201` applied, `200` duplicate, `409` same id with different content, `422` invalid |
| `GET /companies/:id/balance` | Available, pending and posted balances, in cents |
| `GET /companies/:id/transactions` | A company's newest 100 purchases |
| `GET /transactions/:networkTransactionId` | Events, transfers, position and anomalies of one purchase |
| `GET /invariants` | Checks the whole ledger and names the rows that are wrong |
| `GET /health` | Server and database status |

## How it works

```mermaid
flowchart LR
  N[Card network] -->|POST /events| S[Store the event<br/>unique event_id]
  S --> L[Lock the<br/>card transaction]
  L --> P["project(all its events)"]
  P --> D[Write only the difference<br/>as transfers]
  D --> B[Balance = sum of transfers]
```

All of this is one database transaction. `project` uses only sums, so the order of the events cannot change its result. A balance is never stored: it is always the sum of the transfers.

| Where | What |
|---|---|
| [src/domain/project.ts](src/domain/project.ts) | The rules, as a pure function. Start here |
| [src/ledger/ingest.ts](src/ledger/ingest.ts) | Idempotency, locking and writing the difference |
| [src/ledger/invariants.ts](src/ledger/invariants.ts) | The invariant checks; the rules again, in SQL |
| [src/db/migrations/](src/db/migrations/) | Schema and constraints |
| [scripts/chaos/](scripts/chaos/) | The simulator |
| [web/](web/) | The dashboard: plain HTML, CSS and JavaScript |
| [.claude/](.claude/) | The AI agents, skills and workflows that built this |

## Tests

```bash
npm run check
```

This runs types, lint and all tests. It needs the database from `npm run db:up`.

**The tests empty the tables of the database in `DATABASE_URL`**, so do not run them while the demo is running.

`npm run db:down` removes the database and its data.

-- Ledger schema (SPEC A6). Never edit after merge: later changes go in new numbered files.

CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CONSTRAINT companies_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies (id),
  type text NOT NULL
    CONSTRAINT accounts_type_known CHECK (type IN ('available', 'pending', 'settlement', 'funding')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_company_type_unique UNIQUE (company_id, type)
);

-- One row per network transaction: the row every ingesting writer locks (SPEC A7).
CREATE TABLE card_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network_transaction_id text NOT NULL CONSTRAINT card_transactions_network_id_unique UNIQUE,
  company_id uuid NOT NULL REFERENCES companies (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Append-only log of accepted events. No FK to card_transactions: the event is inserted before
-- the transaction row is upserted (SPEC A7 step 1 then 2).
CREATE TABLE card_events (
  event_id text PRIMARY KEY,
  type text NOT NULL
    CONSTRAINT card_events_type_known
    CHECK (type IN ('authorization', 'capture', 'reversal', 'refund')),
  network_transaction_id text NOT NULL,
  company_id uuid NOT NULL REFERENCES companies (id),
  amount_cents bigint NOT NULL CONSTRAINT card_events_amount_positive CHECK (amount_cents > 0),
  currency text NOT NULL CONSTRAINT card_events_currency_usd CHECK (currency = 'USD'),
  -- Captures only; NULL for every other type.
  final boolean,
  occurred_at timestamptz NOT NULL,
  payload_hash text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_events_final_iff_capture CHECK ((type = 'capture') = (final IS NOT NULL))
);

CREATE INDEX card_events_network_transaction_id_idx ON card_events (network_transaction_id);

-- One row = one balanced movement. Balance of an account = sum(to) - sum(from).
CREATE TABLE transfers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_account_id uuid NOT NULL REFERENCES accounts (id),
  to_account_id uuid NOT NULL REFERENCES accounts (id),
  amount_cents bigint NOT NULL CONSTRAINT transfers_amount_positive CHECK (amount_cents > 0),
  -- NULL for funding transfers.
  card_transaction_id uuid REFERENCES card_transactions (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transfers_distinct_accounts CHECK (from_account_id <> to_account_id)
);

CREATE INDEX transfers_from_account_id_idx ON transfers (from_account_id);
CREATE INDEX transfers_to_account_id_idx ON transfers (to_account_id);
CREATE INDEX transfers_card_transaction_id_idx ON transfers (card_transaction_id);

-- Row-level, so TRUNCATE (test cleanup) is unaffected.
CREATE FUNCTION card_events_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'card_events is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER card_events_immutable
  BEFORE UPDATE OR DELETE ON card_events
  FOR EACH ROW EXECUTE FUNCTION card_events_reject_change();

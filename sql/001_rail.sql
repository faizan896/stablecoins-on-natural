-- Run inside a transaction under the migration advisory lock.
CREATE TABLE IF NOT EXISTS rail_context (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  binding text NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY,
  leg text NOT NULL UNIQUE,
  retry_key text NOT NULL UNIQUE,
  fingerprint text NOT NULL,
  agent text NOT NULL,
  instance text NOT NULL,
  wallet text NOT NULL,
  payee text NOT NULL,
  cents bigint NOT NULL CHECK (cents > 0),
  state text NOT NULL CHECK (state IN ('created','validating','awaiting_authorization','approved','reserved','signed','submitted','pending_confirmation','requires_reconciliation','settled','failed','cancelled','domestic_handoff')),
  quote jsonb NOT NULL,
  held boolean NOT NULL DEFAULT false,
  consumed boolean NOT NULL DEFAULT false,
  CHECK (NOT (held AND consumed)),
  raw_tx text, hash text UNIQUE, nonce bigint,
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS events (
  seq bigserial PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments(id),
  state text NOT NULL,
  reason text,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS settlements (
  payment_id uuid PRIMARY KEY REFERENCES payments(id),
  hash text NOT NULL, log_index integer NOT NULL,
  block_number bigint NOT NULL, block_hash text NOT NULL,
  units numeric(78,0) NOT NULL CHECK (units > 0),
  fee_wei numeric(78,0) NOT NULL CHECK (fee_wei >= 0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(hash,log_index)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_nonce ON payments(nonce)
  WHERE hash IS NOT NULL AND (quote->>'network') = 'ethereum-sepolia';
CREATE INDEX IF NOT EXISTS events_by_payment ON events(payment_id,seq);
-- Mock network storage, written by simulator broadcast outside the payment transaction.
CREATE TABLE IF NOT EXISTS simulated_transfers (
  hash text PRIMARY KEY,
  sender text NOT NULL,
  recipient text NOT NULL,
  units bigint NOT NULL CHECK (units > 0)
);

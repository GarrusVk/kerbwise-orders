CREATE TABLE IF NOT EXISTS orders (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name   text        NOT NULL,
  email           text        NOT NULL,
  amount_minor    integer     NOT NULL CHECK (amount_minor > 0),  -- pence, never floats
  currency        text        NOT NULL CHECK (currency = 'GBP'),
  status          text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  idempotency_key text        UNIQUE,
  fingerprint     text        NOT NULL,  -- hash of the checkout, to catch double taps with no key
  created_at      timestamptz NOT NULL DEFAULT now(),
  paid_at         timestamptz
);
CREATE INDEX IF NOT EXISTS orders_fingerprint ON orders (fingerprint, created_at);

-- One row per Brindlepay event. The primary key is what stops an event being applied twice.
CREATE TABLE IF NOT EXISTS payment_events (
  event_id      text        PRIMARY KEY,
  type          text        NOT NULL,
  order_ref     text,
  amount_minor  bigint,
  currency      text,
  event_created timestamptz,
  review_reason text,  -- set when a person needs to look; shown on /review
  received_at   timestamptz NOT NULL DEFAULT now()
);

-- ReturnDesk schema. Applied to an empty database by `npm run db:setup`.
--
-- The application enforces every business rule and explains refusals. The
-- constraints below are the safety net: they hold even if application code has
-- a bug or two requests race each other.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Declared in lifecycle order, so ORDER BY status sorts sensibly.
CREATE TYPE request_status AS ENUM ('open', 'in_review', 'approved', 'rejected', 'completed');
CREATE TYPE return_reason AS ENUM ('damaged', 'wrong_item', 'size_issue', 'not_as_described', 'changed_mind');
CREATE TYPE resolution_type AS ENUM ('refund', 'replacement', 'store_credit');

CREATE TABLE return_requests (
  id             bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY,
  reference      text GENERATED ALWAYS AS ('RD-' || id::text) STORED NOT NULL UNIQUE,

  customer_name  text NOT NULL CHECK (btrim(customer_name) <> ''),
  customer_email text NOT NULL CHECK (customer_email = lower(btrim(customer_email)) AND customer_email <> ''),
  customer_phone text CHECK (btrim(customer_phone) <> ''),

  -- Stored uppercase so "ord-1" and "ORD-1" cannot slip past the unique index.
  order_number   text NOT NULL CHECK (order_number = upper(btrim(order_number)) AND order_number <> ''),
  item_sku       text NOT NULL CHECK (item_sku = upper(btrim(item_sku)) AND item_sku <> ''),
  item_name      text NOT NULL CHECK (btrim(item_name) <> ''),
  quantity       integer NOT NULL CHECK (quantity > 0),
  reason         return_reason NOT NULL,

  status         request_status NOT NULL DEFAULT 'open',
  resolution     resolution_type,
  refund_amount  numeric(10, 2) CHECK (refund_amount > 0),

  -- Incremented on every change; lets the API detect edits made from a stale screen.
  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  removed_at     timestamptz,

  -- Rule 2: a resolution exists exactly when the request was approved, and an
  -- amount exists exactly when that resolution is a refund. IS NOT DISTINCT FROM
  -- matters: with "=", a NULL resolution makes the CHECK NULL, which passes.
  CONSTRAINT resolution_iff_approved
    CHECK ((resolution IS NOT NULL) = (status IN ('approved', 'completed'))),
  CONSTRAINT amount_iff_refund
    CHECK ((refund_amount IS NOT NULL) = (resolution IS NOT DISTINCT FROM 'refund')),

  -- Rule 5: only open or rejected requests can be off the desk.
  CONSTRAINT removed_only_if_open_or_rejected
    CHECK (removed_at IS NULL OR status IN ('open', 'rejected'))
);

-- Rule 3: one live request per item on an order. A unique index, unlike a
-- SELECT-then-INSERT in code, cannot be beaten by two simultaneous requests.
CREATE UNIQUE INDEX one_live_request_per_item
  ON return_requests (order_number, item_sku)
  WHERE status IN ('open', 'in_review', 'approved') AND removed_at IS NULL;

-- Default list: newest first, removed rows excluded.
CREATE INDEX return_requests_newest
  ON return_requests (created_at DESC, id DESC)
  WHERE removed_at IS NULL;

-- Substring search (ILIKE '%term%'), which a B-tree index cannot serve.
CREATE INDEX return_requests_search
  ON return_requests USING gin (
    reference gin_trgm_ops,
    order_number gin_trgm_ops,
    customer_name gin_trgm_ops,
    customer_email gin_trgm_ops,
    customer_phone gin_trgm_ops
  )
  WHERE removed_at IS NULL;

CREATE TABLE notes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint NOT NULL REFERENCES return_requests (id) ON DELETE RESTRICT,
  body       text NOT NULL CHECK (btrim(body) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notes_by_request ON notes (request_id, created_at, id);

-- Notes are append-only and requests are never hard-deleted.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER notes_are_append_only
  BEFORE UPDATE OR DELETE ON notes
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TRIGGER requests_are_never_deleted
  BEFORE DELETE ON return_requests
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

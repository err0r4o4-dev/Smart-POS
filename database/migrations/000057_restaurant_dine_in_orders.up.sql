BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE restaurant_table_sessions ADD CONSTRAINT restaurant_session_table_identity
 UNIQUE (organization_id,id,table_id);

-- Immutable order intake. Payment and fulfillment evidence will be stored separately.
CREATE TABLE restaurant_dine_in_orders (
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 session_id uuid NOT NULL,
 table_id uuid NOT NULL,
 table_code text NOT NULL CHECK (table_code ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
 table_name text NOT NULL CHECK (length(btrim(table_name)) BETWEEN 1 AND 100),
 idempotency_key uuid NOT NULL,
 request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
 total numeric(18,2) NOT NULL CHECK (total > 0 AND total <= 9999999999999999.99),
 items jsonb NOT NULL CHECK (CASE WHEN jsonb_typeof(items)='array' THEN jsonb_array_length(items) BETWEEN 1 AND 100 ELSE false END),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (organization_id,id),
 UNIQUE (organization_id,session_id,idempotency_key),
 FOREIGN KEY (organization_id,session_id,table_id) REFERENCES restaurant_table_sessions(organization_id,id,table_id)
);

ALTER TABLE restaurant_dine_in_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_dine_in_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY restaurant_dine_in_order_scope ON restaurant_dine_in_orders
 USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
 WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);
GRANT SELECT, INSERT ON restaurant_dine_in_orders TO smartpos_runtime;

COMMIT;

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL row_security = off;

LOCK TABLE restaurant_table_sessions,restaurant_dine_in_orders IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM restaurant_dine_in_orders) THEN
  RAISE EXCEPTION 'Dine-in order history exists; use forward recovery' USING ERRCODE='23514';
 END IF;
END $$;

DROP TABLE restaurant_dine_in_orders;
ALTER TABLE restaurant_table_sessions DROP CONSTRAINT restaurant_session_table_identity;

COMMIT;

-- Reverts 000069. Refuses while any order has no phone so no table order
-- history is rewritten.
BEGIN;

SET LOCAL row_security = off;
LOCK TABLE online_orders IN ACCESS EXCLUSIVE MODE;

DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM online_orders WHERE contact_phone = '') THEN
  RAISE EXCEPTION 'table orders without a phone exist; cannot revert 000069' USING ERRCODE = '23514';
 END IF;
END $$;

ALTER TABLE online_orders DROP CONSTRAINT online_orders_contact_phone_check;
ALTER TABLE online_orders ADD CONSTRAINT online_orders_contact_phone_check
 CHECK (length(contact_phone) BETWEEN 3 AND 30);

COMMIT;

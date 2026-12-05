BEGIN;

SET LOCAL row_security=off;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.restaurant_payment_accounts) OR EXISTS(SELECT 1 FROM public.restaurant_profiles WHERE promptpay_enabled) THEN
  RAISE EXCEPTION 'Connected payment accounts exist; preserve them before downgrading' USING ERRCODE='23514';
 END IF;
END $$;

ALTER TABLE restaurant_profiles DROP COLUMN promptpay_enabled;
DROP FUNCTION restaurant_payment_account_resolve(text,boolean);
DROP TABLE restaurant_payment_accounts;
DROP FUNCTION restaurant_payment_account_guard();

COMMIT;

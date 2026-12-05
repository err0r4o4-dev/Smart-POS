BEGIN;

-- One Stripe connected account per restaurant and mode. SmartPOS keeps only the
-- account ID, readiness flags and a masked payout destination; never keys or KYC.
CREATE TABLE restaurant_payment_accounts (
 organization_id uuid NOT NULL REFERENCES organizations(id),
 livemode boolean NOT NULL,
 provider text NOT NULL DEFAULT 'stripe' CHECK(provider='stripe'),
 account_id text NOT NULL UNIQUE CHECK(account_id ~ '^acct_[A-Za-z0-9]{1,250}$'),
 charges_enabled boolean NOT NULL DEFAULT false,
 payouts_enabled boolean NOT NULL DEFAULT false,
 details_submitted boolean NOT NULL DEFAULT false,
 promptpay_status text CHECK(promptpay_status IN ('active','inactive','pending')),
 payout_bank_last4 text CHECK(payout_bank_last4 ~ '^[0-9]{4}$'),
 payout_bank_name text CHECK(length(payout_bank_name) BETWEEN 1 AND 100 AND payout_bank_name !~ '[\r\n]'),
 status_observed_at timestamptz,
 disconnected_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,livemode)
);

ALTER TABLE restaurant_payment_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_payment_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY restaurant_scope ON restaurant_payment_accounts
 USING(organization_id=nullif(current_setting('app.organization_id',true),'')::uuid)
 WITH CHECK(organization_id=nullif(current_setting('app.organization_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON restaurant_payment_accounts TO smartpos_runtime;

CREATE FUNCTION restaurant_payment_account_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'payment account history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF NEW.organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
  RAISE EXCEPTION 'payment account context mismatch' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.organization_id,NEW.livemode,NEW.provider,NEW.account_id,NEW.created_at) IS DISTINCT FROM (OLD.organization_id,OLD.livemode,OLD.provider,OLD.account_id,OLD.created_at)
  OR (OLD.disconnected_at IS NOT NULL AND NEW.disconnected_at IS DISTINCT FROM OLD.disconnected_at) THEN
   RAISE EXCEPTION 'payment account binding is immutable' USING ERRCODE='23514';
  END IF;
  NEW.updated_at:=now();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER restaurant_payment_account_history BEFORE INSERT OR UPDATE OR DELETE ON restaurant_payment_accounts FOR EACH ROW EXECUTE FUNCTION restaurant_payment_account_guard();

-- Connect webhooks identify the restaurant only by account ID; this resolves it
-- without exposing any other row or bypassing RLS for the caller.
CREATE FUNCTION restaurant_payment_account_resolve(requested_account text, requested_live boolean) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $$
 SELECT account.organization_id FROM public.restaurant_payment_accounts account JOIN public.organizations org ON org.id=account.organization_id
 WHERE account.account_id=requested_account AND account.livemode=requested_live AND org.status='ACTIVE';
$$;
REVOKE ALL ON FUNCTION restaurant_payment_account_guard(),restaurant_payment_account_resolve(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION restaurant_payment_account_resolve(text,boolean) TO smartpos_runtime;

-- Automatic PromptPay is a restaurant-level switch, separate from manual QR.
ALTER TABLE restaurant_profiles ADD COLUMN promptpay_enabled boolean NOT NULL DEFAULT false;

COMMIT;

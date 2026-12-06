BEGIN;

-- Stripe Connect binding for customer payment attempts (design 2026-12-03,
-- gate decisions 2026-12-04). Legacy test-mode platform attempts keep working:
-- they have account_id NULL and livemode false and never enter the new states.
ALTER TABLE online_payment_attempts
 ADD COLUMN account_id text CHECK(account_id ~ '^acct_[A-Za-z0-9]{1,250}$'),
 ADD COLUMN livemode boolean NOT NULL DEFAULT false,
 ADD COLUMN pay_by timestamptz CHECK(pay_by=date_trunc('second',pay_by)),
 ADD COLUMN provider_paid_at timestamptz,
 ADD COLUMN next_check_at timestamptz,
 ADD COLUMN last_checked_at timestamptz,
 ADD COLUMN claim_token uuid,
 ADD COLUMN claim_until timestamptz;
ALTER TABLE online_payment_attempts
 ADD CONSTRAINT online_payment_attempts_live_bound CHECK(NOT livemode OR account_id IS NOT NULL),
 ADD CONSTRAINT online_payment_attempts_connect_window CHECK((account_id IS NULL)=(pay_by IS NULL) AND (pay_by IS NULL OR pay_by<expires_at)),
 ADD CONSTRAINT online_payment_attempts_connect_states CHECK(account_id IS NOT NULL OR state NOT IN ('CHECKING','NOT_CREATED')),
 ADD CONSTRAINT online_payment_attempts_paid_time CHECK(provider_paid_at IS NULL OR state='PAID'),
 ADD CONSTRAINT online_payment_attempts_claim CHECK((claim_token IS NULL)=(claim_until IS NULL));

-- Session IDs: test or live, and the prefix must match the attempt mode.
ALTER TABLE online_payment_attempts DROP CONSTRAINT online_payment_attempts_session_id_check;
ALTER TABLE online_payment_attempts ADD CONSTRAINT online_payment_attempts_session_id_check
 CHECK(session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,220}$' AND (left(session_id,8)='cs_live_')=livemode);
ALTER TABLE online_payment_attempts DROP CONSTRAINT online_payment_attempts_state_check;
ALTER TABLE online_payment_attempts ADD CONSTRAINT online_payment_attempts_state_check
 CHECK(state IN ('REQUESTED','OPEN','PROCESSING','CHECKING','PAID','EXPIRED','NOT_CREATED'));
ALTER TABLE online_payment_attempts DROP CONSTRAINT online_payment_attempts_check;
ALTER TABLE online_payment_attempts ADD CONSTRAINT online_payment_attempts_check
 CHECK((state IN ('REQUESTED','NOT_CREATED'))=(session_id IS NULL));
ALTER TABLE online_payment_inbox DROP CONSTRAINT online_payment_inbox_session_id_check;
ALTER TABLE online_payment_inbox ADD CONSTRAINT online_payment_inbox_session_id_check CHECK(session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,220}$');
ALTER TABLE online_payment_inbox DROP CONSTRAINT online_payment_inbox_event_type_check;
ALTER TABLE online_payment_inbox ADD CONSTRAINT online_payment_inbox_event_type_check
 CHECK(event_type IN ('checkout.session.completed','checkout.session.expired','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed'));
ALTER TABLE online_payment_inbox DROP CONSTRAINT online_payment_inbox_check1;
ALTER TABLE online_payment_inbox ADD CONSTRAINT online_payment_inbox_check1 CHECK(
 (event_type='checkout.session.expired' AND outcome='EXPIRED')
 OR (event_type='checkout.session.completed' AND outcome IN ('PROCESSING','PAID'))
 OR (event_type='checkout.session.async_payment_succeeded' AND outcome='PAID')
 OR (event_type='checkout.session.async_payment_failed' AND outcome='PROCESSING'));
ALTER TABLE online_payment_inbox ADD COLUMN account_id text CHECK(account_id ~ '^acct_[A-Za-z0-9]{1,250}$');
ALTER TABLE online_payment_observations DROP CONSTRAINT online_payment_observations_session_id_check;
ALTER TABLE online_payment_observations ADD CONSTRAINT online_payment_observations_session_id_check CHECK(session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,220}$');
ALTER TABLE online_payment_observations ADD COLUMN account_id text CHECK(account_id ~ '^acct_[A-Za-z0-9]{1,250}$');
ALTER TABLE online_payment_reconciliations DROP CONSTRAINT online_payment_reconciliations_session_id_check;
ALTER TABLE online_payment_reconciliations ADD CONSTRAINT online_payment_reconciliations_session_id_check CHECK(session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,220}$');

CREATE INDEX online_payment_attempts_due ON online_payment_attempts(next_check_at)
 WHERE account_id IS NOT NULL AND state IN ('REQUESTED','OPEN','PROCESSING','CHECKING') AND NOT stock_hold_released;

-- System-written, append-only payment review records (no actor needed).
CREATE TABLE online_payment_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 order_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('SESSION_NOT_CREATED','PAID_AFTER_RELEASE','PAID_LATE','PAID_TIME_UNAVAILABLE','ACCOUNT_DISCONNECTED','PROVIDER_UNREACHABLE')),
 session_id text CHECK(session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,220}$'),
 payment_intent text CHECK(payment_intent ~ '^pi_[A-Za-z0-9]{1,220}$'),
 detail text NOT NULL CHECK(length(detail) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,order_id) REFERENCES online_payment_attempts(organization_id,order_id)
);
CREATE INDEX online_payment_reviews_order ON online_payment_reviews(organization_id,order_id,created_at);
ALTER TABLE online_payment_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE online_payment_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY online_payment_scope ON online_payment_reviews
 USING(organization_id=nullif(current_setting('app.organization_id',true),'')::uuid)
 WITH CHECK(organization_id=nullif(current_setting('app.organization_id',true),'')::uuid);
GRANT SELECT,INSERT ON online_payment_reviews TO smartpos_runtime;
CREATE FUNCTION online_payment_review_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'payment reviews are append only' USING ERRCODE='23514'; END IF;
 IF NEW.organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
  RAISE EXCEPTION 'payment review context mismatch' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER online_payment_review_history BEFORE INSERT OR UPDATE OR DELETE ON online_payment_reviews FOR EACH ROW EXECUTE FUNCTION online_payment_review_guard();

-- Attempt history guard: latest effective body from 000019 plus Connect rules.
CREATE OR REPLACE FUNCTION online_payment_attempt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'payment history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF NEW.organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
  RAISE EXCEPTION 'payment context mismatch' USING ERRCODE='42501';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'REQUESTED' OR NEW.session_id IS NOT NULL OR NEW.payment_intent IS NOT NULL OR NEW.revision<>1 OR NEW.provider_paid_at IS NOT NULL
  OR NOT EXISTS(SELECT 1 FROM public.online_orders doc JOIN public.storefronts shop ON shop.organization_id=doc.organization_id
    WHERE doc.organization_id=NEW.organization_id AND doc.id=NEW.order_id AND doc.stock_reserved AND doc.cart_id IS NULL
    AND doc.status IN ('PENDING','PREPARING','READY') AND shop.slug=NEW.slug AND shop.published AND shop.accepting_orders
    AND NEW.amount_minor=doc.estimated_total*100 AND NEW.expires_at<=doc.expires_at
    AND NEW.expires_at>=now()+interval '30 minutes' AND NEW.expires_at<=now()+interval '24 hours') THEN
   RAISE EXCEPTION 'payment attempt requires an eligible frozen order' USING ERRCODE='23514';
  END IF;
  IF NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.restaurant_payment_accounts account
    WHERE account.organization_id=NEW.organization_id AND account.livemode=NEW.livemode AND account.account_id=NEW.account_id AND account.disconnected_at IS NULL) THEN
   RAISE EXCEPTION 'payment attempt requires the restaurant connected account' USING ERRCODE='23514';
  END IF;
  IF NEW.account_id IS NULL AND EXISTS(SELECT 1 FROM public.restaurant_payment_accounts account WHERE account.organization_id=NEW.organization_id AND account.disconnected_at IS NULL) THEN
   RAISE EXCEPTION 'connected restaurants must take payment on their own account' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF (NEW.organization_id,NEW.order_id,NEW.slug,NEW.amount_minor,NEW.currency,NEW.expires_at,NEW.created_at,NEW.account_id,NEW.livemode,NEW.pay_by)
 IS DISTINCT FROM (OLD.organization_id,OLD.order_id,OLD.slug,OLD.amount_minor,OLD.currency,OLD.expires_at,OLD.created_at,OLD.account_id,OLD.livemode,OLD.pay_by)
 OR NEW.revision<>OLD.revision+1
 OR (OLD.session_id IS NOT NULL AND NEW.session_id IS DISTINCT FROM OLD.session_id)
 OR (OLD.state='PAID' AND (NEW.state<>'PAID' OR NEW.payment_intent IS DISTINCT FROM OLD.payment_intent))
 OR (OLD.provider_paid_at IS NOT NULL AND NEW.provider_paid_at IS DISTINCT FROM OLD.provider_paid_at)
 OR (OLD.state='EXPIRED' AND NEW.state NOT IN ('EXPIRED','PAID'))
 OR (OLD.state='NOT_CREATED' AND NEW.state<>'NOT_CREATED')
 OR (OLD.state='PROCESSING' AND NEW.state IN ('REQUESTED','OPEN'))
 OR (OLD.state='CHECKING' AND NEW.state NOT IN ('CHECKING','PAID','EXPIRED'))
 OR (NEW.state='CHECKING' AND (OLD.state NOT IN ('OPEN','PROCESSING','CHECKING') OR NEW.session_id IS NULL))
 OR (NEW.state='NOT_CREATED' AND OLD.state NOT IN ('REQUESTED','NOT_CREATED')) THEN
  RAISE EXCEPTION 'payment evidence and history are immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.state='EXPIRED' AND EXISTS(SELECT 1 FROM public.online_payment_observations
  WHERE organization_id=NEW.organization_id AND order_id=NEW.order_id AND provider_payment_status='paid') THEN
  RAISE EXCEPTION 'paid provider evidence cannot release a hold' USING ERRCODE='23514';
 END IF;
 IF NEW.state IN ('PAID','EXPIRED') AND NEW.state IS DISTINCT FROM OLD.state
 AND NOT EXISTS(SELECT 1 FROM public.online_payment_inbox event WHERE event.organization_id=NEW.organization_id AND event.order_id=NEW.order_id
  AND event.session_id=NEW.session_id AND event.outcome=NEW.state AND event.payment_intent IS NOT DISTINCT FROM NEW.payment_intent
  AND event.account_id IS NOT DISTINCT FROM NEW.account_id)
 AND NOT EXISTS(SELECT 1 FROM public.online_payment_observations observation WHERE observation.organization_id=NEW.organization_id AND observation.order_id=NEW.order_id
  AND observation.source='RETRIEVE' AND observation.session_id=NEW.session_id AND observation.outcome=NEW.state
  AND observation.payment_intent IS NOT DISTINCT FROM NEW.payment_intent AND observation.account_id IS NOT DISTINCT FROM NEW.account_id) THEN
  RAISE EXCEPTION 'terminal payment state requires durable provider evidence' USING ERRCODE='23514';
 END IF;
 IF NEW.account_id IS NOT NULL AND NEW.state='PAID' AND OLD.state<>'PAID' AND NEW.provider_paid_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.online_payment_reviews review WHERE review.organization_id=NEW.organization_id AND review.order_id=NEW.order_id AND review.kind='PAID_TIME_UNAVAILABLE') THEN
  RAISE EXCEPTION 'connected paid attempts require provider paid time or a review record' USING ERRCODE='23514';
 END IF;
 IF NEW.provider_paid_at IS NOT NULL AND OLD.provider_paid_at IS NULL AND NOT (NEW.state='PAID' AND OLD.state IN ('OPEN','PROCESSING','CHECKING','EXPIRED','PAID')) THEN
  RAISE EXCEPTION 'provider paid time accompanies verified payment' USING ERRCODE='23514';
 END IF;
 IF NEW.state='NOT_CREATED' AND OLD.state<>'NOT_CREATED' AND NOT EXISTS(SELECT 1 FROM public.online_payment_reviews review
  WHERE review.organization_id=NEW.organization_id AND review.order_id=NEW.order_id AND review.kind='SESSION_NOT_CREATED') THEN
  RAISE EXCEPTION 'session-not-created requires durable evidence' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- Hold guard: latest effective body from 000023; NOT_CREATED also releases.
CREATE OR REPLACE FUNCTION online_payment_hold_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 IF TG_OP='INSERT' THEN
  IF NEW.stock_hold_released THEN RAISE EXCEPTION 'payment hold starts unresolved' USING ERRCODE='23514'; END IF;
 ELSE
  IF NEW.stock_hold_released IS DISTINCT FROM OLD.stock_hold_released THEN
   RAISE EXCEPTION 'payment hold release is server derived and irreversible' USING ERRCODE='23514';
  END IF;
  NEW.stock_hold_released:=OLD.stock_hold_released OR NEW.state IN ('EXPIRED','NOT_CREATED') OR EXISTS(SELECT 1 FROM public.online_refund_intents intent
   JOIN public.online_refund_observations observation ON observation.organization_id=intent.organization_id AND observation.refund_id=intent.id
   WHERE intent.organization_id=NEW.organization_id AND intent.order_id=NEW.order_id AND intent.purpose='CANCEL_BEFORE_SHIPMENT' AND intent.state='SUCCEEDED' AND intent.amount_minor=NEW.amount_minor
   AND intent.payment_intent=NEW.payment_intent AND observation.provider_id=intent.provider_id AND observation.outcome='SUCCEEDED');
 END IF;
 RETURN NEW;
END $$;

-- Order release guard: latest effective body from 000023; a NOT_CREATED
-- attempt (verified never charged) no longer blocks closing the order.
CREATE OR REPLACE FUNCTION online_order_payment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE attempt public.online_payment_attempts;
BEGIN
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 SELECT * INTO attempt FROM public.online_payment_attempts WHERE organization_id=NEW.organization_id AND order_id=NEW.id;
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('CANCELLED','REJECTED','EXPIRED') AND attempt.state IS NOT NULL AND attempt.state NOT IN ('EXPIRED','NOT_CREATED')
 AND NOT (NEW.status='CANCELLED' AND OLD.cart_id IS NULL AND EXISTS(SELECT 1 FROM public.online_refund_intents intent JOIN public.online_refund_observations observation ON observation.organization_id=intent.organization_id AND observation.refund_id=intent.id
  WHERE intent.organization_id=NEW.organization_id AND intent.order_id=NEW.id AND intent.purpose='CANCEL_BEFORE_SHIPMENT' AND intent.state='SUCCEEDED' AND intent.amount_minor=attempt.amount_minor AND intent.payment_intent=attempt.payment_intent AND observation.provider_id=intent.provider_id AND observation.outcome='SUCCEEDED')) THEN
  RAISE EXCEPTION 'payment must be reconciled before releasing an order' USING ERRCODE='23514';
 END IF;
 IF attempt.state IS NOT NULL AND (NEW.cart_id IS NOT NULL AND NEW.cart_id IS DISTINCT FROM OLD.cart_id OR NEW.status='COMPLETED') THEN
  IF attempt.state<>'PAID' OR attempt.stock_hold_released OR NEW.cart_id IS NULL OR NEW.status NOT IN ('READY','COMPLETED')
  OR EXISTS(SELECT 1 FROM public.online_refund_intents WHERE organization_id=NEW.organization_id AND order_id=NEW.id) THEN
   RAISE EXCEPTION 'customer payments require unrefunded prepaid settlement' USING ERRCODE='23514';
  END IF;
  IF NEW.status='COMPLETED' AND NOT EXISTS(SELECT 1 FROM public.sales sale JOIN public.pos_checkouts checkout ON checkout.organization_id=sale.organization_id AND checkout.id=sale.checkout_id
   WHERE sale.organization_id=NEW.organization_id AND sale.id=NEW.sale_id AND sale.cart_id=NEW.cart_id AND checkout.prepaid_order_id=NEW.id AND checkout.method='ONLINE_STRIPE' AND checkout.total=NEW.estimated_total) THEN
   RAISE EXCEPTION 'prepaid sale linkage mismatch' USING ERRCODE='23514';
  END IF;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('PREPARING','READY') AND NOT public.storefront_order_live(OLD.organization_id,OLD.id) THEN
  RAISE EXCEPTION 'expired order cannot resume fulfillment' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- Dispatch guard: latest effective body from 000019. Connected attempts use
-- Stripe's 30-minute minimum (frozen at created+31m) instead of the legacy
-- strict 31-minute dispatch margin.
CREATE OR REPLACE FUNCTION online_payment_dispatch_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'payment dispatch is immutable' USING ERRCODE='23514'; END IF;
 IF NEW.organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
  RAISE EXCEPTION 'payment dispatch context mismatch' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.online_payment_attempts attempt
  JOIN public.online_orders doc ON doc.organization_id=attempt.organization_id AND doc.id=attempt.order_id
  JOIN public.storefronts shop ON shop.organization_id=attempt.organization_id
  WHERE attempt.organization_id=NEW.organization_id AND attempt.order_id=NEW.order_id
  AND attempt.state='REQUESTED' AND attempt.session_id IS NULL AND NOT attempt.stock_hold_released
  AND attempt.expires_at>statement_timestamp()+CASE WHEN attempt.account_id IS NULL THEN interval '31 minutes' ELSE interval '30 minutes' END
  AND attempt.expires_at<=statement_timestamp()+interval '24 hours'
  AND (attempt.pay_by IS NULL OR attempt.pay_by>statement_timestamp())
  AND doc.status IN ('PENDING','PREPARING','READY') AND doc.cart_id IS NULL AND shop.published AND shop.accepting_orders AND shop.slug=attempt.slug) THEN
  RAISE EXCEPTION 'payment dispatch requires an eligible frozen attempt' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- Worker discovery across tenants without an RLS-bypassing role: returns only
-- identifiers of due, unreleased connected attempts in the requested mode.
CREATE FUNCTION online_payment_due(requested_limit integer, requested_live boolean) RETURNS TABLE(organization_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $$
 SELECT attempt.organization_id,attempt.order_id FROM public.online_payment_attempts attempt
 JOIN public.organizations org ON org.id=attempt.organization_id AND org.status='ACTIVE'
 WHERE attempt.account_id IS NOT NULL AND attempt.livemode=requested_live AND NOT attempt.stock_hold_released
 AND attempt.state IN ('REQUESTED','OPEN','PROCESSING','CHECKING') AND attempt.next_check_at<=statement_timestamp()
 AND (attempt.claim_until IS NULL OR attempt.claim_until<statement_timestamp())
 ORDER BY attempt.next_check_at,attempt.organization_id,attempt.order_id
 LIMIT least(greatest(requested_limit,1),100);
$$;
REVOKE ALL ON FUNCTION online_payment_due(integer,boolean),online_payment_review_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION online_payment_due(integer,boolean) TO smartpos_runtime;

COMMIT;

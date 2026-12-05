BEGIN;

SET LOCAL row_security=off;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.online_payment_attempts WHERE account_id IS NOT NULL OR livemode OR state IN ('CHECKING','NOT_CREATED'))
 OR EXISTS(SELECT 1 FROM public.online_payment_reviews)
 OR EXISTS(SELECT 1 FROM public.online_payment_inbox WHERE account_id IS NOT NULL OR session_id LIKE 'cs\_live\_%' OR event_type LIKE 'checkout.session.async\_%')
 OR EXISTS(SELECT 1 FROM public.online_payment_observations WHERE account_id IS NOT NULL OR session_id LIKE 'cs\_live\_%')
 OR EXISTS(SELECT 1 FROM public.online_payment_reconciliations WHERE session_id LIKE 'cs\_live\_%') THEN
  RAISE EXCEPTION 'Connected payment history exists; preserve it before downgrading' USING ERRCODE='23514';
 END IF;
END $$;

DROP FUNCTION online_payment_due(integer,boolean);
DROP TABLE online_payment_reviews;
DROP FUNCTION online_payment_review_guard();
DROP INDEX online_payment_attempts_due;

ALTER TABLE online_payment_reconciliations DROP CONSTRAINT online_payment_reconciliations_session_id_check;
ALTER TABLE online_payment_reconciliations ADD CONSTRAINT online_payment_reconciliations_session_id_check CHECK(session_id ~ '^cs_test_[A-Za-z0-9]{1,220}$');
ALTER TABLE online_payment_observations DROP COLUMN account_id;
ALTER TABLE online_payment_observations DROP CONSTRAINT online_payment_observations_session_id_check;
ALTER TABLE online_payment_observations ADD CONSTRAINT online_payment_observations_session_id_check CHECK(session_id ~ '^cs_test_[A-Za-z0-9]{1,220}$');
ALTER TABLE online_payment_inbox DROP COLUMN account_id;
ALTER TABLE online_payment_inbox DROP CONSTRAINT online_payment_inbox_check1;
ALTER TABLE online_payment_inbox ADD CONSTRAINT online_payment_inbox_check1 CHECK((event_type='checkout.session.expired' AND outcome='EXPIRED') OR (event_type='checkout.session.completed' AND outcome IN ('PROCESSING','PAID')));
ALTER TABLE online_payment_inbox DROP CONSTRAINT online_payment_inbox_event_type_check;
ALTER TABLE online_payment_inbox ADD CONSTRAINT online_payment_inbox_event_type_check CHECK(event_type IN ('checkout.session.completed','checkout.session.expired'));
ALTER TABLE online_payment_inbox DROP CONSTRAINT online_payment_inbox_session_id_check;
ALTER TABLE online_payment_inbox ADD CONSTRAINT online_payment_inbox_session_id_check CHECK(session_id ~ '^cs_test_[A-Za-z0-9]{1,220}$');

ALTER TABLE online_payment_attempts DROP CONSTRAINT online_payment_attempts_check;
ALTER TABLE online_payment_attempts ADD CONSTRAINT online_payment_attempts_check CHECK((state='REQUESTED')=(session_id IS NULL));
ALTER TABLE online_payment_attempts DROP CONSTRAINT online_payment_attempts_state_check;
ALTER TABLE online_payment_attempts ADD CONSTRAINT online_payment_attempts_state_check CHECK(state IN ('REQUESTED','OPEN','PROCESSING','PAID','EXPIRED'));
ALTER TABLE online_payment_attempts DROP CONSTRAINT online_payment_attempts_session_id_check;
ALTER TABLE online_payment_attempts ADD CONSTRAINT online_payment_attempts_session_id_check CHECK(session_id ~ '^cs_test_[A-Za-z0-9]{1,220}$');
ALTER TABLE online_payment_attempts
 DROP CONSTRAINT online_payment_attempts_live_bound,
 DROP CONSTRAINT online_payment_attempts_connect_window,
 DROP CONSTRAINT online_payment_attempts_connect_states,
 DROP CONSTRAINT online_payment_attempts_paid_time,
 DROP CONSTRAINT online_payment_attempts_claim,
 DROP COLUMN claim_until,
 DROP COLUMN claim_token,
 DROP COLUMN last_checked_at,
 DROP COLUMN next_check_at,
 DROP COLUMN provider_paid_at,
 DROP COLUMN pay_by,
 DROP COLUMN livemode,
 DROP COLUMN account_id;

-- Restore the exact pre-060 guard bodies (000019 attempt and dispatch, 000023 hold and order).
CREATE OR REPLACE FUNCTION online_payment_attempt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'payment history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF NEW.organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
  RAISE EXCEPTION 'payment context mismatch' USING ERRCODE='42501';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'REQUESTED' OR NEW.session_id IS NOT NULL OR NEW.payment_intent IS NOT NULL OR NEW.revision<>1
  OR NOT EXISTS(SELECT 1 FROM public.online_orders doc JOIN public.storefronts shop ON shop.organization_id=doc.organization_id
    WHERE doc.organization_id=NEW.organization_id AND doc.id=NEW.order_id AND doc.stock_reserved AND doc.cart_id IS NULL
    AND doc.status IN ('PENDING','PREPARING','READY') AND shop.slug=NEW.slug AND shop.published AND shop.accepting_orders
    AND NEW.amount_minor=doc.estimated_total*100 AND NEW.expires_at<=doc.expires_at
    AND NEW.expires_at>=now()+interval '30 minutes' AND NEW.expires_at<=now()+interval '24 hours') THEN
   RAISE EXCEPTION 'payment attempt requires an eligible frozen order' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF (NEW.organization_id,NEW.order_id,NEW.slug,NEW.amount_minor,NEW.currency,NEW.expires_at,NEW.created_at)
 IS DISTINCT FROM (OLD.organization_id,OLD.order_id,OLD.slug,OLD.amount_minor,OLD.currency,OLD.expires_at,OLD.created_at)
 OR NEW.revision<>OLD.revision+1
 OR (OLD.session_id IS NOT NULL AND NEW.session_id IS DISTINCT FROM OLD.session_id)
 OR (OLD.state='PAID' AND (NEW.state<>'PAID' OR NEW.payment_intent IS DISTINCT FROM OLD.payment_intent))
 OR (OLD.state='EXPIRED' AND NEW.state NOT IN ('EXPIRED','PAID'))
 OR (OLD.state='PROCESSING' AND NEW.state IN ('REQUESTED','OPEN')) THEN
  RAISE EXCEPTION 'payment evidence and history are immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.state='EXPIRED' AND EXISTS(SELECT 1 FROM public.online_payment_observations
  WHERE organization_id=NEW.organization_id AND order_id=NEW.order_id AND provider_payment_status='paid') THEN
  RAISE EXCEPTION 'paid provider evidence cannot release a hold' USING ERRCODE='23514';
 END IF;
 IF NEW.state IN ('PAID','EXPIRED') AND NEW.state IS DISTINCT FROM OLD.state
 AND NOT EXISTS(SELECT 1 FROM public.online_payment_inbox event WHERE event.organization_id=NEW.organization_id AND event.order_id=NEW.order_id
  AND event.session_id=NEW.session_id AND event.outcome=NEW.state AND event.payment_intent IS NOT DISTINCT FROM NEW.payment_intent)
 AND NOT EXISTS(SELECT 1 FROM public.online_payment_observations observation WHERE observation.organization_id=NEW.organization_id AND observation.order_id=NEW.order_id
  AND observation.source='RETRIEVE' AND observation.session_id=NEW.session_id AND observation.outcome=NEW.state
  AND observation.payment_intent IS NOT DISTINCT FROM NEW.payment_intent) THEN
  RAISE EXCEPTION 'terminal payment state requires durable provider evidence' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION online_payment_hold_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 IF TG_OP='INSERT' THEN
  IF NEW.stock_hold_released THEN RAISE EXCEPTION 'payment hold starts unresolved' USING ERRCODE='23514'; END IF;
 ELSE
  IF NEW.stock_hold_released IS DISTINCT FROM OLD.stock_hold_released THEN
   RAISE EXCEPTION 'payment hold release is server derived and irreversible' USING ERRCODE='23514';
  END IF;
  NEW.stock_hold_released:=OLD.stock_hold_released OR NEW.state='EXPIRED' OR EXISTS(SELECT 1 FROM public.online_refund_intents intent
   JOIN public.online_refund_observations observation ON observation.organization_id=intent.organization_id AND observation.refund_id=intent.id
   WHERE intent.organization_id=NEW.organization_id AND intent.order_id=NEW.order_id AND intent.purpose='CANCEL_BEFORE_SHIPMENT' AND intent.state='SUCCEEDED' AND intent.amount_minor=NEW.amount_minor
   AND intent.payment_intent=NEW.payment_intent AND observation.provider_id=intent.provider_id AND observation.outcome='SUCCEEDED');
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION online_order_payment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE attempt public.online_payment_attempts;
BEGIN
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 SELECT * INTO attempt FROM public.online_payment_attempts WHERE organization_id=NEW.organization_id AND order_id=NEW.id;
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('CANCELLED','REJECTED','EXPIRED') AND attempt.state IS NOT NULL AND attempt.state<>'EXPIRED'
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
  AND attempt.expires_at>statement_timestamp()+interval '31 minutes' AND attempt.expires_at<=statement_timestamp()+interval '24 hours'
  AND doc.status IN ('PENDING','PREPARING','READY') AND doc.cart_id IS NULL AND shop.published AND shop.accepting_orders AND shop.slug=attempt.slug) THEN
  RAISE EXCEPTION 'payment dispatch requires an eligible frozen attempt' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

COMMIT;

BEGIN;

-- Connected refunds: refund evidence carries the attempt's connected account,
-- and verified Connect webhooks (refund.updated / refund.failed) may record
-- system evidence without a user actor. The refund itself is still requested
-- only by an authorized user; the system never creates refund intents.
ALTER TABLE online_refund_observations ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE online_refund_observations DROP CONSTRAINT online_refund_observations_source_check;
ALTER TABLE online_refund_observations ADD CONSTRAINT online_refund_observations_source_check CHECK(source IN ('CREATE','RETRIEVE','WEBHOOK'));
ALTER TABLE online_refund_observations ADD COLUMN account_id text CHECK(account_id ~ '^acct_[A-Za-z0-9]{1,250}$');
ALTER TABLE online_refund_observations ADD CONSTRAINT online_refund_observations_system_actor CHECK((source='WEBHOOK')=(actor_id IS NULL));
ALTER TABLE online_refund_observations ADD CONSTRAINT online_refund_observations_webhook_account CHECK(source<>'WEBHOOK' OR account_id IS NOT NULL);

ALTER TABLE online_payment_reviews DROP CONSTRAINT online_payment_reviews_kind_check;
ALTER TABLE online_payment_reviews ADD CONSTRAINT online_payment_reviews_kind_check CHECK(kind IN ('SESSION_NOT_CREATED','PAID_AFTER_RELEASE','PAID_LATE','PAID_TIME_UNAVAILABLE','ACCOUNT_DISCONNECTED','PROVIDER_UNREACHABLE','REFUND_REVERSED','CHECKING_UNRESOLVED'));
-- One open escalation per order and kind is enough; workers insert idempotently.
CREATE UNIQUE INDEX online_payment_reviews_once ON online_payment_reviews(organization_id,order_id,kind)
 WHERE kind IN ('PROVIDER_UNREACHABLE','CHECKING_UNRESOLVED','ACCOUNT_DISCONNECTED','PAID_TIME_UNAVAILABLE');

-- Worker discovery (body from 000060) without the organization status filter:
-- an inactive restaurant still has holds and customer money to resolve.
CREATE OR REPLACE FUNCTION online_payment_due(requested_limit integer, requested_live boolean) RETURNS TABLE(organization_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $$
 SELECT attempt.organization_id,attempt.order_id FROM public.online_payment_attempts attempt
 WHERE attempt.account_id IS NOT NULL AND attempt.livemode=requested_live AND NOT attempt.stock_hold_released
 AND attempt.state IN ('REQUESTED','OPEN','PROCESSING','CHECKING') AND attempt.next_check_at<=statement_timestamp()
 AND (attempt.claim_until IS NULL OR attempt.claim_until<statement_timestamp())
 ORDER BY attempt.next_check_at,attempt.organization_id,attempt.order_id
 LIMIT least(greatest(requested_limit,1),100);
$$;

-- Refund guard: latest effective body from 000023 plus Connect rules.
CREATE OR REPLACE FUNCTION online_refund_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE doc public.online_orders; attempt public.online_payment_attempts; intent public.online_refund_intents; actor uuid;
BEGIN
 IF TG_OP='DELETE' OR TG_TABLE_NAME='online_refund_observations' AND TG_OP<>'INSERT' THEN
  RAISE EXCEPTION 'refund history is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
  RAISE EXCEPTION 'refund context mismatch' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 SELECT * INTO doc FROM public.online_orders WHERE organization_id=NEW.organization_id AND id=NEW.order_id;
 SELECT * INTO attempt FROM public.online_payment_attempts WHERE organization_id=NEW.organization_id AND order_id=NEW.order_id;
 actor:=nullif(current_setting('app.user_id',true),'')::uuid;
 IF actor IS NULL THEN
  -- System context: only the verified Connect refund webhook transaction,
  -- which sets app.system_actor, may write connected webhook evidence and
  -- evidence-backed state changes of an existing intent. Other anonymous
  -- (public customer) transactions are denied as before. Columns are read
  -- per table because plpgsql resolves every NEW field it evaluates.
  IF current_setting('app.system_actor',true) IS DISTINCT FROM 'connect_refund_webhook' THEN
   RAISE EXCEPTION 'refund requires management scope' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='online_refund_intents' THEN
   IF TG_OP='INSERT' OR attempt.account_id IS NULL THEN
    RAISE EXCEPTION 'system refund evidence requires a connected webhook' USING ERRCODE='42501';
   END IF;
  ELSIF to_jsonb(NEW)->>'source' IS DISTINCT FROM 'WEBHOOK' OR attempt.account_id IS NULL THEN
   RAISE EXCEPTION 'system refund evidence requires a connected webhook' USING ERRCODE='42501';
  END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.organization_memberships member WHERE member.organization_id=NEW.organization_id AND member.user_id=actor AND member.status='ACTIVE'
   AND (member.role='OWNER' OR member.role='MANAGER' AND EXISTS(SELECT 1 FROM public.branch_memberships assignment JOIN public.branches branch ON branch.organization_id=assignment.organization_id AND branch.id=assignment.branch_id
    WHERE assignment.organization_id=member.organization_id AND assignment.membership_id=member.id AND assignment.branch_id=doc.branch_id AND branch.status='ACTIVE'))) THEN
   RAISE EXCEPTION 'refund requires management scope' USING ERRCODE='42501';
  END IF;
  IF to_jsonb(NEW)->>'source'='WEBHOOK' THEN
   RAISE EXCEPTION 'webhook refund evidence is system written' USING ERRCODE='42501';
  END IF;
 END IF;
 IF TG_TABLE_NAME='online_refund_observations' THEN
  SELECT * INTO intent FROM public.online_refund_intents WHERE organization_id=NEW.organization_id AND id=NEW.refund_id AND order_id=NEW.order_id;
  IF NEW.actor_id IS DISTINCT FROM actor
  OR ROW(NEW.payment_intent,NEW.amount_minor,NEW.currency) IS DISTINCT FROM ROW(intent.payment_intent,intent.amount_minor,intent.currency)
  OR intent.provider_id IS NOT NULL AND NEW.provider_id IS DISTINCT FROM intent.provider_id
  OR to_jsonb(NEW)->>'account_id' IS DISTINCT FROM attempt.account_id THEN
   RAISE EXCEPTION 'refund observation evidence mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.actor_id IS DISTINCT FROM actor OR NEW.state<>'REQUESTED' OR NEW.provider_id IS NOT NULL OR NEW.revision<>1 OR NEW.created_at IS DISTINCT FROM transaction_timestamp()
  OR doc.status NOT IN ('PENDING','PREPARING','READY') OR doc.cart_id IS NOT NULL OR attempt.state IS DISTINCT FROM 'PAID'
  OR ROW(NEW.payment_intent,NEW.amount_minor,NEW.currency) IS DISTINCT FROM ROW(attempt.payment_intent,attempt.amount_minor,attempt.currency)
  OR NEW.amount_minor<>doc.estimated_total*100 THEN
   RAISE EXCEPTION 'refund requires full frozen paid pre-shipment charge' USING ERRCODE='23514';
  END IF;
 ELSE
  IF ROW(NEW.id,NEW.organization_id,NEW.order_id,NEW.actor_id,NEW.purpose,NEW.amount_minor,NEW.currency,NEW.payment_intent,NEW.request_fingerprint,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.order_id,OLD.actor_id,OLD.purpose,OLD.amount_minor,OLD.currency,OLD.payment_intent,OLD.request_fingerprint,OLD.created_at)
  OR NEW.revision<>OLD.revision+1 OR OLD.provider_id IS NOT NULL AND NEW.provider_id IS DISTINCT FROM OLD.provider_id
  OR OLD.state IN ('SUCCEEDED','FAILED','CANCELED') AND NEW.state IS DISTINCT FROM OLD.state
  OR NEW.state='REQUESTED' OR NOT EXISTS(SELECT 1 FROM public.online_refund_observations observation WHERE observation.organization_id=NEW.organization_id AND observation.refund_id=NEW.id AND observation.provider_id=NEW.provider_id AND observation.outcome=NEW.state
   AND (actor IS NOT NULL OR observation.source='WEBHOOK')) THEN
   RAISE EXCEPTION 'refund state requires immutable provider evidence' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

COMMIT;

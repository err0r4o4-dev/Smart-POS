BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL row_security = off;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.online_payment_attempts attempt
    JOIN public.storefront_slug_aliases alias
      ON alias.organization_id = attempt.organization_id
     AND alias.is_migration_origin
    WHERE attempt.slug <> alias.slug
  ) THEN
    RAISE EXCEPTION 'Payment attempts reference rotated storefront slugs; preserve them before downgrading' USING ERRCODE = '23514';
  END IF;
  -- Tracking links and QR codes issued after the upgrade carry the random slug,
  -- which a downgrade would stop resolving.
  IF EXISTS (
    SELECT 1
    FROM public.online_orders doc
    JOIN public.storefront_slug_aliases alias
      ON alias.organization_id = doc.organization_id
     AND alias.is_migration_origin
    WHERE doc.created_at > alias.created_at
  ) THEN
    RAISE EXCEPTION 'Online orders were placed under rotated storefront slugs; preserve their links before downgrading' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_slug_aliases WHERE NOT is_migration_origin
  ) THEN
    RAISE EXCEPTION 'Non-migration storefront slug aliases exist; preserve them before downgrading' USING ERRCODE = '23514';
  END IF;
END $$;

DROP TRIGGER storefront_slug_immutable ON storefronts;
DROP FUNCTION storefront_slug_guard();
DROP TRIGGER storefront_slug_alias_disjoint ON storefront_slug_aliases;
DROP FUNCTION storefront_slug_alias_guard();
DROP FUNCTION storefront_slug_taken(text);

-- Restore each migrated storefront's original pre-062 slug.
DO $$
DECLARE
  origin record;
  previous_context text := current_setting('app.organization_id', true);
BEGIN
  FOR origin IN
    SELECT organization_id, slug
    FROM public.storefront_slug_aliases
    WHERE is_migration_origin
    ORDER BY organization_id
  LOOP
    PERFORM set_config('app.organization_id', origin.organization_id::text, true);
    UPDATE public.storefronts
      SET slug = origin.slug
      WHERE organization_id = origin.organization_id;
  END LOOP;
  PERFORM set_config('app.organization_id', COALESCE(previous_context, ''), true);
END $$;

-- Restore exact pre-062 function bodies (000014 resolvers, 000060 dispatch guard).
CREATE OR REPLACE FUNCTION storefront_resolve(requested_slug text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
 SELECT shop.organization_id FROM public.storefronts shop JOIN public.organizations org ON org.id=shop.organization_id
 WHERE shop.slug=requested_slug AND shop.published AND org.status='ACTIVE';
$$;

CREATE OR REPLACE FUNCTION storefront_tracking_resolve(requested_slug text, requested_order uuid, requested_hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
 SELECT doc.organization_id FROM public.online_orders doc JOIN public.storefronts shop ON shop.organization_id=doc.organization_id JOIN public.organizations org ON org.id=doc.organization_id
 WHERE shop.slug=requested_slug AND doc.id=requested_order AND doc.access_hash=requested_hash AND org.status='ACTIVE';
$$;

CREATE OR REPLACE FUNCTION online_payment_dispatch_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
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

REVOKE ALL ON FUNCTION storefront_resolve(text), storefront_tracking_resolve(text, uuid, text), online_payment_dispatch_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION storefront_resolve(text), storefront_tracking_resolve(text, uuid, text) TO smartpos_runtime;

DROP FUNCTION storefront_slug_organization(text);
DROP TABLE storefront_slug_aliases;

COMMIT;

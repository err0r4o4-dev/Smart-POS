BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Keep pre-migration storefront slugs resolvable as read-only aliases after
-- rotating every existing storefront to an opaque random slug.
CREATE TABLE storefront_slug_aliases (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z][a-z0-9-]{2,49}$'),
  organization_id uuid NOT NULL REFERENCES storefronts(organization_id),
  is_migration_origin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX storefront_slug_aliases_org ON storefront_slug_aliases(organization_id);
CREATE UNIQUE INDEX storefront_slug_aliases_origin_org
  ON storefront_slug_aliases(organization_id)
  WHERE is_migration_origin;

ALTER TABLE storefront_slug_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE storefront_slug_aliases FORCE ROW LEVEL SECURITY;
CREATE POLICY storefront_scope ON storefront_slug_aliases
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);
GRANT SELECT ON storefront_slug_aliases TO smartpos_runtime;

-- Rotate every existing storefront to a 64-bit CSPRNG hex slug (s-<16 hex>)
-- derived from pure random nibbles of gen_random_uuid(), and preserve the
-- previous slug as a migration-origin alias for old links, QR codes and open
-- payment attempts.
SET LOCAL row_security = off;
-- The rotation UPDATE fires storefront_source_guard, which re-validates the
-- separate online warehouse source. Refuse up front with an actionable
-- message instead of failing midway on a drifted row.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.storefronts shop
    WHERE shop.online_terminal_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.pos_terminals front
      JOIN public.pos_terminals back ON back.organization_id = front.organization_id
      JOIN public.stock_locations location ON location.organization_id = back.organization_id AND location.id = back.stock_location_id
      WHERE front.organization_id = shop.organization_id AND front.id = shop.terminal_id AND back.id = shop.online_terminal_id
        AND front.branch_id = back.branch_id AND front.stock_location_id <> back.stock_location_id
        AND location.branch_id = back.branch_id AND location.type = 'WAREHOUSE')
  ) THEN
    RAISE EXCEPTION 'repair storefronts whose separate online stock source is no longer a same-branch warehouse before rotating slugs' USING ERRCODE = '23514';
  END IF;
END $$;
DO $$
DECLARE
  shop record;
  previous_context text := current_setting('app.organization_id', true);
  raw_uuid text;
  candidate text;
  attempt integer;
BEGIN
  FOR shop IN
    SELECT organization_id, slug
    FROM public.storefronts
    ORDER BY organization_id
    FOR UPDATE
  LOOP
    candidate := NULL;
    FOR attempt IN 1..100 LOOP
      raw_uuid := replace(gen_random_uuid()::text, '-', '');
      candidate := 's-' || substr(raw_uuid, 1, 12) || substr(raw_uuid, 18, 4);
      IF NOT EXISTS (SELECT 1 FROM public.storefronts WHERE slug = candidate)
         AND NOT EXISTS (SELECT 1 FROM public.storefront_slug_aliases WHERE slug = candidate) THEN
        EXIT;
      END IF;
      candidate := NULL;
    END LOOP;
    IF candidate IS NULL THEN
      RAISE EXCEPTION 'could not allocate a unique random storefront slug' USING ERRCODE = '23505';
    END IF;

    PERFORM set_config('app.organization_id', shop.organization_id::text, true);
    UPDATE public.storefronts
      SET slug = candidate
      WHERE organization_id = shop.organization_id;
    INSERT INTO public.storefront_slug_aliases(slug, organization_id, is_migration_origin)
      VALUES (shop.slug, shop.organization_id, true);
  END LOOP;
  PERFORM set_config('app.organization_id', COALESCE(previous_context, ''), true);
END $$;

-- Slugs are immutable once assigned and globally disjoint from aliases.
CREATE FUNCTION storefront_slug_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.slug IS DISTINCT FROM OLD.slug THEN
    RAISE EXCEPTION 'storefront slug is immutable' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.storefront_slug_aliases WHERE slug = NEW.slug) THEN
    RAISE EXCEPTION 'storefront slug conflicts with an existing alias' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER storefront_slug_immutable
  BEFORE INSERT OR UPDATE OF slug ON storefronts
  FOR EACH ROW EXECUTE FUNCTION storefront_slug_guard();

CREATE FUNCTION storefront_slug_alias_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'storefront slug aliases are immutable' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.storefronts WHERE slug = NEW.slug) THEN
    RAISE EXCEPTION 'storefront slug alias conflicts with an active slug' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER storefront_slug_alias_disjoint
  BEFORE INSERT OR UPDATE ON storefront_slug_aliases
  FOR EACH ROW EXECUTE FUNCTION storefront_slug_alias_guard();

CREATE FUNCTION storefront_slug_taken(requested_slug text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
  SELECT EXISTS (SELECT 1 FROM public.storefronts WHERE slug = requested_slug)
      OR EXISTS (SELECT 1 FROM public.storefront_slug_aliases WHERE slug = requested_slug);
$$;

-- Public storefront and order tracking resolvers accept either the current
-- slug or a recorded alias of the same organization.
-- Each slug (active or alias) is unique and the two sets are disjoint, so a
-- slug maps to at most one organization. Resolve it with two index lookups,
-- then apply the original published/active filters.
CREATE FUNCTION storefront_slug_organization(requested_slug text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
  SELECT COALESCE(
    (SELECT organization_id FROM public.storefronts WHERE slug = requested_slug),
    (SELECT organization_id FROM public.storefront_slug_aliases WHERE slug = requested_slug)
  );
$$;

CREATE OR REPLACE FUNCTION storefront_resolve(requested_slug text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
  SELECT shop.organization_id
  FROM public.storefronts shop
  JOIN public.organizations org ON org.id = shop.organization_id
  WHERE shop.organization_id = public.storefront_slug_organization(requested_slug)
    AND shop.published
    AND org.status = 'ACTIVE';
$$;

CREATE OR REPLACE FUNCTION storefront_tracking_resolve(requested_slug text, requested_order uuid, requested_hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET row_security = off AS $$
  SELECT doc.organization_id
  FROM public.online_orders doc
  JOIN public.organizations org ON org.id = doc.organization_id
  WHERE doc.id = requested_order
    AND doc.access_hash = requested_hash
    AND org.status = 'ACTIVE'
    AND doc.organization_id = public.storefront_slug_organization(requested_slug);
$$;

-- Dispatch guard: latest effective body from 000060, also accepting an
-- immutable pre-rotation slug recorded in storefront_slug_aliases for the
-- same organization so in-flight REQUESTED payment attempts still dispatch.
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
  AND doc.status IN ('PENDING','PREPARING','READY') AND doc.cart_id IS NULL AND shop.published AND shop.accepting_orders
  AND (shop.slug=attempt.slug OR EXISTS(SELECT 1 FROM public.storefront_slug_aliases alias WHERE alias.organization_id=shop.organization_id AND alias.slug=attempt.slug))) THEN
  RAISE EXCEPTION 'payment dispatch requires an eligible frozen attempt' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION storefront_slug_guard(), storefront_slug_alias_guard(), storefront_slug_taken(text), storefront_slug_organization(text), storefront_resolve(text), storefront_tracking_resolve(text, uuid, text), online_payment_dispatch_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION storefront_slug_taken(text), storefront_resolve(text), storefront_tracking_resolve(text, uuid, text) TO smartpos_runtime;

COMMIT;

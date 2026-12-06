-- Reverts 000066. Refuses while any cash order or cash settlement exists, so
-- no sale or order loses its payment method evidence.
BEGIN;

-- Lock before checking history so no cash order can appear before the DDL.
SET LOCAL row_security = off;
LOCK TABLE online_orders, pos_checkouts IN ACCESS EXCLUSIVE MODE;

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM online_orders WHERE payment_method='CASH') OR EXISTS(SELECT 1 FROM pos_checkouts WHERE cash_order_id IS NOT NULL) THEN
  RAISE EXCEPTION 'cash orders exist; reconcile them before reverting 000066' USING ERRCODE='23514';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION sale_modifier_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE configured jsonb;
BEGIN
 SELECT item.modifier_lines INTO configured FROM public.sales sale
 JOIN public.pos_checkouts checkout ON checkout.organization_id=sale.organization_id AND checkout.id=sale.checkout_id
 JOIN public.online_order_items item ON item.organization_id=checkout.organization_id AND item.order_id=checkout.prepaid_order_id
 WHERE sale.organization_id=NEW.organization_id AND sale.id=NEW.sale_id AND item.variant_id=NEW.variant_id;
 IF COALESCE(configured,'[]'::jsonb)='[]'::jsonb THEN
  IF NEW.configuration_key<>'' OR NEW.selected_options<>'[]'::jsonb THEN
   RAISE EXCEPTION 'sale has no menu configuration source' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.discount_total<>0 OR NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(configured) line
  WHERE NEW.configuration_key=COALESCE(line->>'line_key',NEW.variant_id::text)
   AND NEW.quantity=(line->>'quantity')::numeric
   AND NEW.unit_price=(line->>'unit_price')::numeric
   AND NEW.line_total=(line->>'line_total')::numeric
   AND NEW.selected_options=COALESCE(line->'selected_options','[]'::jsonb)
 ) THEN
  RAISE EXCEPTION 'prepaid menu configuration mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

DROP TRIGGER online_cash_tender ON sale_payments;
DROP FUNCTION post_online_cash_tender();
DROP TRIGGER online_cash_order_consistent ON online_orders;
DROP TRIGGER online_cash_checkout ON pos_checkouts;
DROP TRIGGER online_cash_attempt ON online_payment_attempts;
DROP TRIGGER online_order_payment_method ON online_orders;
DROP FUNCTION online_cash_order_consistency();
DROP FUNCTION online_cash_checkout_guard();
DROP FUNCTION online_cash_attempt_guard();
DROP FUNCTION online_order_payment_method_guard();

ALTER TABLE pos_checkouts DROP CONSTRAINT pos_checkouts_cash_order_method;
ALTER TABLE pos_checkouts DROP COLUMN cash_order_id;
ALTER TABLE online_orders DROP CONSTRAINT online_orders_cash_pickup_only;
ALTER TABLE online_orders DROP COLUMN payment_method;

COMMIT;

BEGIN;

ALTER TABLE online_order_items
 ADD COLUMN modifier_total numeric(18,2) NOT NULL DEFAULT 0 CHECK(modifier_total>=0),
 ADD COLUMN modifier_lines jsonb NOT NULL DEFAULT '[]'::jsonb,
 DROP CONSTRAINT online_order_items_check;
ALTER TABLE online_order_items ADD CONSTRAINT online_order_items_extended_price_check
 CHECK(line_total=round(quantity*unit_price,2)+modifier_total);

ALTER TABLE sale_items
 ADD COLUMN configuration_key text NOT NULL DEFAULT '',
 ADD COLUMN selected_options jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(selected_options)='array'),
 DROP CONSTRAINT sale_items_organization_id_sale_id_variant_id_key,
 ADD CONSTRAINT sale_item_configuration_key UNIQUE(organization_id,sale_id,variant_id,configuration_key);

CREATE FUNCTION online_modifier_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE line jsonb; option_total numeric; item_count numeric:=0; total numeric:=0; has_option boolean:=false;
 line_key text; keys text[]:=ARRAY[]::text[];
BEGIN
 IF jsonb_typeof(NEW.modifier_lines)<>'array' OR jsonb_array_length(NEW.modifier_lines)>100 THEN
  RAISE EXCEPTION 'invalid menu option snapshot' USING ERRCODE='23514';
 END IF;
 IF NEW.modifier_lines='[]'::jsonb THEN
  IF NEW.modifier_total<>0 THEN RAISE EXCEPTION 'missing menu option snapshot' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.online_orders doc WHERE doc.organization_id=NEW.organization_id AND doc.id=NEW.order_id AND doc.stock_policy='MENU_ONLY') THEN
  RAISE EXCEPTION 'menu option order stock policy mismatch' USING ERRCODE='23514';
 END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(NEW.modifier_lines) LOOP
  line_key:=COALESCE(line->>'line_key',NEW.variant_id::text);
  IF line_key='' OR line_key=ANY(keys) THEN
   RAISE EXCEPTION 'duplicate or empty menu configuration key' USING ERRCODE='23514';
  END IF;
  keys:=array_append(keys,line_key);
  SELECT COALESCE(sum((choice->>'extra_price')::numeric),0) INTO option_total
   FROM jsonb_array_elements(COALESCE(line->'selected_options','[]'::jsonb)) choice;
  IF line->>'variant_id' IS DISTINCT FROM NEW.variant_id::text
   OR (line->>'quantity')::numeric IS NULL OR (line->>'quantity')::numeric<=0 OR mod((line->>'quantity')::numeric,1)<>0
   OR option_total<0 OR (line->>'unit_price')::numeric IS DISTINCT FROM NEW.unit_price+option_total
   OR (line->>'line_total')::numeric IS DISTINCT FROM (line->>'quantity')::numeric*(NEW.unit_price+option_total)
  THEN RAISE EXCEPTION 'menu option line mismatch' USING ERRCODE='23514'; END IF;
  item_count:=item_count+(line->>'quantity')::numeric;
  total:=total+(line->>'line_total')::numeric;
  has_option:=has_option OR jsonb_array_length(COALESCE(line->'selected_options','[]'::jsonb))>0;
 END LOOP;
 IF NOT has_option OR item_count<>NEW.quantity OR total<>NEW.line_total THEN
  RAISE EXCEPTION 'menu option aggregate mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER online_modifier_snapshot BEFORE INSERT ON online_order_items FOR EACH ROW EXECUTE FUNCTION online_modifier_snapshot_guard();

CREATE FUNCTION sale_modifier_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
CREATE TRIGGER sale_modifier_snapshot BEFORE INSERT ON sale_items FOR EACH ROW EXECUTE FUNCTION sale_modifier_snapshot_guard();
REVOKE ALL ON FUNCTION online_modifier_snapshot_guard(),sale_modifier_snapshot_guard() FROM PUBLIC;

CREATE OR REPLACE FUNCTION online_order_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE doc online_orders; count_items integer; item_total numeric;
BEGIN
 SELECT * INTO doc FROM online_orders WHERE organization_id=NEW.organization_id AND id=NEW.id;
 SELECT count(*),sum(line_total) INTO count_items,item_total FROM online_order_items WHERE organization_id=doc.organization_id AND order_id=doc.id;
 IF count_items NOT BETWEEN 1 AND 100 OR item_total+doc.shipping_fee IS DISTINCT FROM doc.estimated_total THEN
  RAISE EXCEPTION 'online order snapshots inconsistent' USING ERRCODE='23514';
 END IF;
 IF doc.status='COMPLETED' THEN
  IF doc.fulfillment<>'PICKUP' OR doc.cart_id IS NULL OR NOT EXISTS(SELECT 1 FROM sales WHERE organization_id=doc.organization_id AND id=doc.sale_id AND cart_id=doc.cart_id AND branch_id=doc.branch_id AND terminal_id=doc.terminal_id) OR EXISTS(
   WITH sold AS (
    SELECT variant_id,sum(quantity) AS quantity FROM sale_items
    WHERE organization_id=doc.organization_id AND sale_id=doc.sale_id GROUP BY variant_id
   ), ordered AS (
    SELECT variant_id,quantity FROM online_order_items WHERE organization_id=doc.organization_id AND order_id=doc.id
   )
   SELECT 1 FROM ordered FULL JOIN sold USING(variant_id) WHERE ordered.quantity IS DISTINCT FROM sold.quantity
  ) THEN RAISE EXCEPTION 'online order sale inconsistent' USING ERRCODE='23514'; END IF;
 ELSIF doc.cart_id IS NOT NULL AND EXISTS(SELECT 1 FROM sales WHERE organization_id=doc.organization_id AND cart_id=doc.cart_id) THEN
  RAISE EXCEPTION 'linked sale must complete online order' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

COMMIT;

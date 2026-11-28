BEGIN;

LOCK TABLE online_order_items,sale_items IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM online_order_items WHERE modifier_lines<>'[]'::jsonb)
 OR EXISTS(SELECT 1 FROM sale_items WHERE configuration_key<>'' OR selected_options<>'[]'::jsonb) THEN
  RAISE EXCEPTION 'Menu option order history exists; use forward recovery' USING ERRCODE='23514';
 END IF;
END $$;

DROP TRIGGER sale_modifier_snapshot ON sale_items;
DROP TRIGGER online_modifier_snapshot ON online_order_items;
DROP FUNCTION online_modifier_snapshot_guard(),sale_modifier_snapshot_guard();
ALTER TABLE sale_items DROP CONSTRAINT sale_item_configuration_key,
 DROP COLUMN configuration_key, DROP COLUMN selected_options,
 ADD CONSTRAINT sale_items_organization_id_sale_id_variant_id_key UNIQUE(organization_id,sale_id,variant_id);
ALTER TABLE online_order_items DROP CONSTRAINT online_order_items_extended_price_check,
 DROP COLUMN modifier_total, DROP COLUMN modifier_lines,
 ADD CONSTRAINT online_order_items_check CHECK(line_total=round(quantity*unit_price,2));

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
   (SELECT variant_id,quantity FROM online_order_items WHERE organization_id=doc.organization_id AND order_id=doc.id EXCEPT SELECT variant_id,quantity FROM sale_items WHERE organization_id=doc.organization_id AND sale_id=doc.sale_id)
   UNION ALL
   (SELECT variant_id,quantity FROM sale_items WHERE organization_id=doc.organization_id AND sale_id=doc.sale_id EXCEPT SELECT variant_id,quantity FROM online_order_items WHERE organization_id=doc.organization_id AND order_id=doc.id)
  ) THEN RAISE EXCEPTION 'online order sale inconsistent' USING ERRCODE='23514'; END IF;
 ELSIF doc.cart_id IS NOT NULL AND EXISTS(SELECT 1 FROM sales WHERE organization_id=doc.organization_id AND cart_id=doc.cart_id) THEN
  RAISE EXCEPTION 'linked sale must complete online order' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

COMMIT;

BEGIN;

LOCK TABLE online_orders, sales, pos_checkouts IN ACCESS EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION online_delivery_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND ROW(NEW.fulfillment,NEW.shipping_fee,NEW.delivery_address) IS DISTINCT FROM ROW(OLD.fulfillment,OLD.shipping_fee,OLD.delivery_address) THEN
  RAISE EXCEPTION 'delivery snapshots are immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.fulfillment='DELIVERY' AND NEW.cart_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.online_payment_attempts WHERE organization_id=NEW.organization_id AND order_id=NEW.id) THEN
  RAISE EXCEPTION 'delivery requires prepaid settlement' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION online_order_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE doc online_orders; count_items integer; item_total numeric;
BEGIN
 SELECT * INTO doc FROM online_orders WHERE organization_id=NEW.organization_id AND id=NEW.id;
 SELECT count(*),sum(line_total) INTO count_items,item_total FROM online_order_items WHERE organization_id=doc.organization_id AND order_id=doc.id;
 IF count_items NOT BETWEEN 1 AND 100 OR item_total+doc.shipping_fee IS DISTINCT FROM doc.estimated_total THEN
  RAISE EXCEPTION 'online order snapshots inconsistent' USING ERRCODE='23514';
 END IF;
 IF doc.status='COMPLETED' THEN
  IF doc.cart_id IS NULL OR NOT EXISTS(SELECT 1 FROM sales WHERE organization_id=doc.organization_id AND id=doc.sale_id AND cart_id=doc.cart_id AND branch_id=doc.branch_id AND terminal_id=doc.terminal_id) OR EXISTS(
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

CREATE OR REPLACE FUNCTION pos_sale_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.stock_policy IS DISTINCT FROM COALESCE((SELECT doc.stock_policy FROM online_orders doc WHERE doc.organization_id=NEW.organization_id AND doc.cart_id=NEW.cart_id), (SELECT cart.stock_policy FROM pos_carts cart WHERE cart.organization_id=NEW.organization_id AND cart.id=NEW.cart_id))
 OR NOT EXISTS(SELECT 1 FROM pos_checkouts WHERE organization_id=NEW.organization_id AND id=NEW.checkout_id AND status='COMPLETED' AND total=NEW.grand_total AND cashier_id=NEW.cashier_id AND cart_id=NEW.cart_id AND shift_id=NEW.shift_id)
 OR NOT EXISTS(SELECT 1 FROM pos_carts WHERE organization_id=NEW.organization_id AND id=NEW.cart_id AND status='COMPLETED' AND cashier_id=NEW.cashier_id)
 OR NOT EXISTS(SELECT 1 FROM register_shifts WHERE organization_id=NEW.organization_id AND id=NEW.shift_id AND cashier_id=NEW.cashier_id)
 OR NOT EXISTS(SELECT 1 FROM inventory_operations WHERE organization_id=NEW.organization_id AND id=NEW.inventory_operation_id AND result IS NOT NULL)
 OR NOT EXISTS(SELECT 1 FROM sale_payments payment JOIN pos_checkouts checkout ON checkout.organization_id=payment.organization_id AND checkout.id=payment.checkout_id WHERE payment.organization_id=NEW.organization_id AND payment.sale_id=NEW.id AND payment.checkout_id=NEW.checkout_id AND payment.amount+payment.credit_amount=NEW.grand_total AND payment.credit_amount=checkout.credit_amount AND ROW(payment.method,payment.received,payment.change,payment.reference,payment.confirmed_by,payment.confirmed_at)=ROW(checkout.method,checkout.received,checkout.change,checkout.reference,checkout.confirmed_by,checkout.confirmed_at))
 OR EXISTS(SELECT 1 FROM pos_checkouts checkout WHERE checkout.organization_id=NEW.organization_id AND checkout.id=NEW.checkout_id AND checkout.adjustment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sale_adjustments WHERE organization_id=NEW.organization_id AND id=checkout.adjustment_id AND kind='EXCHANGE' AND status='COMPLETED' AND replacement_sale_id=NEW.id))
 OR NOT EXISTS(SELECT 1 FROM receipts WHERE organization_id=NEW.organization_id AND sale_id=NEW.id)
 OR COALESCE((SELECT sum(line_total) FROM sale_items WHERE organization_id=NEW.organization_id AND sale_id=NEW.id),0)+COALESCE((SELECT doc.shipping_fee FROM pos_checkouts checkout JOIN online_orders doc ON doc.organization_id=checkout.organization_id AND doc.id=checkout.prepaid_order_id AND doc.cart_id=checkout.cart_id WHERE checkout.organization_id=NEW.organization_id AND checkout.id=NEW.checkout_id),0)<>NEW.grand_total
 OR NOT EXISTS(SELECT 1 FROM sale_items WHERE organization_id=NEW.organization_id AND sale_id=NEW.id)
 OR (NEW.stock_policy='MENU_ONLY' AND EXISTS(SELECT 1 FROM stock_movements movement WHERE movement.organization_id=NEW.organization_id AND movement.sale_id=NEW.id))
 OR EXISTS(SELECT 1 FROM stock_movements movement WHERE movement.organization_id=NEW.organization_id
  AND movement.sale_id=NEW.id AND movement.operation_id<>NEW.inventory_operation_id)
 THEN RAISE EXCEPTION 'sale settlement mismatch' USING ERRCODE='23514'; END IF;

 IF EXISTS (
  WITH expected_raw AS (
   SELECT requirement.variant_id,doc.stock_location_id,requirement.quantity
   FROM online_orders doc CROSS JOIN LATERAL storefront_order_stock_requirements(doc.organization_id,doc.id) requirement
   WHERE doc.organization_id=NEW.organization_id AND doc.cart_id=NEW.cart_id
   UNION ALL
   SELECT item.variant_id,item.stock_location_id,sum(item.quantity)
   FROM sale_items item
   WHERE item.organization_id=NEW.organization_id AND item.sale_id=NEW.id
   AND NOT EXISTS(SELECT 1 FROM online_orders doc WHERE doc.organization_id=NEW.organization_id AND doc.cart_id=NEW.cart_id)
   AND NOT EXISTS(SELECT 1 FROM restaurant_recipes recipe WHERE recipe.organization_id=item.organization_id AND recipe.branch_id=item.branch_id AND recipe.menu_variant_id=item.variant_id AND recipe.status='ACTIVE')
   GROUP BY item.variant_id,item.stock_location_id
   UNION ALL
   SELECT recipe_item.ingredient_variant_id,item.stock_location_id,round(sum(recipe_item.quantity*item.quantity),3)
   FROM sale_items item JOIN restaurant_recipes recipe ON recipe.organization_id=item.organization_id
    AND recipe.branch_id=item.branch_id AND recipe.menu_variant_id=item.variant_id AND recipe.status='ACTIVE'
   JOIN restaurant_recipe_items recipe_item ON recipe_item.organization_id=recipe.organization_id AND recipe_item.recipe_id=recipe.id
   WHERE item.organization_id=NEW.organization_id AND item.sale_id=NEW.id
   AND NOT EXISTS(SELECT 1 FROM online_orders doc WHERE doc.organization_id=NEW.organization_id AND doc.cart_id=NEW.cart_id)
   GROUP BY recipe_item.ingredient_variant_id,item.stock_location_id
  ), expected AS (
   SELECT variant_id,stock_location_id,sum(quantity) AS quantity FROM expected_raw WHERE NEW.stock_policy='TRACKED' GROUP BY variant_id,stock_location_id
  ), actual AS (
   SELECT movement.variant_id,movement.location_id AS stock_location_id,sum(-movement.quantity_delta) AS quantity
   FROM stock_movements movement WHERE movement.organization_id=NEW.organization_id AND movement.sale_id=NEW.id
   AND movement.movement_type='SALE'
   GROUP BY movement.variant_id,movement.location_id
  )
  SELECT 1 FROM expected FULL OUTER JOIN actual USING(variant_id,stock_location_id)
  WHERE expected.quantity IS DISTINCT FROM actual.quantity
 ) THEN RAISE EXCEPTION 'sale inventory settlement mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION pricing_sale_consistency() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.subtotal<>COALESCE((SELECT sum(gross_total) FROM sale_items WHERE organization_id=NEW.organization_id AND sale_id=NEW.id),0)+COALESCE((SELECT doc.shipping_fee FROM pos_checkouts checkout JOIN online_orders doc ON doc.organization_id=checkout.organization_id AND doc.id=checkout.prepaid_order_id AND doc.cart_id=checkout.cart_id WHERE checkout.organization_id=NEW.organization_id AND checkout.id=NEW.checkout_id),0)
 OR NEW.discount_total<>COALESCE((SELECT sum(discount_total) FROM sale_items WHERE organization_id=NEW.organization_id AND sale_id=NEW.id),0)
 OR NEW.pricing_snapshot<>(SELECT pricing_snapshot FROM pos_checkouts WHERE organization_id=NEW.organization_id AND id=NEW.checkout_id)
 OR COALESCE((SELECT sum(discount) FROM promotion_redemptions WHERE organization_id=NEW.organization_id AND sale_id=NEW.id),0)<>COALESCE((SELECT sum((entry->>'discount')::numeric) FROM jsonb_array_elements(COALESCE(NEW.pricing_snapshot->'promotions','[]'::jsonb)) entry),0)
 OR (SELECT count(*) FROM promotion_redemptions WHERE organization_id=NEW.organization_id AND sale_id=NEW.id)<>jsonb_array_length(COALESCE(NEW.pricing_snapshot->'promotions','[]'::jsonb))
 OR NEW.discount_total<>COALESCE((SELECT sum(discount) FROM promotion_redemptions WHERE organization_id=NEW.organization_id AND sale_id=NEW.id),0)+COALESCE((SELECT amount FROM discount_approvals WHERE organization_id=NEW.organization_id AND id::text=NEW.pricing_snapshot->>'approval_id' AND status='CONSUMED'),0)+COALESCE((NEW.pricing_snapshot->'loyalty'->>'amount')::numeric,0)
 OR (NEW.pricing_snapshot ? 'approval_id' AND NOT EXISTS(SELECT 1 FROM discount_approvals approval JOIN pos_checkouts checkout ON checkout.organization_id=approval.organization_id AND checkout.id=NEW.checkout_id WHERE approval.organization_id=NEW.organization_id AND approval.id::text=NEW.pricing_snapshot->>'approval_id' AND approval.status='CONSUMED' AND approval.cart_id=NEW.cart_id AND approval.branch_id=NEW.branch_id AND approval.requested_by=NEW.cashier_id AND approval.cart_revision=checkout.cart_revision))
 THEN RAISE EXCEPTION 'pricing settlement mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

COMMIT;

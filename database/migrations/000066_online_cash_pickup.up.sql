-- Storefront cash-at-pickup orders (owner decision 2026-12-06).
-- An order records how the customer pays: PROMPTPAY (prepaid online, every
-- existing order) or CASH (collected at handover, pickup and table QR only).
-- A cash order is settled by staff as one CASH sale in their own open shift,
-- frozen to the ordered lines, option prices and total, exactly like the
-- PromptPay prepaid settlement but without any provider evidence.
BEGIN;

ALTER TABLE online_orders ADD COLUMN payment_method text NOT NULL DEFAULT 'PROMPTPAY'
 CHECK(payment_method IN ('PROMPTPAY','CASH'));
ALTER TABLE online_orders ADD CONSTRAINT online_orders_cash_pickup_only
 CHECK(payment_method<>'CASH' OR fulfillment='PICKUP');

-- The method is part of the frozen order snapshot.
CREATE FUNCTION online_order_payment_method_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.payment_method IS DISTINCT FROM OLD.payment_method THEN
  RAISE EXCEPTION 'online order payment method is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.payment_method='CASH' AND OLD.cart_id IS NULL AND NEW.cart_id IS NOT NULL AND OLD.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'expired cash order cannot settle' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER online_order_payment_method BEFORE UPDATE ON online_orders FOR EACH ROW EXECUTE FUNCTION online_order_payment_method_guard();

-- Cash orders never take an online payment attempt.
CREATE FUNCTION online_cash_attempt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.online_orders WHERE organization_id=NEW.organization_id AND id=NEW.order_id AND payment_method='CASH') THEN
  RAISE EXCEPTION 'cash orders do not take online payment' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER online_cash_attempt BEFORE INSERT ON online_payment_attempts FOR EACH ROW EXECUTE FUNCTION online_cash_attempt_guard();

-- A cash settlement checkout names its order. The existing prepaid columns
-- reference payment attempts, so cash uses its own nullable link.
ALTER TABLE pos_checkouts ADD COLUMN cash_order_id uuid;
ALTER TABLE pos_checkouts ADD FOREIGN KEY(organization_id,cash_order_id) REFERENCES online_orders(organization_id,id);
ALTER TABLE pos_checkouts ADD UNIQUE(organization_id,cash_order_id);
ALTER TABLE pos_checkouts ADD CONSTRAINT pos_checkouts_cash_order_method
 CHECK(cash_order_id IS NULL OR (method='CASH' AND prepaid_order_id IS NULL));

-- Evidence guard for cash settlement checkouts, mirroring the prepaid guard:
-- the frozen order total, lines and option prices, no discounts or loyalty,
-- and the order's own branch, terminal and stock location.
CREATE FUNCTION online_cash_checkout_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE doc public.online_orders;
BEGIN
 IF NEW.cash_order_id IS NULL THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 IF TG_OP='INSERT' THEN
  PERFORM 1 FROM public.register_shifts WHERE organization_id=NEW.organization_id AND id=NEW.shift_id
   AND cashier_id=NEW.cashier_id AND terminal_id=NEW.terminal_id AND status='OPEN' FOR UPDATE;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'cash order requires an open cashier shift' USING ERRCODE='23514';
  END IF;
 END IF;
 SELECT * INTO doc FROM public.online_orders WHERE organization_id=NEW.organization_id AND id=NEW.cash_order_id;
 IF doc.id IS NULL OR doc.payment_method<>'CASH' OR doc.fulfillment<>'PICKUP' OR doc.cart_id IS DISTINCT FROM NEW.cart_id OR doc.status NOT IN ('READY','COMPLETED')
 OR ROW(NEW.branch_id,NEW.terminal_id,NEW.total) IS DISTINCT FROM ROW(doc.branch_id,doc.terminal_id,doc.estimated_total)
 OR NEW.status NOT IN ('CONFIRMED','COMPLETED') OR NEW.method<>'CASH' OR NEW.received<NEW.total OR NEW.change<>NEW.received-NEW.total
 OR NEW.credit_amount<>0 OR NEW.adjustment_id IS NOT NULL
 OR NEW.confirmed_by IS DISTINCT FROM NEW.cashier_id OR NEW.confirmed_at IS NULL OR NEW.confirmation_key IS DISTINCT FROM NEW.idempotency_key
 OR NEW.customer_id IS NOT NULL OR NEW.pricing_snapshot->>'discount' IS DISTINCT FROM '0.00'
 OR NEW.pricing_snapshot->>'total' IS DISTINCT FROM doc.estimated_total::text OR NEW.pricing_snapshot->>'subtotal' IS DISTINCT FROM doc.estimated_total::text
 OR NEW.pricing_snapshot ? 'loyalty' OR NEW.pricing_snapshot ? 'approval_id'
 OR jsonb_array_length(NEW.items)<>(SELECT count(*) FROM public.online_order_items WHERE organization_id=NEW.organization_id AND order_id=doc.id)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.items) item WHERE item->>'discount_total' IS DISTINCT FROM '0.00')
 OR NOT EXISTS(SELECT 1 FROM public.pos_carts cart JOIN public.pos_terminals terminal ON terminal.organization_id=cart.organization_id AND terminal.id=cart.terminal_id
  WHERE cart.organization_id=NEW.organization_id AND cart.id=NEW.cart_id AND cart.branch_id=doc.branch_id AND cart.terminal_id=doc.terminal_id AND cart.cashier_id=NEW.cashier_id AND terminal.stock_location_id=doc.stock_location_id)
 OR EXISTS((SELECT variant_id,quantity,unit_price,line_total FROM public.online_order_items WHERE organization_id=NEW.organization_id AND order_id=doc.id)
  EXCEPT SELECT variant_id,quantity,unit_price,line_total FROM jsonb_to_recordset(NEW.items) AS item(variant_id uuid,quantity numeric,unit_price numeric,line_total numeric))
 OR EXISTS((SELECT variant_id,quantity,unit_price,line_total FROM jsonb_to_recordset(NEW.items) AS item(variant_id uuid,quantity numeric,unit_price numeric,line_total numeric))
  EXCEPT SELECT variant_id,quantity,unit_price,line_total FROM public.online_order_items WHERE organization_id=NEW.organization_id AND order_id=doc.id)
 THEN RAISE EXCEPTION 'cash order checkout evidence mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER online_cash_checkout BEFORE INSERT OR UPDATE ON pos_checkouts FOR EACH ROW EXECUTE FUNCTION online_cash_checkout_guard();

-- Post the cash-order tender to its open shift in the same transaction as
-- the immutable sale payment. Ordinary POS cash still uses its existing path.
CREATE FUNCTION post_online_cash_tender() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.pos_checkouts WHERE organization_id=NEW.organization_id AND id=NEW.checkout_id AND cash_order_id IS NOT NULL) THEN
  UPDATE public.register_shifts shift SET cash_sales=shift.cash_sales+NEW.amount,expected_cash=shift.expected_cash+NEW.amount
   FROM public.pos_checkouts checkout
   WHERE checkout.organization_id=NEW.organization_id AND checkout.id=NEW.checkout_id
   AND shift.organization_id=checkout.organization_id AND shift.id=checkout.shift_id AND shift.status='OPEN';
  IF NOT FOUND THEN RAISE EXCEPTION 'cash order tender requires an open shift' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER online_cash_tender AFTER INSERT ON sale_payments FOR EACH ROW EXECUTE FUNCTION post_online_cash_tender();
REVOKE ALL ON FUNCTION post_online_cash_tender() FROM PUBLIC;

-- A cash order linked to a cart must complete only through its own cash
-- settlement checkout and sale, atomically.
CREATE FUNCTION online_cash_order_consistency() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE doc public.online_orders;
BEGIN
 SELECT * INTO doc FROM public.online_orders WHERE organization_id=NEW.organization_id AND id=NEW.id;
 IF doc.payment_method='CASH' AND doc.cart_id IS NOT NULL
 AND (doc.status<>'COMPLETED' OR doc.sale_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM public.pos_checkouts checkout JOIN public.sales sale ON sale.organization_id=checkout.organization_id AND sale.checkout_id=checkout.id
  WHERE checkout.organization_id=doc.organization_id AND checkout.cash_order_id=doc.id AND checkout.cart_id=doc.cart_id
  AND checkout.method='CASH' AND checkout.status='COMPLETED' AND sale.id=doc.sale_id AND sale.cart_id=doc.cart_id
  AND sale.grand_total=doc.estimated_total)) THEN
  RAISE EXCEPTION 'cash order cart requires atomic cash settlement' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER online_cash_order_consistent AFTER INSERT OR UPDATE ON online_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION online_cash_order_consistency();

-- Sale lines for a cash order keep the ordered option snapshot, like prepaid.
CREATE OR REPLACE FUNCTION sale_modifier_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE configured jsonb; cash_order uuid; ordered public.online_order_items;
BEGIN
 SELECT checkout.cash_order_id INTO cash_order FROM public.sales sale
 JOIN public.pos_checkouts checkout ON checkout.organization_id=sale.organization_id AND checkout.id=sale.checkout_id
 WHERE sale.organization_id=NEW.organization_id AND sale.id=NEW.sale_id;
 IF cash_order IS NOT NULL THEN
  SELECT * INTO ordered FROM public.online_order_items
  WHERE organization_id=NEW.organization_id AND order_id=cash_order AND variant_id=NEW.variant_id;
  IF NOT FOUND OR (ordered.modifier_lines='[]'::jsonb AND (
   ROW(NEW.quantity,NEW.unit_price,NEW.line_total) IS DISTINCT FROM ROW(ordered.quantity,ordered.unit_price,ordered.line_total)
   OR NEW.discount_total<>0)) THEN
   RAISE EXCEPTION 'cash sale line does not match ordered price' USING ERRCODE='23514';
  END IF;
 END IF;
 SELECT item.modifier_lines INTO configured FROM public.sales sale
 JOIN public.pos_checkouts checkout ON checkout.organization_id=sale.organization_id AND checkout.id=sale.checkout_id
 JOIN public.online_order_items item ON item.organization_id=checkout.organization_id AND item.order_id=COALESCE(checkout.prepaid_order_id,checkout.cash_order_id)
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

REVOKE ALL ON FUNCTION online_order_payment_method_guard(),online_cash_attempt_guard(),online_cash_checkout_guard(),online_cash_order_consistency() FROM PUBLIC;

COMMIT;

package pos

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/organization"
)

func (service *Service) SettlePrepaidOnlineOrder(ctx context.Context, user, org, id string, input OnlineOrderInput) (result Checkout, err error) {
	authorization, err := service.Organization.AuthorizeMFA(ctx, user, org, "online_orders.manage")
	if err != nil {
		return Checkout{}, dbError(err)
	}
	tx, actor := authorization.Tx, authorization.Actor
	defer tx.Rollback(ctx)
	defer func() {
		if err != nil {
			result = Checkout{}
		}
	}()
	if !allowed(actor.Permissions, "pos.cart.manage") || !allowed(actor.Permissions, "pos.checkout") {
		return Checkout{}, organization.ErrDenied
	}
	if !uuidPattern.MatchString(id) || input.Revision <= 0 {
		return Checkout{}, ErrInput
	}
	var status, branch, terminalID, location, total, shippingFee, policy string
	var revision int64
	var cartID *string
	err = tx.QueryRow(ctx, `SELECT status,branch_id::text,terminal_id::text,stock_location_id::text,estimated_total::text,shipping_fee::text,revision,cart_id::text,stock_policy FROM online_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE`, org, id).Scan(&status, &branch, &terminalID, &location, &total, &shippingFee, &revision, &cartID, &policy)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if err = writeCheck(ctx, authorization, scope(ctx, tx, actor, org, branch, true)); err != nil {
		return Checkout{}, err
	}
	var previous string
	var requestedRevision int64
	err = tx.QueryRow(ctx, "SELECT id::text,prepaid_order_revision FROM pos_checkouts WHERE organization_id=$1 AND prepaid_order_id=$2", org, id).Scan(&previous, &requestedRevision)
	if err == nil {
		if err = writeCheck(ctx, authorization, nil); err != nil {
			return Checkout{}, err
		}
		if input.Revision != requestedRevision || status != "COMPLETED" {
			return Checkout{}, ErrConflict
		}
		result, err = checkout(ctx, tx, actor, user, org, previous)
		return privateReadResult(ctx, authorization, result, err)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Checkout{}, writeCheck(ctx, authorization, err)
	}
	if err = writeCheck(ctx, authorization, nil); err != nil {
		return Checkout{}, err
	}
	if status != "READY" || revision != input.Revision || cartID != nil {
		return Checkout{}, ErrConflict
	}
	var reviewRequired bool
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM online_payment_reconciliations WHERE organization_id=$1 AND order_id=$2 AND action='FULFILLMENT_REVIEW') OR EXISTS(SELECT 1 FROM online_refund_intents WHERE organization_id=$1 AND order_id=$2 AND state IN ('REQUESTED','PENDING','REQUIRES_ACTION','SUCCEEDED'))", org, id).Scan(&reviewRequired)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if reviewRequired {
		return Checkout{}, ErrConflict
	}
	var reference string
	var paid bool
	err = tx.QueryRow(ctx, `SELECT COALESCE(payment_intent,''),state='PAID' AND NOT stock_hold_released AND amount_minor=($3::numeric*100)::bigint AND currency='thb' AND session_id IS NOT NULL FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2 FOR UPDATE`, org, id, total).Scan(&reference, &paid)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrConflict
	}
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if !paid {
		return Checkout{}, ErrConflict
	}
	value, err := terminal(ctx, tx, actor, org, terminalID, true)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if value.BranchID != branch || value.StockLocationID != location {
		return Checkout{}, ErrConflict
	}
	shift, err := ownShift(ctx, tx, org, terminalID, user)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	var cart string
	err = tx.QueryRow(ctx, "INSERT INTO pos_carts(organization_id,branch_id,terminal_id,cashier_id,create_key,stock_policy) VALUES($1,$2,$3,$4,gen_random_uuid(),$5) RETURNING id::text", org, branch, terminalID, user, policy).Scan(&cart)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO pos_cart_items(organization_id,cart_id,variant_id,quantity,unit_price) SELECT organization_id,$3,variant_id,quantity,unit_price FROM online_order_items WHERE organization_id=$1 AND order_id=$2`, org, id, cart)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	_, err = tx.Exec(ctx, "UPDATE online_orders SET cart_id=$3,revision=revision+1,updated_at=now() WHERE organization_id=$1 AND id=$2", org, id, cart)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	current, err := readCart(ctx, tx, actor, user, org, cart)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if err = writeCheck(ctx, authorization, addPrepaidModifierTotals(ctx, tx, org, &current)); err != nil {
		return Checkout{}, err
	}
	for _, item := range current.Items {
		if !item.Saleable {
			return Checkout{}, ErrConflict
		}
		if item.PriceChanged {
			return Checkout{}, ErrPrice
		}
		quantity, problem := scaled(item.Quantity, 3)
		if problem != nil {
			return Checkout{}, problem
		}
		if item.Available == nil {
			continue
		}
		available, problem := scaled(*item.Available, 3)
		if problem != nil {
			return Checkout{}, problem
		}
		if available < quantity {
			return Checkout{}, ErrStock
		}
	}
	cartTotalScaled, problem := scaled(current.Total, 2)
	if problem != nil {
		return Checkout{}, ErrPrice
	}
	shippingScaled, problem := scaled(shippingFee, 2)
	if problem != nil {
		return Checkout{}, ErrPrice
	}
	expectedTotalScaled, problem := scaled(total, 2)
	if problem != nil {
		return Checkout{}, ErrPrice
	}
	if current.ReviewRequired || (cartTotalScaled+shippingScaled != expectedTotalScaled) || current.Pricing.Discount != "0.00" {
		return Checkout{}, ErrPrice
	}
	// The order total includes the frozen delivery fee; merchandise lines keep their original prices.
	current.Pricing.Subtotal, current.Pricing.Total = total, total
	items, err := json.Marshal(current.Items)
	if err != nil {
		return Checkout{}, err
	}
	quote, err := json.Marshal(current.Pricing)
	if err != nil {
		return Checkout{}, err
	}
	var checkoutID string
	err = tx.QueryRow(ctx, `INSERT INTO pos_checkouts(organization_id,branch_id,terminal_id,shift_id,cart_id,cashier_id,cart_revision,idempotency_key,fingerprint,status,method,currency,total,received,change,items,pricing_snapshot,confirmation_key,confirmed_by,confirmed_at,reference,prepaid_order_id,prepaid_order_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'CONFIRMED','ONLINE_STRIPE','THB',$10,$10,0,$11,$12,$8,$6,now(),$13,$8,$14) RETURNING id::text`, org, branch, terminalID, shift, cart, user, current.Revision, id, fingerprint(input), total, items, quote, reference, input.Revision).Scan(&checkoutID)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	item, err := checkout(ctx, tx, actor, user, org, checkoutID)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	sale, err := settle(ctx, tx, actor, user, org, item)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	result, err = checkout(ctx, tx, actor, user, org, checkoutID)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	return result, finishAuthorized(ctx, authorization, org, user, "pos.prepaid_sale.completed", sale)
}

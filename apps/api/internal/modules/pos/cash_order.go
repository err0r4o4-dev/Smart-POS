package pos

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/organization"
)

// CashOrderInput settles a storefront cash-at-pickup order. Received is the
// cash the staff member took from the customer; it must cover the order total.
type CashOrderInput struct {
	Revision int64  `json:"revision"`
	Received string `json:"received"`
}

type cashOrderSettler interface {
	SettleCashOnlineOrder(context.Context, string, string, string, CashOrderInput) (Checkout, error)
}

func settleCashEndpoint(service cashOrderSettler) http.HandlerFunc {
	return writeEndpoint(200, func(ctx context.Context, user, org string, request *http.Request, input CashOrderInput) (any, error) {
		if input.Revision <= 0 {
			return nil, ErrInput
		}
		if _, err := scaled(input.Received, 2); err != nil {
			return nil, ErrInput
		}
		return service.SettleCashOnlineOrder(ctx, user, org, chi.URLParam(request, "orderId"), input)
	})
}

// SettleCashOnlineOrder records a READY cash pickup order as one CASH sale in
// the staff member's own open shift. The sale is frozen to the ordered lines,
// option prices and total (never repriced from the current menu); the order
// completes in the same transaction.
func (service *Service) SettleCashOnlineOrder(ctx context.Context, user, org, id string, input CashOrderInput) (result Checkout, err error) {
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
	if !allowed(actor.Permissions, "pos.cart.manage") || !allowed(actor.Permissions, "pos.checkout") || !allowed(actor.Permissions, "pos.payment.cash") {
		return Checkout{}, organization.ErrDenied
	}
	received, err := scaled(input.Received, 2)
	if !uuidPattern.MatchString(id) || input.Revision <= 0 || err != nil {
		return Checkout{}, ErrInput
	}
	var status, branch, terminalID, location, total, method, fulfillment, policy string
	var revision int64
	var cartID *string
	err = tx.QueryRow(ctx, `SELECT status,branch_id::text,terminal_id::text,stock_location_id::text,estimated_total::text,payment_method,fulfillment,revision,cart_id::text,stock_policy FROM online_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE`, org, id).Scan(&status, &branch, &terminalID, &location, &total, &method, &fulfillment, &revision, &cartID, &policy)
	input.Received = money(received)
	requestHash := fingerprint(input)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if err = writeCheck(ctx, authorization, scope(ctx, tx, actor, org, branch, true)); err != nil {
		return Checkout{}, err
	}
	// A retried request returns the completed settlement instead of a second sale.
	var previous, previousHash string
	err = tx.QueryRow(ctx, "SELECT id::text,fingerprint FROM pos_checkouts WHERE organization_id=$1 AND cash_order_id=$2", org, id).Scan(&previous, &previousHash)
	if err == nil {
		if err = writeCheck(ctx, authorization, nil); err != nil {
			return Checkout{}, err
		}
		if status != "COMPLETED" || previousHash != requestHash {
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
	if method != "CASH" || fulfillment != "PICKUP" || status != "READY" || revision != input.Revision || cartID != nil {
		return Checkout{}, ErrConflict
	}
	expected, problem := scaled(total, 2)
	if problem != nil {
		return Checkout{}, ErrPrice
	}
	if received < expected {
		return Checkout{}, ErrInput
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
	linked, err := tx.Exec(ctx, "UPDATE online_orders SET cart_id=$3,revision=revision+1,updated_at=now() WHERE organization_id=$1 AND id=$2 AND expires_at>clock_timestamp()", org, id, cart)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if linked.RowsAffected() != 1 {
		return Checkout{}, ErrConflict
	}
	current, err := readCartItems(ctx, tx, actor, user, org, cart, false)
	if err = writeCheck(ctx, authorization, err); err != nil {
		return Checkout{}, err
	}
	if err = writeCheck(ctx, authorization, cashOrderPricing(&current, id)); err != nil {
		return Checkout{}, err
	}
	if err = writeCheck(ctx, authorization, addOrderModifierTotals(ctx, tx, org, &current)); err != nil {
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
	cartTotal, problem := scaled(current.Total, 2)
	if problem != nil || cartTotal != expected || current.Pricing.Discount != "0.00" {
		return Checkout{}, ErrPrice
	}
	items, err := json.Marshal(current.Items)
	if err != nil {
		return Checkout{}, err
	}
	quote, err := json.Marshal(current.Pricing)
	if err != nil {
		return Checkout{}, err
	}
	var checkoutID string
	err = tx.QueryRow(ctx, `INSERT INTO pos_checkouts(organization_id,branch_id,terminal_id,shift_id,cart_id,cashier_id,cart_revision,idempotency_key,fingerprint,status,method,currency,total,received,change,items,pricing_snapshot,confirmation_key,confirmed_by,confirmed_at,cash_order_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'CONFIRMED','CASH','THB',$10,$11,$12,$13,$14,$8,$6,now(),$15) RETURNING id::text`,
		org, branch, terminalID, shift, cart, user, current.Revision, id, requestHash, total, money(received), money(received-expected), items, quote, id).Scan(&checkoutID)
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
	return result, finishAuthorized(ctx, authorization, org, user, "pos.cash_order_sale.completed", sale)
}

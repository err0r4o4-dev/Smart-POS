package storefront_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/pos"
	"smartpos/api/internal/modules/storefront"
)

// cashOrderAcceptance covers storefront cash-at-pickup orders (owner decision
// 2026-12-06): cash is offered only when the restaurant enabled it, never for
// delivery, never starts an online payment, can be prepared without payment,
// and settles once as a CASH sale frozen to the ordered total in the staff
// member's own shift.
func cashOrderAcceptance(test *testing.T, ctx, unauthorizedCtx context.Context, organizations *organization.Service, owner, org string, shop storefront.Settings, unauthorizedUser string) {
	test.Helper()
	service := &storefront.Service{Organization: organizations}
	point := &pos.Service{Organization: organizations}
	fixture := func(statement string, arguments ...any) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "organization.update")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		if _, problem = tx.Exec(ctx, statement, arguments...); problem != nil {
			test.Fatalf("fixture: %s", pgCode(problem))
		}
		if problem = tx.Commit(ctx); problem != nil {
			test.Fatal(problem)
		}
	}
	variant := seedSourceProduct(test, ctx, organizations, owner, org, shop.BranchID, shop.LocationID, shop.LocationID)
	items := []storefront.ItemInput{{VariantID: variant, Quantity: "2.000"}}
	quote, err := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
	if err != nil {
		test.Fatal(err)
	}
	token := strings.Repeat("e", 64)
	input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic cash buyer", ContactPhone: "0800000000", AccessToken: token, PaymentMethod: "CASH"}
	const key = "ca5a0000-0000-4000-8000-000000000001"

	test.Run("cash is refused until the restaurant enables it", func(test *testing.T) {
		if settings, problem := service.PublicSettings(ctx, shop.Slug); problem != nil || settings.CashAvailable {
			test.Fatalf("cash advertised without a profile: %+v %v", settings.CashAvailable, problem)
		}
		if _, problem := service.CreateOrder(ctx, shop.Slug, key, input); !errors.Is(problem, storefront.ErrInput) {
			test.Fatalf("cash order without cash enabled: %v", problem)
		}
	})
	fixture("INSERT INTO restaurant_profiles(organization_id,created_by,updated_by,cash_enabled) VALUES($1,$2,$2,true) ON CONFLICT(organization_id) DO UPDATE SET cash_enabled=true", org, owner)
	if settings, problem := service.PublicSettings(ctx, shop.Slug); problem != nil || !settings.CashAvailable {
		test.Fatalf("cash not advertised after enabling: %v", problem)
	}

	order, err := service.CreateOrder(ctx, shop.Slug, key, input)
	if err != nil || order.PaymentMethod != "CASH" || order.Status != "PENDING" {
		test.Fatalf("cash order: %+v %v", order, err)
	}
	test.Run("retry with another method is a conflict", func(test *testing.T) {
		changed := input
		changed.Items = append([]storefront.ItemInput{}, items...)
		changed.PaymentMethod = "PROMPTPAY"
		if _, problem := service.CreateOrder(ctx, shop.Slug, key, changed); !errors.Is(problem, storefront.ErrConflict) {
			test.Fatalf("method changed on retry: %v", problem)
		}
	})
	test.Run("cash orders never start an online payment", func(test *testing.T) {
		if _, problem := service.BeginCustomerPayment(ctx, shop.Slug, storefront.TrackingInput{OrderID: order.ID, AccessToken: token}); problem == nil {
			test.Fatal("cash order started an online payment")
		}
		tx, _, problem := organizations.Authorized(ctx, owner, org, "organization.update")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		_, problem = tx.Exec(ctx, `INSERT INTO online_payment_attempts(organization_id,order_id,slug,amount_minor,expires_at) SELECT organization_id,id,$3,(estimated_total*100)::bigint,date_trunc('second',now()+interval '40 minutes') FROM online_orders WHERE organization_id=$1 AND id=$2`, org, order.ID, shop.Slug)
		if !strings.HasPrefix(pgCode(problem), "23514") {
			test.Fatalf("database accepted a payment attempt for a cash order: %v", problem)
		}
	})
	test.Run("the payment method is frozen", func(test *testing.T) {
		tx, _, problem := organizations.Authorized(ctx, owner, org, "organization.update")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		_, problem = tx.Exec(ctx, "UPDATE online_orders SET payment_method='PROMPTPAY',revision=revision+1 WHERE organization_id=$1 AND id=$2", org, order.ID)
		if !strings.HasPrefix(pgCode(problem), "23514") {
			test.Fatalf("payment method changed: %v", problem)
		}
	})
	test.Run("cash delivery is refused", func(test *testing.T) {
		tx, _, problem := organizations.Authorized(ctx, owner, org, "organization.update")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		_, problem = tx.Exec(ctx, "UPDATE online_orders SET fulfillment='DELIVERY' WHERE organization_id=$1 AND id=$2", org, order.ID)
		if problem == nil {
			test.Fatal("cash order became a delivery")
		}
	})
	test.Run("generic POS import cannot reprice a cash order", func(test *testing.T) {
		if _, problem := point.ImportOnlineOrder(ctx, owner, org, order.ID, pos.OnlineOrderInput{Revision: order.Revision}); !errors.Is(problem, pos.ErrConflict) {
			test.Fatalf("pending cash order imported: %v", problem)
		}
	})

	for _, status := range []string{"PREPARING", "READY"} {
		next, problem := service.Transition(ctx, owner, org, order.ID, storefront.TransitionInput{Revision: order.Revision, Status: status})
		if problem != nil || next.Status != status {
			test.Fatalf("cash order could not reach %s without online payment: %v", status, problem)
		}
		order = next
	}
	if _, err = point.ImportOnlineOrder(ctx, owner, org, order.ID, pos.OnlineOrderInput{Revision: order.Revision}); !errors.Is(err, pos.ErrConflict) {
		test.Fatalf("ready cash order imported into a repriced cart: %v", err)
	}
	settle := pos.CashOrderInput{Revision: order.Revision, Received: order.EstimatedTotal}
	test.Run("settlement needs the staff member's own open shift", func(test *testing.T) {
		if _, problem := point.SettleCashOnlineOrder(ctx, owner, org, order.ID, settle); !errors.Is(problem, pos.ErrConflict) {
			test.Fatalf("settled without a shift: %v", problem)
		}
	})
	if _, err = point.OpenShift(ctx, owner, org, "ca5a0000-0000-4000-8000-000000000002", pos.ShiftInput{TerminalID: shop.TerminalID, OpeningCash: "0.00"}); err != nil {
		test.Fatal(err)
	}
	test.Run("tenant, revision and amount checks precede settlement", func(test *testing.T) {
		if _, problem := point.SettleCashOnlineOrder(unauthorizedCtx, unauthorizedUser, org, order.ID, settle); !errors.Is(problem, pos.ErrNotFound) {
			test.Fatalf("unauthorized member: %v", problem)
		}
		stale := settle
		stale.Revision++
		if _, problem := point.SettleCashOnlineOrder(ctx, owner, org, order.ID, stale); !errors.Is(problem, pos.ErrConflict) {
			test.Fatalf("stale revision: %v", problem)
		}
		short := settle
		short.Received = "0.01"
		if _, problem := point.SettleCashOnlineOrder(ctx, owner, org, order.ID, short); !errors.Is(problem, pos.ErrInput) {
			test.Fatalf("short cash accepted: %v", problem)
		}
	})

	// The customer owes the ordered price even if the menu changes before pickup.
	fixture("UPDATE product_variants SET selling_price=selling_price+10 WHERE organization_id=$1 AND id=$2", org, variant)
	settle.Received = "1000.00"
	result, err := point.SettleCashOnlineOrder(ctx, owner, org, order.ID, settle)
	if err != nil || result.Method != "CASH" || result.Status != "COMPLETED" || result.Total != order.EstimatedTotal || result.Received != "1000.00" {
		test.Fatalf("cash settlement: %+v %v", result, err)
	}
	replay, err := point.SettleCashOnlineOrder(ctx, owner, org, order.ID, settle)
	if err != nil || replay.ID != result.ID {
		test.Fatalf("replay must return the same settlement: %+v %v", replay, err)
	}
	for _, changed := range []pos.CashOrderInput{
		{Revision: settle.Revision, Received: "1001.00"},
		{Revision: settle.Revision + 1, Received: settle.Received},
	} {
		if _, problem := point.SettleCashOnlineOrder(ctx, owner, org, order.ID, changed); !errors.Is(problem, pos.ErrConflict) {
			test.Fatalf("changed settlement replay: %v", problem)
		}
	}
	completed, err := service.Order(ctx, owner, org, order.ID)
	if err != nil || completed.Status != "COMPLETED" || completed.SaleID == nil || completed.PaymentStatus != "PAID_AT_STORE" {
		test.Fatalf("order after settlement: %+v %v", completed, err)
	}
	tx, _, err := organizations.Authorized(ctx, owner, org, "pos.checkout")
	if err != nil {
		test.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var sales, payments int
	var total, cashSales string
	if err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM sales WHERE organization_id=$1),(SELECT count(*) FROM sale_payments WHERE organization_id=$1 AND method='CASH'),
	 (SELECT grand_total::text FROM sales WHERE organization_id=$1 AND id=$2),(SELECT cash_sales::text FROM register_shifts WHERE organization_id=$1 AND id=$3)`, org, *completed.SaleID, result.ShiftID).Scan(&sales, &payments, &total, &cashSales); err != nil {
		test.Fatal(err)
	}
	if sales != 1 || payments != 1 || total != order.EstimatedTotal || cashSales != order.EstimatedTotal {
		test.Fatalf("ledger: sales=%d cash payments=%d total=%s shift cash=%s want %s", sales, payments, total, cashSales, order.EstimatedTotal)
	}
}

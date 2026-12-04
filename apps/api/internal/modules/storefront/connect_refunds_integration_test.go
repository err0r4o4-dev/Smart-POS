package storefront_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/storefront"
	"smartpos/api/internal/platform/stripe"
	"smartpos/api/internal/testsupport"
)

// refundConnectGateway adds account-scoped refunds to the Connect double and
// records the connected account of every refund call.
type refundConnectGateway struct {
	fakeConnectGateway
	live           bool
	refundAccounts []string
	createRefund   func(stripe.CustomerRefundCharge) (stripe.CustomerRefund, error)
	getRefund      func(stripe.CustomerRefundCharge, string) (stripe.CustomerRefund, error)
}

func (gateway *refundConnectGateway) Live() bool { return gateway.live }
func (gateway *refundConnectGateway) CustomerRefundFingerprint(charge stripe.CustomerRefundCharge) (string, error) {
	if charge.Account == "" || charge.Live != gateway.live {
		return "", stripe.ErrInput
	}
	sum := sha256.Sum256([]byte(charge.Account + ":" + charge.RefundID + ":" + charge.PaymentIntent))
	return hex.EncodeToString(sum[:]), nil
}
func (gateway *refundConnectGateway) CreateCustomerRefund(_ context.Context, charge stripe.CustomerRefundCharge) (stripe.CustomerRefund, error) {
	gateway.refundAccounts = append(gateway.refundAccounts, charge.Account)
	return gateway.createRefund(charge)
}
func (gateway *refundConnectGateway) RetrieveCustomerRefund(_ context.Context, charge stripe.CustomerRefundCharge, id string) (stripe.CustomerRefund, error) {
	gateway.refundAccounts = append(gateway.refundAccounts, charge.Account)
	return gateway.getRefund(charge, id)
}

// failingLegacyRefunds fails the test if a connected refund ever falls back to
// the platform account.
type failingLegacyRefunds struct {
	*stripe.CustomerClient
	test *testing.T
}

func (gateway failingLegacyRefunds) CustomerRefundFingerprint(stripe.CustomerRefundCharge) (string, error) {
	gateway.test.Error("connected refund fell back to the platform account")
	return "", stripe.ErrUnavailable
}
func (gateway failingLegacyRefunds) CreateCustomerRefund(context.Context, stripe.CustomerRefundCharge) (stripe.CustomerRefund, error) {
	gateway.test.Error("connected refund fell back to the platform account")
	return stripe.CustomerRefund{}, stripe.ErrUnavailable
}
func (gateway failingLegacyRefunds) RetrieveCustomerRefund(context.Context, stripe.CustomerRefundCharge, string) (stripe.CustomerRefund, error) {
	gateway.test.Error("connected refund fell back to the platform account")
	return stripe.CustomerRefund{}, stripe.ErrUnavailable
}

type refundRow struct {
	state, orderStatus string
	provider           string
	released           bool
	cancelEvents       int
	webhookEvidence    int
	audits             int
}

func connectRefundsAcceptance(test *testing.T, ctx context.Context, organizations *organization.Service, owner testsupport.MFASession, org string, shop storefront.Settings) {
	test.Helper()
	user := identity.SessionFromContext(owner.Context).User.ID
	variant := seedSourceProduct(test, ctx, organizations, user, org, shop.BranchID, shop.LocationID, shop.LocationID)
	items := []storefront.ItemInput{{VariantID: variant, Quantity: "1.000"}}
	gateway := &refundConnectGateway{}
	legacyGateway, err := stripe.NewSandbox("sk_test_synthetic", "http://localhost:8088")
	if err != nil {
		test.Fatal(err)
	}
	legacy, err := stripe.NewCustomerClient(legacyGateway, persistenceSigningSecret, true)
	if err != nil {
		test.Fatal(err)
	}
	service := &storefront.Service{Organization: organizations, Connect: gateway, CustomerPayments: failingLegacyRefunds{CustomerClient: legacy, test: test}}
	fixture := func(statement string, arguments ...any) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, user, org, "storefront.manage")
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
	fixture("INSERT INTO restaurant_payment_accounts(organization_id,livemode,account_id,charges_enabled,payouts_enabled,details_submitted,promptpay_status) VALUES($1,false,'acct_refundshop',true,true,true,'active')", org)
	fixture("INSERT INTO restaurant_profiles(organization_id,created_by,updated_by,promptpay_enabled) VALUES($1,$2,$2,true) ON CONFLICT(organization_id) DO UPDATE SET promptpay_enabled=true", org, user)
	paid := func(key, token string) string {
		test.Helper()
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic refund buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, user, org, shop, key, input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
		checkout, problem := service.CreateCustomerCheckout(ctx, shop.Slug, tracking)
		if problem != nil {
			test.Fatalf("connected checkout: %v", problem)
		}
		session := gateway.session(checkout.Attempt.Charge(), *checkout.Attempt.SessionID, "complete", "paid")
		event := connectEvent(test, "evt_paid"+strings.ReplaceAll(order.ID, "-", ""), "checkout.session.completed", "acct_refundshop", session)
		if result, problem := service.AcceptConnectWebhook(ctx, event, "signed", time.Now()); problem != nil || result.Attempt.State != "PAID" {
			test.Fatalf("paid fixture: %+v %v", result.Attempt.State, problem)
		}
		return order.ID
	}
	refund := func(charge stripe.CustomerRefundCharge, id, status string) stripe.CustomerRefund {
		return stripe.CustomerRefund{ID: id, Object: "refund", Status: status, AmountMinor: charge.AmountMinor, Currency: "thb", PaymentIntent: charge.PaymentIntent,
			Metadata: map[string]string{"smartpos_purpose": stripe.CustomerRefundPurpose, "organization_id": charge.OrganizationID, "order_id": charge.OrderID, "refund_id": charge.RefundID}}
	}
	var lastCharge stripe.CustomerRefundCharge
	gateway.createRefund = func(charge stripe.CustomerRefundCharge) (stripe.CustomerRefund, error) {
		lastCharge = charge
		return refund(charge, "re_"+strings.ReplaceAll(charge.RefundID, "-", ""), "pending"), nil
	}
	refundEvent := func(id, kind, account string, value stripe.CustomerRefund) []byte {
		test.Helper()
		body, problem := json.Marshal(stripe.ConnectEvent{ID: id, Type: kind, Account: account, Created: time.Now().Unix(), Refund: &value})
		if problem != nil {
			test.Fatal(problem)
		}
		return body
	}
	accept := func(body []byte) error {
		_, problem := service.AcceptConnectWebhook(ctx, body, "signed", time.Now())
		return problem
	}
	read := func(order string) refundRow {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, user, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		var row refundRow
		if problem = tx.QueryRow(ctx, `SELECT coalesce((SELECT state FROM online_refund_intents WHERE organization_id=$1 AND order_id=$2),''),
		 coalesce((SELECT provider_id FROM online_refund_intents WHERE organization_id=$1 AND order_id=$2),''),doc.status,attempt.stock_hold_released,
		 (SELECT count(*) FROM online_order_events WHERE organization_id=$1 AND order_id=$2 AND status='CANCELLED'),
		 (SELECT count(*) FROM online_refund_observations WHERE organization_id=$1 AND order_id=$2 AND source='WEBHOOK'),
		 (SELECT count(*) FROM organization_audit_events audit JOIN online_refund_intents intent ON intent.organization_id=audit.organization_id AND intent.id=audit.object_id
		  WHERE intent.organization_id=$1 AND intent.order_id=$2 AND audit.event_type='online_refund.succeeded')
		 FROM online_orders doc JOIN online_payment_attempts attempt ON attempt.organization_id=doc.organization_id AND attempt.order_id=doc.id
		 WHERE doc.organization_id=$1 AND doc.id=$2`, org, order).
			Scan(&row.state, &row.provider, &row.orderStatus, &row.released, &row.cancelEvents, &row.webhookEvidence, &row.audits); problem != nil {
			test.Fatal(problem)
		}
		return row
	}

	succeeded := paid("c7a00000-0000-4000-8000-000000000001", strings.Repeat("e", 64))
	succeededKey := "c7a00000-0000-4000-8000-000000000101"
	test.Run("refund uses the attempt's connected account and stays pending", func(test *testing.T) {
		intent, problem := service.CancelPaidCustomerOrder(owner.Context, user, org, succeeded, succeededKey)
		if problem != nil || intent.State != "PENDING" {
			test.Fatalf("connected refund: %+v %v", intent.State, problem)
		}
		if strings.Join(gateway.refundAccounts, ",") != "acct_refundshop" || lastCharge.Account != "acct_refundshop" || lastCharge.Live {
			test.Fatalf("refund account binding: %q %+v", gateway.refundAccounts, lastCharge)
		}
		if row := read(succeeded); row.orderStatus == "CANCELLED" || row.released || row.cancelEvents != 0 {
			test.Fatalf("pending refund cancelled the order: %+v", row)
		}
	})
	test.Run("refund event from another connected account changes nothing", func(test *testing.T) {
		value := refund(lastCharge, "re_"+strings.ReplaceAll(succeededKey, "-", ""), "succeeded")
		if problem := accept(refundEvent("evt_refundforeign", "refund.updated", "acct_other", value)); !errors.Is(problem, storefront.ErrNotFound) {
			test.Fatalf("foreign refund event: %v", problem)
		}
		changed := value
		changed.AmountMinor--
		if problem := accept(refundEvent("evt_refundamount", "refund.updated", "acct_refundshop", changed)); problem == nil {
			test.Fatal("refund event with a different amount accepted")
		}
		if row := read(succeeded); row.state != "PENDING" || row.webhookEvidence != 0 {
			test.Fatalf("rejected refund event left effects: %+v", row)
		}
	})
	test.Run("succeeded refund event cancels and releases once", func(test *testing.T) {
		value := refund(lastCharge, "re_"+strings.ReplaceAll(succeededKey, "-", ""), "succeeded")
		body := refundEvent("evt_refundsucceeded", "refund.updated", "acct_refundshop", value)
		if problem := accept(body); problem != nil {
			test.Fatalf("succeeded refund event: %v", problem)
		}
		row := read(succeeded)
		if row.state != "SUCCEEDED" || row.orderStatus != "CANCELLED" || !row.released || row.cancelEvents != 1 || row.webhookEvidence != 1 || row.audits != 1 {
			test.Fatalf("succeeded refund: %+v", row)
		}
		if problem := accept(body); problem != nil {
			test.Fatalf("replayed refund event: %v", problem)
		}
		if replay := read(succeeded); replay != row {
			test.Fatalf("replay changed state: %+v -> %+v", row, replay)
		}
		late := value
		late.Status = "failed"
		if problem := accept(refundEvent("evt_refundlatefailed", "refund.failed", "acct_refundshop", late)); problem != nil {
			test.Fatalf("late failed event after success: %v", problem)
		}
		if after := read(succeeded); after.state != "SUCCEEDED" || after.orderStatus != "CANCELLED" {
			test.Fatalf("terminal refund state changed: %+v", after)
		}
		tx, _, problem := organizations.Authorized(ctx, user, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		var reviews int
		var request string
		if problem = tx.QueryRow(ctx, "SELECT count(*) FROM online_payment_reviews WHERE organization_id=$1 AND order_id=$2 AND kind='REFUND_REVERSED'", org, succeeded).Scan(&reviews); problem != nil || reviews != 1 {
			test.Fatalf("conflicting late refund result not sent to review: %d %v", reviews, problem)
		}
		if problem = tx.QueryRow(ctx, `SELECT audit.request_id FROM organization_audit_events audit JOIN online_refund_intents intent ON intent.organization_id=audit.organization_id AND intent.id=audit.object_id
		 WHERE intent.organization_id=$1 AND intent.order_id=$2 AND audit.event_type='online_refund.succeeded'`, org, succeeded).Scan(&request); problem != nil || request != "stripe-event:evt_refundsucceeded" {
			test.Fatalf("system settlement audit not marked with the provider event: %q %v", request, problem)
		}
	})
	test.Run("refunds made outside SmartPOS are acknowledged and ignored", func(test *testing.T) {
		outside := refund(lastCharge, "re_dashboardRefund", "succeeded")
		outside.Metadata = map[string]string{}
		if problem := accept(refundEvent("evt_refunddashboard", "refund.updated", "acct_refundshop", outside)); !errors.Is(problem, storefront.ErrEventIgnored) {
			test.Fatalf("dashboard refund: %v", problem)
		}
	})

	failed := paid("c7a00000-0000-4000-8000-000000000002", strings.Repeat("f", 64))
	failedKey := "c7a00000-0000-4000-8000-000000000102"
	test.Run("failed refund keeps the paid order and its hold", func(test *testing.T) {
		if _, problem := service.CancelPaidCustomerOrder(owner.Context, user, org, failed, failedKey); problem != nil {
			test.Fatal(problem)
		}
		value := refund(lastCharge, "re_"+strings.ReplaceAll(failedKey, "-", ""), "failed")
		if problem := accept(refundEvent("evt_refundfailed", "refund.failed", "acct_refundshop", value)); problem != nil {
			test.Fatalf("failed refund event: %v", problem)
		}
		if row := read(failed); row.state != "FAILED" || row.orderStatus == "CANCELLED" || row.released || row.cancelEvents != 0 {
			test.Fatalf("failed refund: %+v", row)
		}
	})

	uncertain := paid("c7a00000-0000-4000-8000-000000000003", strings.Repeat("0", 64))
	uncertainKey := "c7a00000-0000-4000-8000-000000000103"
	test.Run("connected refund never falls back when the bound mode is unavailable", func(test *testing.T) {
		gateway.live = true
		gateway.refundAccounts = nil
		_, problem := service.CancelPaidCustomerOrder(owner.Context, user, org, uncertain, uncertainKey)
		gateway.live = false
		if !errors.Is(problem, stripe.ErrUnavailable) || len(gateway.refundAccounts) != 0 {
			test.Fatalf("mode mismatch: %v calls=%q", problem, gateway.refundAccounts)
		}
		if row := read(uncertain); row.state != "" {
			test.Fatalf("unavailable refund created an intent: %+v", row)
		}
	})
	test.Run("uncertain retrieve keeps the refund pending", func(test *testing.T) {
		if _, problem := service.CancelPaidCustomerOrder(owner.Context, user, org, uncertain, uncertainKey); problem != nil {
			test.Fatal(problem)
		}
		gateway.getRefund = func(stripe.CustomerRefundCharge, string) (stripe.CustomerRefund, error) {
			return stripe.CustomerRefund{}, stripe.ErrUnavailable
		}
		gateway.refundAccounts = nil
		if _, problem := service.ReconcileCustomerRefund(owner.Context, user, org, uncertain, uncertainKey, "re_"+strings.ReplaceAll(uncertainKey, "-", "")); problem == nil {
			test.Fatal("uncertain retrieve reported success")
		}
		if strings.Join(gateway.refundAccounts, ",") != "acct_refundshop" {
			test.Fatalf("retrieve account: %q", gateway.refundAccounts)
		}
		if row := read(uncertain); row.state != "PENDING" || row.released || row.orderStatus == "CANCELLED" {
			test.Fatalf("uncertain retrieve changed state: %+v", row)
		}
	})
	test.Run("users cannot write webhook refund evidence", func(test *testing.T) {
		tx, _, problem := organizations.Authorized(ctx, user, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		_, problem = tx.Exec(ctx, `INSERT INTO online_refund_observations(organization_id,order_id,refund_id,actor_id,source,provider_id,outcome,payment_intent,amount_minor,currency,fingerprint,account_id)
		 SELECT organization_id,order_id,id,NULL,'WEBHOOK',provider_id,'SUCCEEDED',payment_intent,amount_minor,currency,repeat('a',64),'acct_refundshop' FROM online_refund_intents WHERE organization_id=$1 AND order_id=$2`, org, uncertain)
		if code := pgCode(problem); !strings.HasPrefix(code, "42501 ") {
			test.Fatalf("forged webhook evidence: %s", code)
		}
	})
	test.Run("anonymous public transactions cannot write system refund evidence", func(test *testing.T) {
		for name, marker := range map[string]string{"no marker": "", "wrong marker": "public_tracking"} {
			tx, problem := organizations.Pool.Begin(ctx)
			if problem != nil {
				test.Fatal(problem)
			}
			if _, problem = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true),set_config('app.user_id','',true),set_config('app.system_actor',$2,true)", org, marker); problem != nil {
				tx.Rollback(ctx)
				test.Fatal(problem)
			}
			_, problem = tx.Exec(ctx, `INSERT INTO online_refund_observations(organization_id,order_id,refund_id,actor_id,source,provider_id,outcome,payment_intent,amount_minor,currency,fingerprint,account_id)
			 SELECT organization_id,order_id,id,NULL,'WEBHOOK','re_`+strings.ReplaceAll(uncertainKey, "-", "")+`','SUCCEEDED',payment_intent,amount_minor,currency,repeat('b',64),'acct_refundshop' FROM online_refund_intents WHERE organization_id=$1 AND order_id=$2`, org, uncertain)
			tx.Rollback(ctx)
			if code := pgCode(problem); !strings.HasPrefix(code, "42501 ") {
				test.Fatalf("%s: anonymous system evidence: %s", name, code)
			}
		}
	})
}

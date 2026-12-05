package storefront_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/storefront"
	"smartpos/api/internal/platform/stripe"
)

// fakeConnectGateway is a Stripe Connect platform double. It records which
// connected account every call used and never contacts Stripe.
type fakeConnectGateway struct {
	mu        sync.Mutex
	accounts  []string
	creates   int
	paidAfter bool
	paidAtErr error
	paidAt    time.Time
	event     stripe.ConnectEvent
	verifyErr error
}

func (gateway *fakeConnectGateway) Enabled() bool { return true }
func (gateway *fakeConnectGateway) Live() bool    { return false }
func (gateway *fakeConnectGateway) CustomerRequestFingerprint(charge stripe.CustomerCharge) (string, error) {
	if charge.Account == "" {
		return "", stripe.ErrInput
	}
	sum := sha256.Sum256([]byte(charge.Account + ":" + charge.OrderID))
	return hex.EncodeToString(sum[:]), nil
}
func (gateway *fakeConnectGateway) session(charge stripe.CustomerCharge, id, status, paid string) stripe.CustomerSession {
	session := stripe.CustomerSession{ID: id, Object: "checkout.session", LiveMode: new(bool), Mode: "payment", Status: status,
		PaymentStatus: paid, AmountMinor: charge.AmountMinor, Currency: "thb", ExpiresAt: charge.ExpiresAt.Unix(),
		Metadata: map[string]string{"smartpos_purpose": stripe.CustomerPurpose, "organization_id": charge.OrganizationID, "order_id": charge.OrderID}}
	if status == "open" {
		session.URL = "https://checkout.stripe.com/c/pay/" + id + "#synthetic"
	}
	if paid == "paid" {
		session.PaymentIntent = "pi_" + strings.TrimPrefix(id, "cs_test_")
	}
	return session
}
func (gateway *fakeConnectGateway) record(account string) {
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	gateway.accounts = append(gateway.accounts, account)
}
func (gateway *fakeConnectGateway) CreateConnectedCheckout(_ context.Context, charge stripe.CustomerCharge) (stripe.CustomerSession, error) {
	gateway.record(charge.Account)
	gateway.creates++
	return gateway.session(charge, "cs_test_"+strings.ReplaceAll(charge.OrderID, "-", ""), "open", "unpaid"), nil
}
func (gateway *fakeConnectGateway) RetrieveConnectedCheckout(_ context.Context, charge stripe.CustomerCharge, id string) (stripe.CustomerSession, error) {
	gateway.record(charge.Account)
	if gateway.paidAfter {
		return gateway.session(charge, id, "complete", "paid"), nil
	}
	return gateway.session(charge, id, "open", "unpaid"), nil
}
func (gateway *fakeConnectGateway) ExpireConnectedCheckout(_ context.Context, charge stripe.CustomerCharge, id string) (stripe.CustomerSession, error) {
	gateway.record(charge.Account)
	return gateway.session(charge, id, "expired", "unpaid"), nil
}
func (gateway *fakeConnectGateway) PaidAt(_ context.Context, charge stripe.CustomerCharge, intent string) (time.Time, error) {
	gateway.record(charge.Account)
	if gateway.paidAtErr != nil {
		return time.Time{}, gateway.paidAtErr
	}
	if !gateway.paidAt.IsZero() {
		return gateway.paidAt.UTC().Truncate(time.Second), nil
	}
	return time.Now().Add(-time.Minute).UTC().Truncate(time.Second), nil
}
func (gateway *fakeConnectGateway) VerifyConnectEvent(body []byte, _ string, _ time.Time) (stripe.ConnectEvent, error) {
	if gateway.verifyErr != nil {
		return stripe.ConnectEvent{}, gateway.verifyErr
	}
	var event stripe.ConnectEvent
	if err := json.Unmarshal(body, &event); err != nil {
		return stripe.ConnectEvent{}, stripe.ErrInput
	}
	return event, nil
}

type recordingAccounts struct {
	observed     []string
	disconnected []string
	unknown      bool
}

func (accounts *recordingAccounts) ApplyPaymentAccountObservation(_ context.Context, account stripe.ConnectedAccount) error {
	if accounts.unknown {
		// Mirrors the restaurant module: an account no restaurant is bound to.
		return errors.New("restaurant resource not found")
	}
	accounts.observed = append(accounts.observed, account.ID)
	return nil
}
func (accounts *recordingAccounts) DisconnectPaymentAccount(_ context.Context, account string) error {
	accounts.disconnected = append(accounts.disconnected, account)
	return nil
}

func connectEvent(test *testing.T, id, kind, account string, session stripe.CustomerSession) []byte {
	test.Helper()
	// A fixed creation time keeps replays of the same event byte-identical.
	body, err := json.Marshal(stripe.ConnectEvent{ID: id, Type: kind, Account: account, Created: 1800000000, Session: session})
	if err != nil {
		test.Fatal(err)
	}
	return body
}

func connectPaymentsAcceptance(test *testing.T, ctx context.Context, organizations *organization.Service, owner, org string, shop storefront.Settings) {
	test.Helper()
	variant := seedSourceProduct(test, ctx, organizations, owner, org, shop.BranchID, shop.LocationID, shop.LocationID)
	items := []storefront.ItemInput{{VariantID: variant, Quantity: "1.000"}}
	gateway := &fakeConnectGateway{}
	accounts := &recordingAccounts{}
	service := &storefront.Service{Organization: &organization.Service{Pool: organizations.Pool, SingleStoreOrganizationID: org}, Connect: gateway, Accounts: accounts}
	newOrder := func(key, token string) storefront.TrackingInput {
		test.Helper()
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic connect buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, key, input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		return storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
	}
	setAccount := func(statement string, arguments ...any) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		if _, problem = tx.Exec(ctx, statement, arguments...); problem != nil {
			test.Fatalf("account fixture: %s", pgCode(problem))
		}
		if problem = tx.Commit(ctx); problem != nil {
			test.Fatal(problem)
		}
	}
	readAttempt := func(order string) (account string, payBy, expires, created time.Time, state string, paidAt *time.Time) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		if problem = tx.QueryRow(ctx, "SELECT account_id,pay_by,expires_at,created_at,state,provider_paid_at FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, order).
			Scan(&account, &payBy, &expires, &created, &state, &paidAt); problem != nil {
			test.Fatal(problem)
		}
		return
	}

	first := newOrder("c5a00000-0000-4000-8000-000000000001", strings.Repeat("a", 64))
	assertPromptPayAvailability := func(test *testing.T, want bool) {
		test.Helper()
		settings, problem := service.PublicSettings(ctx, shop.Slug)
		if problem != nil {
			test.Fatal(problem)
		}
		if settings.PromptPayAvailable != want {
			test.Fatalf("public PromptPay availability = %t, want %t", settings.PromptPayAvailable, want)
		}
	}
	test.Run("no ready connected account refuses online payment", func(test *testing.T) {
		assertPromptPayAvailability(test, false)
		if _, problem := service.CreateCustomerCheckout(ctx, shop.Slug, first); !errors.Is(problem, storefront.ErrPaymentsUnavailable) {
			test.Fatalf("unready restaurant: %v", problem)
		}
		setAccount("INSERT INTO restaurant_payment_accounts(organization_id,livemode,account_id,charges_enabled,payouts_enabled,details_submitted,promptpay_status) VALUES($1,false,'acct_shop',true,true,true,'pending')", org)
		setAccount("INSERT INTO restaurant_profiles(organization_id,created_by,updated_by,promptpay_enabled) VALUES($1,$2,$2,true) ON CONFLICT(organization_id) DO UPDATE SET promptpay_enabled=true", org, owner)
		assertPromptPayAvailability(test, false)
		if _, problem := service.CreateCustomerCheckout(ctx, shop.Slug, first); !errors.Is(problem, storefront.ErrPaymentsUnavailable) {
			test.Fatalf("PromptPay capability pending: %v", problem)
		}
		setAccount("UPDATE restaurant_payment_accounts SET promptpay_status='active' WHERE organization_id=$1", org)
		setAccount("UPDATE restaurant_profiles SET promptpay_enabled=false WHERE organization_id=$1", org)
		assertPromptPayAvailability(test, false)
		if _, problem := service.CreateCustomerCheckout(ctx, shop.Slug, first); !errors.Is(problem, storefront.ErrPaymentsUnavailable) {
			test.Fatalf("PromptPay switched off: %v", problem)
		}
		if gateway.creates != 0 {
			test.Fatal("refused checkout reached Stripe")
		}
		setAccount("UPDATE restaurant_profiles SET promptpay_enabled=true WHERE organization_id=$1", org)
	})

	var session stripe.CustomerSession
	test.Run("ready account freezes binding and connected window", func(test *testing.T) {
		assertPromptPayAvailability(test, true)
		result, problem := service.CreateCustomerCheckout(ctx, shop.Slug, first)
		if problem != nil || result.Attempt.State != "OPEN" || result.URL == "" {
			test.Fatalf("connected checkout: state=%q url=%v err=%v", result.Attempt.State, result.URL != "", problem)
		}
		account, payBy, expires, created, state, _ := readAttempt(first.OrderID)
		if account != "acct_shop" || state != "OPEN" || payBy.Sub(created.Truncate(time.Second)) < 14*time.Minute || payBy.Sub(created) > 15*time.Minute+time.Second ||
			expires.Sub(created) < 30*time.Minute || expires.Sub(created) > 31*time.Minute+time.Second || expires.Unix() != expires.Truncate(time.Second).Unix() {
			test.Fatalf("frozen window: account=%s payBy=%s expires=%s created=%s", account, payBy, expires, created)
		}
		if strings.Join(gateway.accounts, ",") != "acct_shop" {
			test.Fatalf("Stripe calls used %q", gateway.accounts)
		}
		session = gateway.session(result.Attempt.Charge(), *result.Attempt.SessionID, "complete", "paid")
	})

	accept := func(body []byte) (storefront.PaymentAcceptance, error) {
		return service.AcceptConnectWebhook(ctx, body, "signed", time.Now())
	}
	test.Run("foreign connected account cannot settle this order", func(test *testing.T) {
		if _, problem := accept(connectEvent(test, "evt_foreign", "checkout.session.completed", "acct_other", session)); !errors.Is(problem, storefront.ErrNotFound) {
			test.Fatalf("foreign account event: %v", problem)
		}
		if _, _, _, _, state, _ := readAttempt(first.OrderID); state != "OPEN" {
			test.Fatalf("foreign event changed state to %s", state)
		}
	})
	test.Run("live session on a test attempt is rejected without evidence", func(test *testing.T) {
		live := session
		live.ID = "cs_live_wrongmode"
		if _, problem := accept(connectEvent(test, "evt_live", "checkout.session.completed", "acct_shop", live)); problem == nil {
			test.Fatal("live session accepted")
		}
	})
	test.Run("paid event without provable paid time is not PAID", func(test *testing.T) {
		gateway.paidAtErr = stripe.ErrUnavailable
		defer func() { gateway.paidAtErr = nil }()
		result, problem := accept(connectEvent(test, "evt_paidunproven", "checkout.session.completed", "acct_shop", session))
		if problem != nil || result.Attempt.State == "PAID" {
			test.Fatalf("unproven paid time: %+v %v", result.Attempt.State, problem)
		}
		if _, _, _, _, state, paidAt := readAttempt(first.OrderID); state == "PAID" || paidAt != nil {
			test.Fatalf("unproven payment admitted: %s %v", state, paidAt)
		}
	})
	test.Run("completed paid event sets PAID with provider paid time and admits the kitchen", func(test *testing.T) {
		result, problem := accept(connectEvent(test, "evt_paid", "checkout.session.completed", "acct_shop", session))
		if problem != nil || result.Duplicate || result.Attempt.State != "PAID" {
			test.Fatalf("paid event: %+v %v", result, problem)
		}
		if _, _, _, _, state, paidAt := readAttempt(first.OrderID); state != "PAID" || paidAt == nil {
			test.Fatalf("paid evidence: %s %v", state, paidAt)
		}
		replay, problem := accept(connectEvent(test, "evt_paid", "checkout.session.completed", "acct_shop", session))
		if problem != nil || !replay.Duplicate || replay.Attempt.Revision != result.Attempt.Revision {
			test.Fatalf("replay: %+v %v", replay, problem)
		}
	})

	second := newOrder("c5a00000-0000-4000-8000-000000000002", strings.Repeat("b", 64))
	test.Run("event before the session is bound asks Stripe to retry", func(test *testing.T) {
		if _, problem := service.BeginCustomerPayment(ctx, shop.Slug, second); problem != nil {
			test.Fatal(problem)
		}
		early := session
		early.ID = "cs_test_early"
		early.Metadata = map[string]string{"smartpos_purpose": stripe.CustomerPurpose, "organization_id": org, "order_id": second.OrderID}
		if _, problem := accept(connectEvent(test, "evt_early", "checkout.session.completed", "acct_shop", early)); !errors.Is(problem, storefront.ErrRetryLater) {
			test.Fatalf("early event: %v", problem)
		}
	})
	test.Run("disconnect keeps old attempts bound and refuses new checkout", func(test *testing.T) {
		if _, problem := accept(connectEvent(test, "evt_deauth", "account.application.deauthorized", "acct_shop", stripe.CustomerSession{})); problem != nil {
			test.Fatalf("deauthorize event: %v", problem)
		}
		if strings.Join(accounts.disconnected, ",") != "acct_shop" {
			test.Fatalf("disconnect not forwarded: %q", accounts.disconnected)
		}
		setAccount("UPDATE restaurant_payment_accounts SET disconnected_at=now() WHERE organization_id=$1", org)
		gateway.accounts = nil
		if _, problem := service.RecoverCustomerCheckout(ctx, shop.Slug, first); problem != nil {
			test.Fatalf("recover after disconnect: %v", problem)
		}
		if strings.Join(gateway.accounts, ",") != "acct_shop" {
			test.Fatalf("old attempt left its bound account: %q", gateway.accounts)
		}
		third := newOrder("c5a00000-0000-4000-8000-000000000003", strings.Repeat("d", 64))
		if _, problem := service.CreateCustomerCheckout(ctx, shop.Slug, third); !errors.Is(problem, storefront.ErrPaymentsUnavailable) {
			test.Fatalf("new checkout after disconnect: %v", problem)
		}
	})
	test.Run("account updates are forwarded and unsupported events acknowledged", func(test *testing.T) {
		body, _ := json.Marshal(stripe.ConnectEvent{ID: "evt_acct", Type: "account.updated", Account: "acct_shop", Created: time.Now().Unix(), AccountObject: &stripe.ConnectedAccount{ID: "acct_shop"}})
		if _, problem := accept(body); problem != nil || strings.Join(accounts.observed, ",") != "acct_shop" {
			test.Fatalf("account.updated: %v %q", problem, accounts.observed)
		}
		gateway.verifyErr = stripe.ErrNotFound
		if _, problem := accept([]byte("{}")); !errors.Is(problem, storefront.ErrEventIgnored) {
			test.Fatalf("ignored event: %v", problem)
		}
		gateway.verifyErr = nil
	})
	test.Run("legacy platform webhook cannot bind a connected attempt", func(test *testing.T) {
		sandbox, problem := stripe.NewSandbox("sk_test_synthetic", "http://localhost:8088")
		if problem != nil {
			test.Fatal(problem)
		}
		legacy, problem := stripe.NewCustomerClient(sandbox, persistenceSigningSecret, true)
		if problem != nil {
			test.Fatal(problem)
		}
		legacyService := &storefront.Service{Organization: service.Organization, CustomerPayments: legacy}
		attempt, problem := service.CustomerPayment(ctx, shop.Slug, second)
		if problem != nil || attempt.SessionID != nil {
			test.Fatalf("fixture: %+v %v", attempt.SessionID, problem)
		}
		body := paymentFixtureEvent(test, "evt_legacyconnected", "checkout.session.completed", paymentFixtureSession(attempt, "cs_test_legacyforged", "complete", "unpaid"))
		now := time.Now()
		if _, problem = legacyService.AcceptCustomerWebhook(ctx, body, paymentSignature(body, now), now); !errors.Is(problem, storefront.ErrNotFound) {
			test.Fatalf("legacy webhook on connected attempt: %v", problem)
		}
		if after, _ := service.CustomerPayment(ctx, shop.Slug, second); after.SessionID != nil {
			test.Fatal("legacy webhook bound a session to a connected attempt")
		}
	})
	test.Run("restaurant's own non-SmartPOS events are acknowledged and ignored", func(test *testing.T) {
		outside := session
		outside.ID = "cs_test_paymentlink"
		outside.Metadata = map[string]string{}
		if _, problem := accept(connectEvent(test, "evt_paymentlink", "checkout.session.completed", "acct_shop", outside)); !errors.Is(problem, storefront.ErrEventIgnored) {
			test.Fatalf("payment link checkout: %v", problem)
		}
		accounts.unknown = true
		defer func() { accounts.unknown = false }()
		body, _ := json.Marshal(stripe.ConnectEvent{ID: "evt_acctunbound", Type: "account.updated", Account: "acct_unbound", Created: time.Now().Unix(), AccountObject: &stripe.ConnectedAccount{ID: "acct_unbound"}})
		if _, problem := accept(body); !errors.Is(problem, storefront.ErrEventIgnored) {
			test.Fatalf("unbound account.updated: %v", problem)
		}
	})
}

// connectReviewAcceptance covers webhook-confirmed payments that arrive after
// the hold was released or more than 24 hours after pay_by.
func connectReviewAcceptance(test *testing.T, ctx context.Context, organizations *organization.Service, owner, org string, shop storefront.Settings) {
	test.Helper()
	variant := seedSourceProduct(test, ctx, organizations, owner, org, shop.BranchID, shop.LocationID, shop.LocationID)
	items := []storefront.ItemInput{{VariantID: variant, Quantity: "1.000"}}
	gateway := &workerGateway{}
	service := &storefront.Service{Organization: &organization.Service{Pool: organizations.Pool, SingleStoreOrganizationID: org}, Connect: gateway}
	fixture := func(statement string, arguments ...any) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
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
	fixture("INSERT INTO restaurant_payment_accounts(organization_id,livemode,account_id,charges_enabled,payouts_enabled,details_submitted,promptpay_status) VALUES($1,false,'acct_reviewshop',true,true,true,'active')", org)
	fixture("INSERT INTO restaurant_profiles(organization_id,created_by,updated_by,promptpay_enabled) VALUES($1,$2,$2,true) ON CONFLICT(organization_id) DO UPDATE SET promptpay_enabled=true", org, owner)
	reviews := func(order string) (state string, released bool, kinds string) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		if problem = tx.QueryRow(ctx, `SELECT attempt.state,attempt.stock_hold_released,coalesce((SELECT string_agg(kind,',' ORDER BY kind) FROM online_payment_reviews review WHERE review.organization_id=attempt.organization_id AND review.order_id=attempt.order_id),'')
		 FROM online_payment_attempts attempt WHERE attempt.organization_id=$1 AND attempt.order_id=$2`, org, order).Scan(&state, &released, &kinds); problem != nil {
			test.Fatal(problem)
		}
		return
	}
	quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
	if problem != nil {
		test.Fatal(problem)
	}
	token := strings.Repeat("e", 64)
	input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic review buyer", ContactPhone: "0800000000", AccessToken: token}
	order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "c5b00000-0000-4000-8000-000000000001", input, quote)
	if problem != nil {
		test.Fatal(problem)
	}
	tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
	gateway.set("open", "unpaid", nil, nil)
	checkout, problem := service.CreateCustomerCheckout(ctx, shop.Slug, tracking)
	if problem != nil {
		test.Fatal(problem)
	}
	attempt := checkout.Attempt
	fixture("UPDATE online_payment_attempts SET next_check_at=now()-interval '1 second',revision=revision+1 WHERE organization_id=$1 AND order_id=$2", org, order.ID)
	worker := &storefront.PaymentWorker{Service: service, Batch: 20, CallTimeout: 5 * time.Second, Now: func() time.Time { return attempt.CreatedAt.Add(31 * time.Minute) }}
	if _, problem = worker.RunOnce(ctx); problem != nil {
		test.Fatal(problem)
	}
	if state, released, _ := reviews(order.ID); state != "EXPIRED" || !released {
		test.Fatalf("setup release: %s %v", state, released)
	}
	test.Run("webhook payment after release goes to review, not the kitchen", func(test *testing.T) {
		paid := gateway.session(attempt.Charge(), *attempt.SessionID, "complete", "paid")
		if _, problem := service.AcceptConnectWebhook(ctx, connectEvent(test, "evt_paidafterrelease", "checkout.session.completed", "acct_reviewshop", paid), "signed", time.Now()); problem != nil {
			test.Fatalf("paid after release: %v", problem)
		}
		state, released, kinds := reviews(order.ID)
		if state != "PAID" || !released || !strings.Contains(kinds, "PAID_AFTER_RELEASE") {
			test.Fatalf("after-release payment: state=%s released=%v reviews=%q", state, released, kinds)
		}
	})
	open := func(key, token string) (storefront.TrackingInput, storefront.PaymentAttempt) {
		test.Helper()
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic review buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, key, input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
		gateway.set("open", "unpaid", nil, nil)
		checkout, problem := service.CreateCustomerCheckout(ctx, shop.Slug, tracking)
		if problem != nil {
			test.Fatal(problem)
		}
		return tracking, checkout.Attempt
	}
	test.Run("async paid without provable paid time is accepted without a constraint loop", func(test *testing.T) {
		tracking, attempt := open("c5b00000-0000-4000-8000-000000000002", strings.Repeat("f", 64))
		gateway.paidAtErr = stripe.ErrUnavailable
		defer func() { gateway.paidAtErr = nil }()
		paid := gateway.session(attempt.Charge(), *attempt.SessionID, "complete", "paid")
		if _, problem := service.AcceptConnectWebhook(ctx, connectEvent(test, "evt_asyncunproven", "checkout.session.async_payment_succeeded", "acct_reviewshop", paid), "signed", time.Now()); problem != nil {
			test.Fatalf("async paid with unproven time must be accepted for reconciliation: %v", problem)
		}
		if state, _, _ := reviews(tracking.OrderID); state == "PAID" {
			test.Fatal("unproven async payment admitted")
		}
	})
	test.Run("webhook payment more than 24 hours after pay_by goes to review", func(test *testing.T) {
		tracking, attempt := open("c5b00000-0000-4000-8000-000000000003", strings.Repeat("0", 64))
		gateway.paidAt = attempt.PayBy.Add(25 * time.Hour)
		defer func() { gateway.paidAt = time.Time{} }()
		paid := gateway.session(attempt.Charge(), *attempt.SessionID, "complete", "paid")
		if _, problem := service.AcceptConnectWebhook(ctx, connectEvent(test, "evt_paidlate", "checkout.session.completed", "acct_reviewshop", paid), "signed", time.Now()); problem != nil {
			test.Fatalf("late paid: %v", problem)
		}
		state, released, kinds := reviews(tracking.OrderID)
		if state != "PAID" || released || !strings.Contains(kinds, "PAID_LATE") {
			test.Fatalf("late payment: state=%s released=%v reviews=%q", state, released, kinds)
		}
	})
}

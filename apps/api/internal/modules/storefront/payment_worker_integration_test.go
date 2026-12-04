package storefront_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/storefront"
	"smartpos/api/internal/platform/stripe"
)

// workerGateway scripts Stripe answers per call and counts expire requests.
type workerGateway struct {
	fakeConnectGateway
	mu          sync.Mutex
	status      string
	paid        string
	retrieveErr error
	expireErr   error
	createErr   error
	expires     atomic.Int32
	retrieves   atomic.Int32
	hold        func()
}

func (gateway *workerGateway) RetrieveConnectedCheckout(_ context.Context, charge stripe.CustomerCharge, id string) (stripe.CustomerSession, error) {
	gateway.retrieves.Add(1)
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	if gateway.retrieveErr != nil {
		return stripe.CustomerSession{}, gateway.retrieveErr
	}
	return gateway.session(charge, id, gateway.status, gateway.paid), nil
}

func (gateway *workerGateway) ExpireConnectedCheckout(_ context.Context, charge stripe.CustomerCharge, id string) (stripe.CustomerSession, error) {
	gateway.expires.Add(1)
	if hold := gateway.hold; hold != nil {
		hold()
	}
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	if gateway.expireErr != nil {
		return stripe.CustomerSession{}, gateway.expireErr
	}
	if gateway.paid != "paid" {
		gateway.status = "expired"
	}
	return gateway.session(charge, id, gateway.status, gateway.paid), nil
}

func (gateway *workerGateway) CreateConnectedCheckout(ctx context.Context, charge stripe.CustomerCharge) (stripe.CustomerSession, error) {
	session, err := gateway.fakeConnectGateway.CreateConnectedCheckout(ctx, charge)
	if gateway.createErr != nil {
		// The request reached Stripe (session exists) but the response was lost.
		return stripe.CustomerSession{}, gateway.createErr
	}
	return session, err
}

// failingCreate is a create that never reaches a bound session (no response).
type failingCreate struct{ *workerGateway }

func (gateway *failingCreate) CreateConnectedCheckout(context.Context, stripe.CustomerCharge) (stripe.CustomerSession, error) {
	return stripe.CustomerSession{}, gateway.createErr
}

func (gateway *workerGateway) set(status, paid string, retrieveErr, expireErr error) {
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	gateway.status, gateway.paid, gateway.retrieveErr, gateway.expireErr = status, paid, retrieveErr, expireErr
}

type lockedWriter struct {
	mu  *sync.Mutex
	out *strings.Builder
}

func (writer *lockedWriter) Write(data []byte) (int, error) {
	writer.mu.Lock()
	defer writer.mu.Unlock()
	return writer.out.Write(data)
}

type workerAttempt struct {
	state              string
	released           bool
	nextCheck, created time.Time
	payBy              time.Time
	paidAt             *time.Time
	claim              *string
	reviewKinds        string
}

// paymentWorkerAcceptance runs the worker cases. part selects which cases run
// so each organization's 7-unit fixture stock covers its open holds.
func paymentWorkerAcceptance(test *testing.T, ctx context.Context, organizations *organization.Service, owner, org string, shop storefront.Settings, part int) {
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
	fixture("INSERT INTO restaurant_payment_accounts(organization_id,livemode,account_id,charges_enabled,payouts_enabled,details_submitted,promptpay_status) VALUES($1,false,$2,true,true,true,'active')", org, fmt.Sprintf("acct_worker%d", part))
	fixture("INSERT INTO restaurant_profiles(organization_id,created_by,updated_by,promptpay_enabled) VALUES($1,$2,$2,true) ON CONFLICT(organization_id) DO UPDATE SET promptpay_enabled=true", org, owner)
	opened := func(key, token string) storefront.TrackingInput {
		test.Helper()
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic worker buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, key, input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
		gateway.set("open", "unpaid", nil, nil)
		if _, problem = service.CreateCustomerCheckout(ctx, shop.Slug, tracking); problem != nil {
			test.Fatalf("open checkout: %v", problem)
		}
		return tracking
	}
	read := func(order string) workerAttempt {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		var row workerAttempt
		if problem = tx.QueryRow(ctx, `SELECT attempt.state,attempt.stock_hold_released,coalesce(attempt.next_check_at,'epoch'::timestamptz),attempt.created_at,attempt.pay_by,attempt.provider_paid_at,attempt.claim_token::text,
		 coalesce((SELECT string_agg(kind,',' ORDER BY kind) FROM online_payment_reviews review WHERE review.organization_id=attempt.organization_id AND review.order_id=attempt.order_id),'')
		 FROM online_payment_attempts attempt WHERE attempt.organization_id=$1 AND attempt.order_id=$2`, org, order).
			Scan(&row.state, &row.released, &row.nextCheck, &row.created, &row.payBy, &row.paidAt, &row.claim, &row.reviewKinds); problem != nil {
			test.Fatal(problem)
		}
		return row
	}
	// makeDue moves the attempt's due time into the past without touching frozen fields.
	makeDue := func(order string) {
		test.Helper()
		fixture("UPDATE online_payment_attempts SET next_check_at=now()-interval '1 second',revision=revision+1 WHERE organization_id=$1 AND order_id=$2", org, order)
	}
	// Each part owns a 7-unit stock fixture, so cases are split between parts
	// rather than skipped (the acceptance script rejects skipped cases).
	// The fixture location sells 3 units, so each part opens at most 3 orders.
	casePart := map[string]int{
		"open before pay_by stays open and schedules the next minute": 1, "pay_by expires the session but the hold waits for the provider expiry": 1,
		"paid during expiry wins and keeps the hold": 1, "provider unknown after pay_by keeps the hold and follows B03": 2,
		"paid after the hold was released goes to review, not the kitchen": 2, "concurrent workers expire a due attempt once": 2,
		"session never created is closed with evidence after pay_by": 3, "legacy platform attempts are never selected": 3,
		"replayed create after pay_by never returns a QR link":                 4,
		"fresh create without the provider floor is refused before Stripe":     4,
		"unresolved checking escalates once after the late boundary":           4,
		"dispatched but unbound create escalates once":                         3,
		"inactive restaurants are still discovered for reconciliation":         3,
		"paid event after release with unproven paid time is reviewed at once": 5,
		"pay window follows the database clock, not the API host":              5,
	}
	run := func(name string, body func(*testing.T)) {
		if casePart[name] == part {
			test.Run(name, body)
		}
	}
	var workerLog strings.Builder
	var logMu sync.Mutex
	worker := func(now time.Time) *storefront.PaymentWorker {
		return &storefront.PaymentWorker{Service: service, Logger: slog.New(slog.NewTextHandler(&lockedWriter{mu: &logMu, out: &workerLog}, nil)), Batch: 20, CallTimeout: 5 * time.Second, Now: func() time.Time { return now }}
	}

	run("open before pay_by stays open and schedules the next minute", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-000000000001", strings.Repeat("1", 64))
		row := read(order.OrderID)
		if row.state != "OPEN" || row.nextCheck.Sub(row.created) > time.Minute+time.Second || row.nextCheck.Before(row.created) {
			test.Fatalf("initial schedule: %+v", row)
		}
		makeDue(order.OrderID)
		gateway.set("open", "unpaid", nil, nil)
		if _, problem := worker(row.created.Add(2 * time.Minute)).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		after := read(order.OrderID)
		if after.state != "OPEN" || after.released || after.claim != nil || gateway.expires.Load() != 0 {
			test.Fatalf("open before pay_by: %+v expires=%d", after, gateway.expires.Load())
		}
		if want := storefront.NextReconciliationQuery(after.created, row.created.Add(2*time.Minute)); !after.nextCheck.Equal(want.Truncate(time.Microsecond)) {
			test.Fatalf("next check %s, want %s", after.nextCheck, want)
		}
	})

	run("pay_by expires the session but the hold waits for the provider expiry", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-000000000002", strings.Repeat("2", 64))
		row := read(order.OrderID)
		makeDue(order.OrderID)
		gateway.expires.Store(0)
		gateway.set("open", "unpaid", nil, nil)
		if _, problem := worker(row.payBy).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		checking := read(order.OrderID)
		if gateway.expires.Load() != 1 || checking.state != "CHECKING" || checking.released {
			test.Fatalf("expire at pay_by: %+v expires=%d", checking, gateway.expires.Load())
		}
		makeDue(order.OrderID)
		if _, problem := worker(row.created.Add(31 * time.Minute)).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		after := read(order.OrderID)
		if gateway.expires.Load() != 1 || after.state != "EXPIRED" || !after.released {
			test.Fatalf("release at provider expiry: state=%s released=%v expires=%d log=%s", after.state, after.released, gateway.expires.Load(), workerLog.String())
		}
		recovered, problem := service.RecoverCustomerCheckout(ctx, shop.Slug, order)
		if problem == nil && recovered.URL != "" {
			test.Fatal("expired attempt still offered a payment URL")
		}
	})

	run("paid during expiry wins and keeps the hold", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-000000000003", strings.Repeat("3", 64))
		row := read(order.OrderID)
		makeDue(order.OrderID)
		gateway.set("complete", "paid", nil, errors.New("expire refused: already complete"))
		if _, problem := worker(row.payBy).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		after := read(order.OrderID)
		if after.state != "PAID" || after.released || after.paidAt == nil {
			test.Fatalf("paid during expiry: state=%s released=%v paid=%v log=%s", after.state, after.released, after.paidAt != nil, workerLog.String())
		}
	})

	run("provider unknown after pay_by keeps the hold and follows B03", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-000000000004", strings.Repeat("4", 64))
		row := read(order.OrderID)
		makeDue(order.OrderID)
		gateway.set("", "", errors.New("provider timeout"), errors.New("provider timeout"))
		at := row.payBy.Add(time.Second)
		if _, problem := worker(at).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		after := read(order.OrderID)
		if after.state != "CHECKING" || after.released || after.claim != nil {
			test.Fatalf("unknown provider: %+v", after)
		}
		if want := storefront.NextReconciliationQuery(after.created, at); !after.nextCheck.Equal(want.Truncate(time.Microsecond)) {
			test.Fatalf("B03 schedule %s, want %s", after.nextCheck, want)
		}
		late := after.created.Add(40 * time.Minute)
		makeDue(order.OrderID)
		if _, problem := worker(late).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		slow := read(order.OrderID)
		if slow.state != "CHECKING" || slow.released || !slow.nextCheck.Equal(late.Add(15*time.Minute).Truncate(time.Microsecond)) {
			test.Fatalf("slow cadence: %+v", slow)
		}
		gateway.set("expired", "unpaid", nil, nil)
		makeDue(order.OrderID)
		if _, problem := worker(late.Add(time.Minute)).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		if resolved := read(order.OrderID); resolved.state != "EXPIRED" || !resolved.released {
			test.Fatalf("checking resolved by verified expiry: %+v", resolved)
		}
	})

	run("paid after the hold was released goes to review, not the kitchen", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-000000000005", strings.Repeat("5", 64))
		row := read(order.OrderID)
		makeDue(order.OrderID)
		gateway.set("open", "unpaid", nil, nil)
		if _, problem := worker(row.created.Add(31 * time.Minute)).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		if released := read(order.OrderID); released.state != "EXPIRED" || !released.released {
			test.Fatalf("setup: %+v", released)
		}
		gateway.set("complete", "paid", nil, nil)
		if problem := service.ReconcileConnectedAttempt(ctx, org, order.OrderID, row.payBy.Add(time.Hour)); problem != nil {
			test.Fatalf("late paid reconcile: %v", problem)
		}
		after := read(order.OrderID)
		if after.state != "PAID" || !after.released || !strings.Contains(after.reviewKinds, "PAID_AFTER_RELEASE") {
			test.Fatalf("late paid: %+v", after)
		}
	})

	run("concurrent workers expire a due attempt once", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-000000000006", strings.Repeat("6", 64))
		row := read(order.OrderID)
		makeDue(order.OrderID)
		gateway.expires.Store(0)
		gateway.set("open", "unpaid", nil, nil)
		// The first worker holds the claim while it is inside the provider call;
		// the other workers run to completion during that window and must not
		// claim the same attempt.
		inside := make(chan struct{})
		release := make(chan struct{})
		gateway.hold = func() {
			inside <- struct{}{}
			<-release
		}
		defer func() { gateway.hold = nil }()
		first := make(chan error, 1)
		go func() {
			_, problem := worker(row.payBy).RunOnce(ctx)
			first <- problem
		}()
		<-inside
		gateway.hold = nil
		for range 2 {
			if _, problem := worker(row.payBy).RunOnce(ctx); problem != nil {
				test.Error(problem)
			}
		}
		// A direct claim (no discovery filter) must also respect the live lease.
		if problem := service.ReconcileConnectedAttempt(ctx, org, order.OrderID, row.payBy); problem != nil {
			test.Errorf("direct reconcile during lease: %v", problem)
		}
		close(release)
		if problem := <-first; problem != nil {
			test.Fatal(problem)
		}
		after := read(order.OrderID)
		if gateway.expires.Load() != 1 || after.state != "CHECKING" || after.claim != nil {
			test.Fatalf("concurrent workers: %+v expires=%d", after, gateway.expires.Load())
		}
	})

	run("session never created is closed with evidence after pay_by", func(test *testing.T) {
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		token := strings.Repeat("7", 64)
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic worker buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "c6a00000-0000-4000-8000-000000000007", input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		if _, problem = service.BeginCustomerPayment(ctx, shop.Slug, storefront.TrackingInput{OrderID: order.ID, AccessToken: token}); problem != nil {
			test.Fatal(problem)
		}
		row := read(order.ID)
		makeDue(order.ID)
		if _, problem = worker(row.payBy).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		after := read(order.ID)
		if after.state != "NOT_CREATED" || !after.released || !strings.Contains(after.reviewKinds, "SESSION_NOT_CREATED") {
			test.Fatalf("never-created session: %+v", after)
		}
	})

	run("replayed create after pay_by never returns a QR link", func(test *testing.T) {
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		token := strings.Repeat("8", 64)
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic worker buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "c6a00000-0000-4000-8000-000000000008", input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
		// First create reaches Stripe but its response is lost.
		gateway.set("open", "unpaid", nil, nil)
		gateway.createErr = errors.New("response lost")
		if _, problem = service.CreateCustomerCheckout(ctx, shop.Slug, tracking); problem == nil {
			test.Fatal("lost response reported success")
		}
		gateway.createErr = nil
		row := read(order.ID)
		service.Now = func() time.Time { return row.payBy.Add(time.Minute) }
		defer func() { service.Now = nil }()
		result, problem := service.CreateCustomerCheckout(ctx, shop.Slug, tracking)
		if problem != nil {
			test.Fatalf("replay after pay_by: %v", problem)
		}
		if result.URL != "" {
			test.Fatal("replayed create after pay_by handed out the QR link")
		}
	})
	run("fresh create without the provider floor is refused before Stripe", func(test *testing.T) {
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		token := strings.Repeat("9", 64)
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic worker buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "c6a00000-0000-4000-8000-000000000009", input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
		if _, problem = service.BeginCustomerPayment(ctx, shop.Slug, tracking); problem != nil {
			test.Fatal(problem)
		}
		row := read(order.ID)
		// More than a minute after creation, a fresh create can no longer give
		// Stripe its 30-minute minimum before the frozen 31-minute expiry.
		service.Now = func() time.Time { return row.created.Add(2 * time.Minute) }
		defer func() { service.Now = nil }()
		before := gateway.creates
		if _, problem = service.CreateCustomerCheckout(ctx, shop.Slug, tracking); !errors.Is(problem, storefront.ErrConflict) {
			test.Fatalf("fresh create without provider floor: %v", problem)
		}
		if gateway.creates != before {
			test.Fatal("fresh create without the provider floor reached Stripe")
		}
	})
	run("unresolved checking escalates once after the late boundary", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-00000000000a", strings.Repeat("a", 64))
		row := read(order.OrderID)
		gateway.set("", "", errors.New("provider timeout"), errors.New("provider timeout"))
		for _, at := range []time.Duration{16 * time.Minute, 25 * time.Hour, 26 * time.Hour} {
			makeDue(order.OrderID)
			if _, problem := worker(row.created.Add(at)).RunOnce(ctx); problem != nil {
				test.Fatal(problem)
			}
		}
		after := read(order.OrderID)
		if after.state != "CHECKING" || after.released || after.reviewKinds != "CHECKING_UNRESOLVED" {
			test.Fatalf("unresolved checking: %+v", after)
		}
	})
	run("dispatched but unbound create escalates once", func(test *testing.T) {
		quote, problem := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
		if problem != nil {
			test.Fatal(problem)
		}
		token := strings.Repeat("b", 64)
		input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic worker buyer", ContactPhone: "0800000000", AccessToken: token}
		order, problem := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "c6a00000-0000-4000-8000-00000000000b", input, quote)
		if problem != nil {
			test.Fatal(problem)
		}
		tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: token}
		// The create is dispatched but Stripe never answers, so no session is bound.
		gateway.createErr = errors.New("no response")
		failing := &failingCreate{workerGateway: gateway}
		creator := &storefront.Service{Organization: service.Organization, Connect: failing}
		if _, problem = creator.CreateCustomerCheckout(ctx, shop.Slug, tracking); problem == nil {
			test.Fatal("unanswered create reported success")
		}
		gateway.createErr = nil
		row := read(order.ID)
		for _, at := range []time.Duration{time.Minute, 16 * time.Minute} {
			makeDue(order.ID)
			if _, problem = worker(row.payBy.Add(at)).RunOnce(ctx); problem != nil {
				test.Fatal(problem)
			}
		}
		after := read(order.ID)
		if after.state != "REQUESTED" || after.released || after.claim != nil || after.reviewKinds != "PROVIDER_UNREACHABLE" {
			test.Fatalf("dispatched unbound create: %+v", after)
		}
	})
	run("inactive restaurants are still discovered for reconciliation", func(test *testing.T) {
		// The attempt from "dispatched but unbound create" still holds stock.
		// Deactivating the restaurant must not strand its hold or its money.
		// Everything here is rolled back, so the restaurant stays active.
		tx, problem := organizations.Pool.Begin(ctx)
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		if _, problem = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true),set_config('app.user_id','',true)", org); problem != nil {
			test.Fatal(problem)
		}
		if _, problem = tx.Exec(ctx, "UPDATE online_payment_attempts SET next_check_at=now()-interval '1 second',revision=revision+1 WHERE organization_id=$1 AND order_id='c6a00000-0000-4000-8000-00000000000b'", org); problem != nil {
			test.Fatalf("due fixture: %s", pgCode(problem))
		}
		if _, problem = tx.Exec(ctx, "UPDATE organizations SET status='INACTIVE' WHERE id=$1", org); problem != nil {
			test.Fatalf("status fixture: %s", pgCode(problem))
		}
		var due int
		if problem = tx.QueryRow(ctx, "SELECT count(*) FROM online_payment_due(100,false) due WHERE due.organization_id=$1", org).Scan(&due); problem != nil || due == 0 {
			test.Fatalf("inactive restaurant's due attempts not discovered: %d %v", due, problem)
		}
	})
	run("paid event after release with unproven paid time is reviewed at once", func(test *testing.T) {
		order := opened("c6a00000-0000-4000-8000-00000000000c", strings.Repeat("c", 64))
		row := read(order.OrderID)
		makeDue(order.OrderID)
		gateway.set("open", "unpaid", nil, nil)
		if _, problem := worker(row.created.Add(31 * time.Minute)).RunOnce(ctx); problem != nil {
			test.Fatal(problem)
		}
		if released := read(order.OrderID); !released.released {
			test.Fatalf("setup: %+v", released)
		}
		attempt, problem := service.CustomerPayment(ctx, shop.Slug, order)
		if problem != nil {
			test.Fatal(problem)
		}
		gateway.paidAtErr = errors.New("charge unavailable")
		defer func() { gateway.paidAtErr = nil }()
		gateway.set("complete", "paid", nil, nil)
		paid := gateway.session(attempt.Charge(), *attempt.SessionID, "complete", "paid")
		body := connectEvent(test, "evt_releasedunproven", "checkout.session.async_payment_succeeded", fmt.Sprintf("acct_worker%d", part), paid)
		if _, problem = service.AcceptConnectWebhook(ctx, body, "signed", time.Now()); problem != nil {
			test.Fatalf("event: %v", problem)
		}
		if after := read(order.OrderID); !strings.Contains(after.reviewKinds, "PAID_TIME_UNAVAILABLE") {
			test.Fatalf("money after release left unreviewed: %+v", after)
		}
	})
	run("pay window follows the database clock, not the API host", func(test *testing.T) {
		// With no test clock, a fresh create right after the attempt is made
		// must succeed regardless of the API host's clock.
		order := opened("c6a00000-0000-4000-8000-00000000000d", strings.Repeat("d", 64))
		if row := read(order.OrderID); row.state != "OPEN" {
			test.Fatalf("fresh create with database clock: %+v", row)
		}
	})
	run("legacy platform attempts are never selected", func(test *testing.T) {
		gateway.retrieves.Store(0)
		processed, problem := worker(time.Now().Add(48 * time.Hour)).RunOnce(ctx)
		if problem != nil {
			test.Fatal(problem)
		}
		_ = processed
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		var legacyDue int
		if problem = tx.QueryRow(ctx, "SELECT count(*) FROM online_payment_due(100,false) due JOIN online_payment_attempts attempt USING(organization_id,order_id) WHERE attempt.account_id IS NULL").Scan(&legacyDue); problem != nil || legacyDue != 0 {
			test.Fatalf("legacy attempts discovered: %d %v", legacyDue, problem)
		}
	})
}

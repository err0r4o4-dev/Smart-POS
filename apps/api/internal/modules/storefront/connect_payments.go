package storefront

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"smartpos/api/internal/platform/stripe"
)

const (
	readyPromptPayAccount = `FROM restaurant_payment_accounts account
	 JOIN restaurant_profiles profile ON profile.organization_id=account.organization_id
	 WHERE account.organization_id=$1 AND account.livemode=$2 AND account.disconnected_at IS NULL
	 AND account.charges_enabled AND account.payouts_enabled AND account.details_submitted AND account.promptpay_status='active'
	 AND profile.promptpay_enabled`

	// connectProviderWindow is the frozen Stripe Checkout expiry: Stripe's
	// 30-minute minimum plus one minute of dispatch margin (spec 2026-12-04).
	connectProviderWindow = 31 * time.Minute
	// connectFirstCheck is the first B03 reconciliation query.
	connectFirstCheck = time.Minute
)

// beginConnectedPayment freezes a new attempt to the restaurant's ready
// connected account in the order transaction. Existing attempts are returned
// unchanged with their original binding, even if the restaurant later
// disconnected; new attempts require a ready, connected, PromptPay-enabled
// account in the platform's mode.
func (service *Service) beginConnectedPayment(ctx context.Context, slug string, input TrackingInput) (PaymentAttempt, error) {
	tx, org, err := service.trackingPaymentTx(ctx, slug, input)
	if err != nil {
		return PaymentAttempt{}, err
	}
	defer tx.Rollback(ctx)
	attempt, err := readPayment(ctx, tx, org, input.OrderID)
	if err == nil {
		if err = tx.Commit(ctx); err != nil {
			return PaymentAttempt{}, paymentError(err)
		}
		return attempt, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return PaymentAttempt{}, err
	}
	live := service.Connect.Live()
	var account string
	err = tx.QueryRow(ctx, "SELECT account.account_id "+readyPromptPayAccount+" FOR SHARE OF account", org, live).Scan(&account)
	if errors.Is(err, pgx.ErrNoRows) {
		return PaymentAttempt{}, ErrPaymentsUnavailable
	}
	if err != nil {
		return PaymentAttempt{}, paymentError(err)
	}
	// pay_by and the provider expiry are frozen from the same database clock;
	// an order hold shorter than the provider window cannot take payment.
	attempt, err = scanPayment(tx.QueryRow(ctx, `INSERT INTO online_payment_attempts(organization_id,order_id,slug,amount_minor,expires_at,account_id,livemode,pay_by,next_check_at)
	 SELECT doc.organization_id,doc.id,shop.slug,(doc.estimated_total*100)::bigint,
	  date_trunc('second',now())+$3::interval,$4,$5,date_trunc('second',now())+$6::interval,date_trunc('second',now())+$7::interval
	 FROM online_orders doc JOIN storefronts shop ON shop.organization_id=doc.organization_id
	 WHERE doc.organization_id=$1 AND doc.id=$2 AND doc.stock_reserved AND doc.cart_id IS NULL
	 AND doc.status IN ('PENDING','PREPARING','READY') AND doc.expires_at>=date_trunc('second',now())+$3::interval
	 AND shop.published AND shop.accepting_orders RETURNING `+paymentColumns,
		org, input.OrderID, connectProviderWindow.String(), account, live, paymentQRLifetime.String(), connectFirstCheck.String()))
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return PaymentAttempt{}, ErrConflict
		}
		return PaymentAttempt{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return PaymentAttempt{}, paymentError(err)
	}
	return attempt, nil
}

// createConnectedCheckout dispatches the Stripe session for a connected
// attempt. The dispatch fingerprint (bound to the account) is recorded before
// the provider call so a retry replays the same request.
func (service *Service) createConnectedCheckout(ctx context.Context, slug string, input TrackingInput) (CustomerCheckout, error) {
	attempt, err := service.prepareConnectedDispatch(ctx, slug, input)
	if err != nil {
		return CustomerCheckout{}, service.logCheckoutFailure(ctx, "prepare_connected_dispatch", err)
	}
	if attempt.SessionID != nil {
		return service.recoverConnectedCheckout(ctx, slug, input, attempt)
	}
	network, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	session, err := service.Connect.CreateConnectedCheckout(network, attempt.Charge())
	if err != nil {
		service.logCheckoutFailure(ctx, "create_connected_session", err)
		return CustomerCheckout{}, paymentError(err)
	}
	result, err := service.recordCustomerObservation(ctx, slug, input, session, "CREATE_RESPONSE")
	if err != nil {
		return result, service.logCheckoutFailure(ctx, "record_connected_observation", err)
	}
	return service.withinPayBy(ctx, result, attempt)
}

// withinPayBy withholds the QR link once the 15-minute pay window is over, on
// every connected path (create, idempotent replay and recovery). It fails
// closed: if the clock cannot be read, no link is handed out.
func (service *Service) withinPayBy(ctx context.Context, result CustomerCheckout, attempt PaymentAttempt) (CustomerCheckout, error) {
	if attempt.PayBy == nil || result.URL == "" {
		return result, nil
	}
	now, err := service.dbNow(ctx, service.Organization.Pool)
	if err != nil {
		result.URL = ""
		return result, paymentError(err)
	}
	if !now.Before(*attempt.PayBy) {
		result.URL = ""
	}
	return result, nil
}

func (service *Service) prepareConnectedDispatch(ctx context.Context, slug string, input TrackingInput) (PaymentAttempt, error) {
	tx, org, err := service.trackingPaymentTx(ctx, slug, input)
	if err != nil {
		return PaymentAttempt{}, err
	}
	defer tx.Rollback(ctx)
	attempt, err := readPayment(ctx, tx, org, input.OrderID)
	if err != nil {
		return PaymentAttempt{}, err
	}
	if !attempt.Connected() || attempt.LiveMode != service.Connect.Live() {
		return PaymentAttempt{}, ErrConflict
	}
	if attempt.SessionID != nil {
		return attempt, paymentError(tx.Commit(ctx))
	}
	fingerprint, err := service.Connect.CustomerRequestFingerprint(attempt.Charge())
	if err != nil {
		return PaymentAttempt{}, paymentError(err)
	}
	var previous string
	err = tx.QueryRow(ctx, "SELECT request_fingerprint FROM online_payment_dispatches WHERE organization_id=$1 AND order_id=$2", org, input.OrderID).Scan(&previous)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		// A first (non-replay) create must give Stripe its 30-minute minimum
		// before the frozen expiry (database clock, like expires_at); otherwise
		// Stripe rejects it. The worker closes the attempt as NOT_CREATED after
		// pay_by and the customer reorders from the same cart.
		now, problem := service.dbNow(ctx, tx)
		if problem != nil {
			return PaymentAttempt{}, paymentError(problem)
		}
		if !now.Add(30*time.Minute + 30*time.Second).Before(attempt.ExpiresAt) {
			return PaymentAttempt{}, ErrConflict
		}
		// The dispatch guard re-checks eligibility, the 30-minute provider floor and pay_by.
		if _, err = tx.Exec(ctx, "INSERT INTO online_payment_dispatches(organization_id,order_id,request_fingerprint) VALUES($1,$2,$3)", org, input.OrderID, fingerprint); err != nil {
			return PaymentAttempt{}, paymentError(err)
		}
	case err != nil:
		return PaymentAttempt{}, paymentError(err)
	case previous != fingerprint:
		return PaymentAttempt{}, ErrConflict
	}
	return attempt, paymentError(tx.Commit(ctx))
}

func (service *Service) recoverConnectedCheckout(ctx context.Context, slug string, input TrackingInput, attempt PaymentAttempt) (CustomerCheckout, error) {
	if attempt.SessionID == nil {
		return CustomerCheckout{}, ErrConflict
	}
	network, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	session, err := service.Connect.RetrieveConnectedCheckout(network, attempt.Charge(), *attempt.SessionID)
	if err != nil {
		return CustomerCheckout{}, paymentError(err)
	}
	result, err := service.recordCustomerObservation(ctx, slug, input, session, "RETRIEVE")
	if err != nil {
		return CustomerCheckout{}, err
	}
	// After pay_by the QR window is over: never hand out the old URL again.
	return service.withinPayBy(ctx, result, attempt)
}

// AcceptConnectWebhook applies a verified Connect event. Checkout events are
// resolved through the persisted account binding (never the payload alone)
// and must match the frozen attempt; paid results also need the provider's
// paid time before they are marked PAID.
func (service *Service) AcceptConnectWebhook(ctx context.Context, body []byte, signature string, now time.Time) (PaymentAcceptance, error) {
	if !service.connectEnabled() {
		return PaymentAcceptance{}, stripe.ErrUnavailable
	}
	event, err := service.Connect.VerifyConnectEvent(body, signature, now)
	if errors.Is(err, stripe.ErrNotFound) {
		return PaymentAcceptance{}, ErrEventIgnored
	}
	if err != nil {
		return PaymentAcceptance{}, paymentError(err)
	}
	switch event.Type {
	case "account.updated":
		if service.Accounts == nil || event.AccountObject == nil {
			return PaymentAcceptance{}, ErrEventIgnored
		}
		return PaymentAcceptance{}, ignoreUnbound(connectAccountError(service.Accounts.ApplyPaymentAccountObservation(ctx, *event.AccountObject)))
	case "account.application.deauthorized":
		if service.Accounts == nil {
			return PaymentAcceptance{}, ErrEventIgnored
		}
		return PaymentAcceptance{}, ignoreUnbound(connectAccountError(service.Accounts.DisconnectPaymentAccount(ctx, event.Account)))
	case "refund.updated", "refund.failed":
		return PaymentAcceptance{}, service.acceptConnectRefundEvent(ctx, event)
	}
	return service.acceptConnectCheckoutEvent(ctx, event)
}

// pgReason returns only the constraint or SQLSTATE label of a database error,
// never row data, for operational logs.
func pgReason(err error) string {
	var problem *pgconn.PgError
	if errors.As(err, &problem) {
		if problem.ConstraintName != "" {
			return problem.Code + ":" + problem.ConstraintName
		}
		return problem.Code
	}
	for _, known := range []error{ErrConflict, ErrNotFound, ErrInput, ErrRetryLater, ErrPaymentsUnavailable, stripe.ErrUnavailable, stripe.ErrConflict, stripe.ErrInput, stripe.ErrNotFound, context.DeadlineExceeded, context.Canceled} {
		if errors.Is(err, known) {
			return known.Error()
		}
	}
	return "non_database"
}

// reviewReleasedPayment records, once, that Stripe reported money for an
// attempt whose hold is already released while its paid time is unproven.
func (service *Service) reviewReleasedPayment(ctx context.Context, org, order string, session stripe.CustomerSession) error {
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	attempt, err := readPayment(ctx, tx, org, order)
	if err != nil {
		return err
	}
	var released bool
	if err = tx.QueryRow(ctx, "SELECT stock_hold_released FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, order).Scan(&released); err != nil {
		return paymentError(err)
	}
	if !released || attempt.State == "PAID" {
		return nil
	}
	if err = insertReview(ctx, tx, attempt, "PAID_TIME_UNAVAILABLE", "provider reported paid after the hold was released; paid time not yet verifiable", session.ID, session.PaymentIntent); err != nil {
		return err
	}
	return paymentError(tx.Commit(ctx))
}

// ignoreUnbound acknowledges events for accounts no restaurant is bound to, so
// Stripe does not keep redelivering them and disable the Connect endpoint.
func ignoreUnbound(err error) error {
	if errors.Is(err, ErrNotFound) {
		return ErrEventIgnored
	}
	return err
}

func connectAccountError(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, ErrNotFound) || errors.Is(err, stripe.ErrNotFound) || err.Error() == "restaurant resource not found" {
		return ErrNotFound
	}
	return paymentError(err)
}

func (service *Service) acceptConnectCheckoutEvent(ctx context.Context, event stripe.ConnectEvent) (PaymentAcceptance, error) {
	session := event.Session
	if session.Metadata["smartpos_purpose"] != stripe.CustomerPurpose {
		// Standard accounts also take their own payments (Payment Links,
		// Dashboard). Those are not SmartPOS orders: acknowledge and ignore.
		return PaymentAcceptance{}, ErrEventIgnored
	}
	org, order := session.Metadata["organization_id"], session.Metadata["order_id"]
	if !uuidPattern.MatchString(org) || !uuidPattern.MatchString(order) {
		return PaymentAcceptance{}, ErrNotFound
	}
	outcome := "PROCESSING"
	switch event.Type {
	case "checkout.session.expired":
		if session.Status != "expired" || session.PaymentStatus != "unpaid" {
			return PaymentAcceptance{}, ErrConflict
		}
		outcome = "EXPIRED"
	case "checkout.session.completed", "checkout.session.async_payment_succeeded":
		if session.Status != "complete" {
			return PaymentAcceptance{}, ErrConflict
		}
		if session.PaymentStatus == "paid" {
			outcome = "PAID"
		}
	case "checkout.session.async_payment_failed":
		// Not terminal: the session stays complete-unpaid; reconciliation decides.
	default:
		return PaymentAcceptance{}, ErrEventIgnored
	}
	// The binding is authoritative: an event from any other connected account
	// cannot touch this tenant's attempt.
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return PaymentAcceptance{}, err
	}
	attempt, err := readPayment(ctx, tx, org, order)
	tx.Rollback(ctx)
	if err != nil {
		return PaymentAcceptance{}, err
	}
	if !attempt.Connected() || *attempt.AccountID != event.Account || attempt.LiveMode != event.LiveMode {
		return PaymentAcceptance{}, ErrNotFound
	}
	if attempt.SessionID == nil {
		return PaymentAcceptance{}, ErrRetryLater
	}
	if err = session.Validate(attempt.Charge(), *attempt.SessionID); err != nil {
		return PaymentAcceptance{}, paymentError(err)
	}
	var paidAt *time.Time
	if outcome == "PAID" {
		network, cancel := context.WithTimeout(ctx, 10*time.Second)
		at, problem := service.Connect.PaidAt(network, attempt.Charge(), session.PaymentIntent)
		cancel()
		if problem != nil {
			// Paid time unproven: keep the evidence non-terminal for reconciliation.
			outcome = "PROCESSING"
			// The worker never revisits a released hold, so money reported
			// after release must reach a person now, not on a later pass.
			if err = service.reviewReleasedPayment(ctx, org, order, session); err != nil {
				return PaymentAcceptance{}, err
			}
			if event.Type == "checkout.session.async_payment_succeeded" {
				// The inbox only stores this event type as PAID. Acknowledge it
				// without evidence so Stripe does not redeliver in a loop; the
				// worker retrieves the session and proves the paid time.
				return PaymentAcceptance{Attempt: attempt}, nil
			}
		} else {
			paidAt = &at
		}
	}
	return service.recordConnectEvent(ctx, org, order, event, outcome, paidAt)
}

func (service *Service) recordConnectEvent(ctx context.Context, org, order string, event stripe.ConnectEvent, outcome string, paidAt *time.Time) (PaymentAcceptance, error) {
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return PaymentAcceptance{}, err
	}
	defer tx.Rollback(ctx)
	attempt, err := readPayment(ctx, tx, org, order)
	if err != nil {
		return PaymentAcceptance{}, err
	}
	session := event.Session
	if attempt.SessionID == nil || *attempt.SessionID != session.ID || attempt.AccountID == nil || *attempt.AccountID != event.Account {
		return PaymentAcceptance{}, ErrConflict
	}
	var intent *string
	if outcome == "PAID" {
		intent = &session.PaymentIntent
	}
	fingerprint := digest(struct {
		ID, Type, Account, Organization, Order, Session, Outcome, Currency string
		Intent                                                             *string
		Amount, Expires, Created                                           int64
	}{event.ID, event.Type, event.Account, org, order, session.ID, outcome, session.Currency, intent, session.AmountMinor, session.ExpiresAt, event.Created})
	var previous string
	err = tx.QueryRow(ctx, "SELECT fingerprint FROM online_payment_inbox WHERE event_id=$1", event.ID).Scan(&previous)
	if err == nil {
		if previous != fingerprint {
			return PaymentAcceptance{}, ErrConflict
		}
		return PaymentAcceptance{Attempt: attempt, Duplicate: true}, paymentError(tx.Commit(ctx))
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return PaymentAcceptance{}, paymentError(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO online_payment_inbox(event_id,organization_id,order_id,event_type,session_id,outcome,payment_intent,amount_minor,currency,expires_at,event_created_at,fingerprint,account_id)
	 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, event.ID, org, order, event.Type, session.ID, outcome, intent, session.AmountMinor, session.Currency,
		attempt.ExpiresAt, time.Unix(event.Created, 0), fingerprint, event.Account); err != nil {
		if service.CheckoutLogger != nil {
			service.CheckoutLogger.WarnContext(ctx, "connect_inbox_rejected", "event_id", event.ID, "outcome", outcome, "reason", pgReason(err))
		}
		return PaymentAcceptance{}, paymentError(err)
	}
	if outcome != "PAID" && outcome != "EXPIRED" {
		return PaymentAcceptance{Attempt: attempt}, paymentError(tx.Commit(ctx))
	}
	if outcome == "EXPIRED" {
		// Expiry alone never releases a connected hold; the worker queries Stripe first (B03).
		return PaymentAcceptance{Attempt: attempt}, paymentError(tx.Commit(ctx))
	}
	if attempt.State != "PAID" {
		// Same review rules as the worker: money confirmed after the hold was
		// released, or more than 24 hours after pay_by, needs a person.
		var released bool
		if err = tx.QueryRow(ctx, "SELECT stock_hold_released FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, order).Scan(&released); err != nil {
			return PaymentAcceptance{}, paymentError(err)
		}
		if released {
			err = insertReview(ctx, tx, attempt, "PAID_AFTER_RELEASE", "provider confirmed payment after the stock hold was released", session.ID, session.PaymentIntent)
		} else if attempt.PayBy != nil && paidAt != nil && PaymentConfirmedLate(*attempt.PayBy, *paidAt) {
			err = insertReview(ctx, tx, attempt, "PAID_LATE", "provider confirmed payment more than 24 hours after pay_by", session.ID, session.PaymentIntent)
		}
		if err != nil {
			return PaymentAcceptance{}, err
		}
	}
	attempt, err = scanPayment(tx.QueryRow(ctx, `UPDATE online_payment_attempts SET state='PAID',payment_intent=$3,provider_paid_at=$4,revision=revision+1,updated_at=now()
	 WHERE organization_id=$1 AND order_id=$2 RETURNING `+paymentColumns, org, order, session.PaymentIntent, paidAt))
	if err != nil {
		return PaymentAcceptance{}, err
	}
	return PaymentAcceptance{Attempt: attempt}, paymentError(tx.Commit(ctx))
}

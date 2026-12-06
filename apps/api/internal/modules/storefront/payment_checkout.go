package storefront

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/platform/httpx"
	"smartpos/api/internal/platform/stripe"
)

type CustomerCheckout struct {
	Attempt PaymentAttempt
	URL     string
}

func (service *Service) CreateCustomerCheckout(ctx context.Context, slug string, input TrackingInput) (CustomerCheckout, error) {
	if service.connectEnabled() {
		// Once Connect is configured no new order falls back to the platform account.
		if _, err := service.BeginCustomerPayment(ctx, slug, input); err != nil {
			return CustomerCheckout{}, service.logCheckoutFailure(ctx, "begin_payment", err)
		}
		result, err := service.createConnectedCheckout(ctx, slug, input)
		return result, service.logCheckoutFailure(ctx, "connected_checkout", err)
	}
	if service.CustomerPayments == nil || !service.CustomerPayments.Enabled() {
		return CustomerCheckout{}, service.logCheckoutFailure(ctx, "configuration", stripe.ErrUnavailable)
	}
	if _, err := service.BeginCustomerPayment(ctx, slug, input); err != nil {
		return CustomerCheckout{}, service.logCheckoutFailure(ctx, "begin_payment", err)
	}
	attempt, charge, err := service.prepareCustomerDispatch(ctx, slug, input)
	if err != nil {
		return CustomerCheckout{}, service.logCheckoutFailure(ctx, "prepare_dispatch", err)
	}
	if attempt.SessionID != nil {
		result, err := service.RecoverCustomerCheckout(ctx, slug, input)
		return result, service.logCheckoutFailure(ctx, "recover_session", err)
	}
	network, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	session, err := service.CustomerPayments.CreateCustomerCheckout(network, charge)
	if err != nil {
		service.logCheckoutFailure(ctx, "create_session", err)
		return CustomerCheckout{}, paymentError(err)
	}
	result, err := service.recordCustomerObservation(ctx, slug, input, session, "CREATE_RESPONSE")
	return result, service.logCheckoutFailure(ctx, "record_observation", err)
}

func (service *Service) logCheckoutFailure(ctx context.Context, stage string, err error) error {
	if err == nil || service.CheckoutLogger == nil {
		return err
	}
	reason, status := stripe.CustomerCheckoutDiagnostic(err)
	if reason == "" && (errors.Is(err, ErrNotFound) || errors.Is(err, ErrInput)) {
		return err
	}
	fields := []any{"request_id", httpx.RequestID(ctx), "stage", stage}
	if reason != "" {
		fields = append(fields, "reason", reason)
	}
	if status != 0 {
		fields = append(fields, "provider_status", status)
	}
	service.CheckoutLogger.WarnContext(ctx, "customer_checkout_failed", fields...)
	return err
}

func (service *Service) RecoverCustomerCheckout(ctx context.Context, slug string, input TrackingInput) (CustomerCheckout, error) {
	attempt, err := service.CustomerPayment(ctx, slug, input)
	if err != nil {
		return CustomerCheckout{}, err
	}
	// The adapter follows the attempt's persisted binding, not current setup.
	if attempt.Connected() {
		if !service.connectEnabled() || attempt.LiveMode != service.Connect.Live() {
			return CustomerCheckout{}, stripe.ErrUnavailable
		}
		return service.recoverConnectedCheckout(ctx, slug, input, attempt)
	}
	if service.CustomerPayments == nil {
		return CustomerCheckout{}, stripe.ErrUnavailable
	}
	if attempt.SessionID == nil {
		return CustomerCheckout{}, ErrConflict
	}
	if err = service.checkCustomerDispatchIdentity(ctx, slug, input, attempt.Charge()); err != nil {
		return CustomerCheckout{}, err
	}
	network, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	session, err := service.CustomerPayments.RetrieveCustomerCheckout(network, attempt.Charge(), *attempt.SessionID)
	if err != nil {
		return CustomerCheckout{}, paymentError(err)
	}
	return service.recordCustomerObservation(ctx, slug, input, session, "RETRIEVE")
}

func (service *Service) prepareCustomerDispatch(ctx context.Context, slug string, input TrackingInput) (PaymentAttempt, stripe.CustomerCharge, error) {
	tx, org, err := service.trackingPaymentTx(ctx, slug, input)
	if err != nil {
		return PaymentAttempt{}, stripe.CustomerCharge{}, err
	}
	defer tx.Rollback(ctx)
	attempt, err := readPayment(ctx, tx, org, input.OrderID)
	if err != nil {
		return PaymentAttempt{}, stripe.CustomerCharge{}, err
	}
	charge := attempt.Charge()
	if attempt.SessionID != nil {
		return attempt, charge, paymentError(tx.Commit(ctx))
	}
	fingerprint, err := service.CustomerPayments.CustomerRequestFingerprint(charge)
	if err != nil {
		return PaymentAttempt{}, stripe.CustomerCharge{}, paymentError(err)
	}
	var previous string
	var withinRetention bool
	err = tx.QueryRow(ctx, `SELECT request_fingerprint,created_at<=statement_timestamp() AND created_at>statement_timestamp()-interval '23 hours'
 FROM online_payment_dispatches WHERE organization_id=$1 AND order_id=$2`, org, input.OrderID).Scan(&previous, &withinRetention)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return PaymentAttempt{}, stripe.CustomerCharge{}, paymentError(err)
	}
	missing := errors.Is(err, pgx.ErrNoRows)
	if !missing {
		if !withinRetention {
			return PaymentAttempt{}, stripe.CustomerCharge{}, ErrConflict
		}
		if previous != fingerprint {
			charge, err = service.matchCustomerDispatch(charge, previous)
			if err != nil {
				return PaymentAttempt{}, stripe.CustomerCharge{}, err
			}
		}
	}
	var eligible bool
	err = tx.QueryRow(ctx, `SELECT attempt.state='REQUESTED' AND NOT attempt.stock_hold_released
 AND attempt.expires_at>statement_timestamp()+interval '31 minutes' AND attempt.expires_at<=statement_timestamp()+interval '24 hours'
 AND doc.status IN ('PENDING','PREPARING','READY') AND doc.cart_id IS NULL AND shop.published AND shop.accepting_orders
 AND (shop.slug=attempt.slug OR EXISTS(SELECT 1 FROM storefront_slug_aliases alias WHERE alias.organization_id=shop.organization_id AND alias.slug=attempt.slug))
 FROM online_payment_attempts attempt JOIN online_orders doc ON doc.organization_id=attempt.organization_id AND doc.id=attempt.order_id
 JOIN storefronts shop ON shop.organization_id=attempt.organization_id WHERE attempt.organization_id=$1 AND attempt.order_id=$2`, org, input.OrderID).Scan(&eligible)
	if err != nil {
		return PaymentAttempt{}, stripe.CustomerCharge{}, paymentError(err)
	}
	if !eligible {
		return PaymentAttempt{}, stripe.CustomerCharge{}, ErrConflict
	}
	if missing {
		if _, err = tx.Exec(ctx, "INSERT INTO online_payment_dispatches(organization_id,order_id,request_fingerprint) VALUES($1,$2,$3)", org, input.OrderID, fingerprint); err != nil {
			return PaymentAttempt{}, stripe.CustomerCharge{}, paymentError(err)
		}
	}
	return attempt, charge, paymentError(tx.Commit(ctx))
}

func (service *Service) checkCustomerDispatchIdentity(ctx context.Context, slug string, input TrackingInput, charge stripe.CustomerCharge) error {
	tx, org, err := service.trackingPaymentTx(ctx, slug, input)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var previous string
	err = tx.QueryRow(ctx, "SELECT request_fingerprint FROM online_payment_dispatches WHERE organization_id=$1 AND order_id=$2", org, input.OrderID).Scan(&previous)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return paymentError(err)
	}
	_, err = service.matchCustomerDispatch(charge, previous)
	return err
}

func (service *Service) matchCustomerDispatch(charge stripe.CustomerCharge, previous string) (stripe.CustomerCharge, error) {
	// A retry must use the exact form recorded before the provider call, including older card-only dispatches.
	for _, legacy := range []bool{false, true} {
		charge.LegacyCardOnly = legacy
		fingerprint, err := service.CustomerPayments.CustomerRequestFingerprint(charge)
		if err != nil {
			return stripe.CustomerCharge{}, paymentError(err)
		}
		if previous == fingerprint {
			return charge, nil
		}
	}
	return stripe.CustomerCharge{}, ErrConflict
}

func (service *Service) recordCustomerObservation(ctx context.Context, slug string, input TrackingInput, session stripe.CustomerSession, source string) (CustomerCheckout, error) {
	tx, org, err := service.trackingPaymentTx(ctx, slug, input)
	if err != nil {
		return CustomerCheckout{}, err
	}
	defer tx.Rollback(ctx)
	attempt, err := readPayment(ctx, tx, org, input.OrderID)
	if err != nil {
		return CustomerCheckout{}, err
	}
	attempt, _, err = storeCustomerObservation(ctx, tx, attempt, session, source)
	if err != nil {
		return CustomerCheckout{}, err
	}
	var redirectable bool
	if err = tx.QueryRow(ctx, "SELECT state='OPEN' AND NOT stock_hold_released AND expires_at>statement_timestamp() FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, input.OrderID).Scan(&redirectable); err != nil {
		return CustomerCheckout{}, paymentError(err)
	}
	if err = tx.Commit(ctx); err != nil {
		return CustomerCheckout{}, paymentError(err)
	}
	result := CustomerCheckout{Attempt: attempt}
	if redirectable && session.Status == "open" {
		result.URL = session.URL
	}
	return result, nil
}

func storeCustomerObservation(ctx context.Context, tx pgx.Tx, attempt PaymentAttempt, session stripe.CustomerSession, source string) (PaymentAttempt, string, error) {
	fingerprint, outcome, err := insertCustomerObservation(ctx, tx, attempt, session, source)
	if err != nil {
		return PaymentAttempt{}, "", err
	}
	observation, err := readCustomerObservation(ctx, tx, attempt, source, fingerprint)
	if err != nil {
		return PaymentAttempt{}, "", err
	}
	attempt, err = observePayment(ctx, tx, attempt, session, outcome)
	if err != nil {
		return PaymentAttempt{}, "", err
	}
	return attempt, observation, nil
}

func insertCustomerObservation(ctx context.Context, tx pgx.Tx, attempt PaymentAttempt, session stripe.CustomerSession, source string) (string, string, error) {
	expected := ""
	if attempt.SessionID != nil {
		expected = *attempt.SessionID
	}
	if err := session.Validate(attempt.Charge(), expected); err != nil {
		return "", "", paymentError(err)
	}
	outcome := "PROCESSING"
	if session.Status == "open" {
		outcome = "OPEN"
	} else if source == "RETRIEVE" {
		if session.PaymentStatus == "paid" {
			outcome = "PAID"
		} else if session.Status == "expired" {
			outcome = "EXPIRED"
		}
	}
	var intent *string
	if session.PaymentStatus == "paid" {
		intent = &session.PaymentIntent
	}
	fingerprint := digest(struct {
		Session, Status, PaymentStatus, Outcome, Currency string
		Amount, Expires                                   int64
		Intent                                            *string
	}{session.ID, session.Status, session.PaymentStatus, outcome, session.Currency, session.AmountMinor, session.ExpiresAt, intent})
	// Connected evidence carries the attempt's account binding; the history
	// guard only accepts terminal evidence from the same connected account.
	_, err := tx.Exec(ctx, `INSERT INTO online_payment_observations(organization_id,order_id,source,session_id,provider_status,provider_payment_status,outcome,payment_intent,amount_minor,currency,expires_at,fingerprint,account_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(organization_id,order_id,source,fingerprint) DO NOTHING`, attempt.OrganizationID, attempt.OrderID, source, session.ID, session.Status, session.PaymentStatus, outcome, intent, session.AmountMinor, session.Currency, attempt.ExpiresAt, fingerprint, attempt.AccountID)
	if err != nil {
		return "", "", paymentError(err)
	}
	return fingerprint, outcome, nil
}

func readCustomerObservation(ctx context.Context, tx pgx.Tx, attempt PaymentAttempt, source, fingerprint string) (string, error) {
	var observation string
	err := tx.QueryRow(ctx, "SELECT id::text FROM online_payment_observations WHERE organization_id=$1 AND order_id=$2 AND source=$3 AND fingerprint=$4", attempt.OrganizationID, attempt.OrderID, source, fingerprint).Scan(&observation)
	return observation, paymentError(err)
}

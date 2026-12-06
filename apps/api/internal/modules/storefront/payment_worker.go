package storefront

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/platform/stripe"
)

// claimLease bounds how long one worker may hold a claimed attempt. It covers
// up to three provider calls at CallTimeout plus database work.
const claimLease = 2 * time.Minute

// PaymentWorker reconciles connected PromptPay attempts on the B03 schedule:
// it expires sessions at pay_by, keeps holds while the provider result is
// unknown, and releases a hold only after Stripe confirms expired and unpaid
// at or after the frozen provider expiry.
type PaymentWorker struct {
	Service     *Service
	Logger      *slog.Logger
	Interval    time.Duration
	Batch       int
	CallTimeout time.Duration
	Now         func() time.Time
}

func (worker *PaymentWorker) withDefaults() *PaymentWorker {
	copy := *worker
	if copy.Interval <= 0 {
		copy.Interval = 15 * time.Second
	}
	if copy.Batch <= 0 {
		copy.Batch = 20
	}
	if copy.CallTimeout <= 0 {
		copy.CallTimeout = 10 * time.Second
	}
	if copy.Now == nil {
		copy.Now = time.Now
	}
	return &copy
}

// Run reconciles until ctx is cancelled. Errors are logged by identifier only.
func (worker *PaymentWorker) Run(ctx context.Context) {
	configured := worker.withDefaults()
	ticker := time.NewTicker(configured.Interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, err := configured.RunOnce(ctx); err != nil && configured.Logger != nil && ctx.Err() == nil {
				configured.Logger.WarnContext(ctx, "payment_reconciliation_failed", "reason", pgReason(err))
			}
		}
	}
}

// RunOnce claims and reconciles up to Batch due attempts, one at a time.
func (worker *PaymentWorker) RunOnce(ctx context.Context) (int, error) {
	configured := worker.withDefaults()
	service := configured.Service
	if service == nil || !service.connectEnabled() || service.Organization == nil || service.Organization.Pool == nil {
		return 0, nil
	}
	due, err := service.duePaymentAttempts(ctx, configured.Batch)
	if err != nil {
		return 0, err
	}
	processed := 0
	for _, reference := range due {
		if ctx.Err() != nil {
			return processed, ctx.Err()
		}
		attempt, token, claimed, err := service.claimPaymentAttempt(ctx, reference.org, reference.order)
		if err != nil || !claimed {
			continue
		}
		calls, cancel := context.WithTimeout(ctx, 3*configured.CallTimeout)
		err = service.reconcileClaimed(calls, attempt, token, configured.Now())
		cancel()
		if err != nil && configured.Logger != nil {
			configured.Logger.WarnContext(ctx, "payment_reconciliation_attempt_failed", "organization_id", reference.org, "order_id", reference.order, "reason", pgReason(err))
		}
		processed++
	}
	return processed, nil
}

type dueReference struct{ org, order string }

// duePaymentAttempts returns identifiers only; every read and write after this
// runs in a transaction scoped to the attempt's own organization.
func (service *Service) duePaymentAttempts(ctx context.Context, limit int) ([]dueReference, error) {
	rows, err := service.Organization.Pool.Query(ctx, "SELECT organization_id::text,order_id::text FROM online_payment_due($1,$2)", limit, service.Connect.Live())
	if err != nil {
		return nil, dbError(err)
	}
	defer rows.Close()
	var due []dueReference
	for rows.Next() {
		var reference dueReference
		if err = rows.Scan(&reference.org, &reference.order); err != nil {
			return nil, err
		}
		if service.resolvedOrganizationAllowed(&reference.org) {
			due = append(due, reference)
		}
	}
	return due, rows.Err()
}

// claimPaymentAttempt takes a short lease with a fencing token and commits
// before any provider call. A crashed worker's lease simply expires.
func (service *Service) claimPaymentAttempt(ctx context.Context, org, order string) (PaymentAttempt, string, bool, error) {
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return PaymentAttempt{}, "", false, err
	}
	defer tx.Rollback(ctx)
	var token string
	attempt, err := scanPayment(tx.QueryRow(ctx, `UPDATE online_payment_attempts SET claim_token=gen_random_uuid(),claim_until=statement_timestamp()+$3::interval,revision=revision+1
	 WHERE organization_id=$1 AND order_id=$2 AND account_id IS NOT NULL AND NOT stock_hold_released
	 AND state IN ('REQUESTED','OPEN','PROCESSING','CHECKING') AND next_check_at<=statement_timestamp()
	 AND (claim_until IS NULL OR claim_until<statement_timestamp())
	 RETURNING `+paymentColumns, org, order, claimLease.String()))
	if errors.Is(err, ErrNotFound) {
		return PaymentAttempt{}, "", false, nil
	}
	if err != nil {
		return PaymentAttempt{}, "", false, err
	}
	if err = tx.QueryRow(ctx, "SELECT claim_token::text FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, order).Scan(&token); err != nil {
		return PaymentAttempt{}, "", false, dbError(err)
	}
	return attempt, token, true, paymentError(tx.Commit(ctx))
}

type reconcileInput struct {
	State           string
	Now             time.Time
	PayBy           time.Time
	ProviderExpires time.Time
	Status          string
	PaymentStatus   string
	ProviderErr     error
}

type reconcileDecision struct {
	State         string
	RequestExpire bool
	Terminal      bool
}

// reconcileOutcome is the pure B03 decision for one provider read. Paid is
// terminal. Unpaid-expired is terminal only once Stripe's own expiry has
// passed; before that, and whenever the provider is unknown after pay_by,
// the attempt stays CHECKING and keeps its hold.
func reconcileOutcome(input reconcileInput) reconcileDecision {
	afterPayBy := !input.Now.Before(input.PayBy)
	if input.ProviderErr != nil {
		if afterPayBy {
			return reconcileDecision{State: "CHECKING"}
		}
		return reconcileDecision{State: input.State}
	}
	switch {
	case input.PaymentStatus == "paid" && input.Status == "complete":
		return reconcileDecision{State: "PAID", Terminal: true}
	case input.Status == "expired" && input.PaymentStatus == "unpaid" && !input.Now.Before(input.ProviderExpires):
		return reconcileDecision{State: "EXPIRED", Terminal: true}
	case input.Status == "open" && !afterPayBy:
		return reconcileDecision{State: input.State}
	case input.Status == "open":
		return reconcileDecision{State: "CHECKING", RequestExpire: true}
	default:
		if afterPayBy {
			return reconcileDecision{State: "CHECKING"}
		}
		return reconcileDecision{State: input.State}
	}
}

// ReconcileConnectedAttempt claims one attempt now (if not leased) and runs a
// reconciliation pass. Exposed for operational recovery and tests.
func (service *Service) ReconcileConnectedAttempt(ctx context.Context, org, order string, now time.Time) error {
	if !service.connectEnabled() {
		return stripe.ErrUnavailable
	}
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "UPDATE online_payment_attempts SET next_check_at=statement_timestamp(),revision=revision+1 WHERE organization_id=$1 AND order_id=$2 AND account_id IS NOT NULL", org, order)
	if err == nil {
		err = tx.Commit(ctx)
	}
	tx.Rollback(ctx)
	if err != nil {
		return paymentError(err)
	}
	attempt, token, claimed, err := service.claimPaymentAttempt(ctx, org, order)
	if err != nil {
		return err
	}
	if !claimed {
		return service.reconcileReleased(ctx, org, order, now)
	}
	return service.reconcileClaimed(ctx, attempt, token, now)
}

// reconcileReleased handles a terminal-unpaid attempt whose hold is already
// released: a later verified payment is recorded for review and never
// reopens the kitchen or the hold.
func (service *Service) reconcileReleased(ctx context.Context, org, order string, now time.Time) error {
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return err
	}
	attempt, err := readPayment(ctx, tx, org, order)
	var released bool
	if err == nil {
		err = paymentError(tx.QueryRow(ctx, "SELECT stock_hold_released FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, order).Scan(&released))
	}
	tx.Rollback(ctx)
	if err != nil {
		return err
	}
	// Unfenced writes are only for released attempts. An unreleased attempt
	// that is not claimable is leased by another worker: leave it to that worker.
	if !released || !attempt.Connected() || attempt.SessionID == nil || attempt.State == "PAID" {
		return nil
	}
	session, err := service.Connect.RetrieveConnectedCheckout(ctx, attempt.Charge(), *attempt.SessionID)
	if err != nil || session.PaymentStatus != "paid" {
		return paymentError(err)
	}
	paidAt, paidErr := service.Connect.PaidAt(ctx, attempt.Charge(), session.PaymentIntent)
	return service.applyReconciliation(ctx, attempt, "", session, reconcileDecision{State: "PAID", Terminal: true}, paidAt, paidErr, now)
}

// reconcileClaimed performs the provider reads for a claimed attempt and
// applies the result only if the fencing token still holds.
func (service *Service) reconcileClaimed(ctx context.Context, attempt PaymentAttempt, token string, now time.Time) error {
	charge := attempt.Charge()
	payBy := attempt.ExpiresAt
	if attempt.PayBy != nil {
		payBy = *attempt.PayBy
	}
	if attempt.SessionID == nil {
		// No session was ever bound. Only close it when the dispatch window is
		// over; an unknown in-flight create keeps the hold until then.
		if now.Before(payBy) {
			return service.releaseClaim(ctx, attempt, token, now, attempt.State)
		}
		return service.closeNeverCreated(ctx, attempt, token, now)
	}
	session, err := service.Connect.RetrieveConnectedCheckout(ctx, charge, *attempt.SessionID)
	decision := reconcileOutcome(reconcileInput{State: attempt.State, Now: now, PayBy: payBy, ProviderExpires: attempt.ExpiresAt,
		Status: session.Status, PaymentStatus: session.PaymentStatus, ProviderErr: err})
	if decision.RequestExpire {
		// Ask Stripe to stop the QR, then read again even if expire failed.
		_, _ = service.Connect.ExpireConnectedCheckout(ctx, charge, *attempt.SessionID)
		session, err = service.Connect.RetrieveConnectedCheckout(ctx, charge, *attempt.SessionID)
		decision = reconcileOutcome(reconcileInput{State: attempt.State, Now: now, PayBy: payBy, ProviderExpires: attempt.ExpiresAt,
			Status: session.Status, PaymentStatus: session.PaymentStatus, ProviderErr: err})
		if decision.RequestExpire {
			decision.State = "CHECKING"
		}
	}
	var paidAt time.Time
	var paidErr error
	if decision.State == "PAID" {
		paidAt, paidErr = service.Connect.PaidAt(ctx, charge, session.PaymentIntent)
	}
	return service.applyReconciliation(ctx, attempt, token, session, decision, paidAt, paidErr, now)
}

func (service *Service) releaseClaim(ctx context.Context, attempt PaymentAttempt, token string, now time.Time, state string) error {
	tx, err := service.paymentTx(ctx, attempt.OrganizationID)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `UPDATE online_payment_attempts SET claim_token=NULL,claim_until=NULL,last_checked_at=$4,next_check_at=$5,revision=revision+1
	 WHERE organization_id=$1 AND order_id=$2 AND claim_token=$3::uuid`, attempt.OrganizationID, attempt.OrderID, token, now, NextReconciliationQuery(attempt.createdOr(now), now)); err != nil {
		return paymentError(err)
	}
	_ = state
	return paymentError(tx.Commit(ctx))
}

func (service *Service) closeNeverCreated(ctx context.Context, attempt PaymentAttempt, token string, now time.Time) error {
	tx, err := service.paymentTx(ctx, attempt.OrganizationID)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var dispatched bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM online_payment_dispatches WHERE organization_id=$1 AND order_id=$2)", attempt.OrganizationID, attempt.OrderID).Scan(&dispatched); err != nil {
		return paymentError(err)
	}
	if dispatched {
		// A create may have reached Stripe; keep the hold and escalate instead of guessing.
		if err = insertReview(ctx, tx, attempt, "PROVIDER_UNREACHABLE", "session create outcome unknown after pay_by", "", ""); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `UPDATE online_payment_attempts SET claim_token=NULL,claim_until=NULL,last_checked_at=$4,next_check_at=$5,revision=revision+1
		 WHERE organization_id=$1 AND order_id=$2 AND claim_token=$3::uuid`, attempt.OrganizationID, attempt.OrderID, token, now, now.Add(15*time.Minute)); err != nil {
			return paymentError(err)
		}
		return paymentError(tx.Commit(ctx))
	}
	if err = insertReview(ctx, tx, attempt, "SESSION_NOT_CREATED", "no dispatch was recorded before pay_by", "", ""); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE online_payment_attempts SET state='NOT_CREATED',claim_token=NULL,claim_until=NULL,last_checked_at=$4,next_check_at=NULL,revision=revision+1
	 WHERE organization_id=$1 AND order_id=$2 AND claim_token=$3::uuid AND state='REQUESTED'`, attempt.OrganizationID, attempt.OrderID, token, now)
	if err != nil {
		return paymentError(err)
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return paymentError(tx.Commit(ctx))
}

// applyReconciliation records provider evidence and the decided state in one
// transaction, fenced by the claim token (empty token: no claim, released
// attempts only). Paid after release or late is recorded for review.
func (service *Service) applyReconciliation(ctx context.Context, attempt PaymentAttempt, token string, session stripe.CustomerSession, decision reconcileDecision, paidAt time.Time, paidErr error, now time.Time) error {
	tx, err := service.paymentTx(ctx, attempt.OrganizationID)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	current, err := readPayment(ctx, tx, attempt.OrganizationID, attempt.OrderID)
	if err != nil {
		return err
	}
	if token != "" {
		var held bool
		if err = tx.QueryRow(ctx, "SELECT claim_token=$3::uuid FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", attempt.OrganizationID, attempt.OrderID, token).Scan(&held); err != nil || !held {
			// Another worker took over: never overwrite newer evidence.
			return ErrConflict
		}
	}
	var released bool
	if err = tx.QueryRow(ctx, "SELECT stock_hold_released FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", attempt.OrganizationID, attempt.OrderID).Scan(&released); err != nil {
		return paymentError(err)
	}
	state := decision.State
	if session.ID != "" && (decision.Terminal || state == "OPEN") {
		outcome := "PROCESSING"
		switch {
		case state == "PAID" && paidErr == nil:
			outcome = "PAID"
		case state == "EXPIRED":
			outcome = "EXPIRED"
		case session.Status == "open":
			outcome = "OPEN"
		}
		if outcome == "PROCESSING" && state == "PAID" {
			// Paid at Stripe but paid time unproven: hold for review, stay CHECKING.
			if err = insertReview(ctx, tx, current, "PAID_TIME_UNAVAILABLE", "provider reported paid without a verifiable paid time", session.ID, session.PaymentIntent); err != nil {
				return err
			}
			state = "CHECKING"
		}
		// Record the provider read as durable evidence only; the state change
		// below is decided here, fenced by the claim, and must not be applied twice.
		if _, _, err = insertCustomerObservation(ctx, tx, current, session, "RETRIEVE"); err != nil {
			return err
		}
	}
	if state == "PAID" && current.State != "PAID" {
		var paidValue *time.Time
		if paidErr == nil {
			paidValue = &paidAt
		}
		late := current.PayBy != nil && PaymentConfirmedLate(*current.PayBy, paidAt)
		if released {
			if err = insertReview(ctx, tx, current, "PAID_AFTER_RELEASE", "provider confirmed payment after the stock hold was released", session.ID, session.PaymentIntent); err != nil {
				return err
			}
		} else if late {
			if err = insertReview(ctx, tx, current, "PAID_LATE", "provider confirmed payment more than 24 hours after pay_by", session.ID, session.PaymentIntent); err != nil {
				return err
			}
		}
		if _, err = tx.Exec(ctx, `UPDATE online_payment_attempts SET state='PAID',payment_intent=$3,provider_paid_at=$4,revision=revision+1,updated_at=now()
		 WHERE organization_id=$1 AND order_id=$2`, current.OrganizationID, current.OrderID, session.PaymentIntent, paidValue); err != nil {
			return paymentError(err)
		}
	} else if state != current.State && state != "PAID" {
		if next, problem := nextPaymentState(current.State, state); problem != nil || next != state {
			state = current.State
		} else if _, err = tx.Exec(ctx, `UPDATE online_payment_attempts SET state=$3,revision=revision+1,updated_at=now()
		 WHERE organization_id=$1 AND order_id=$2`, current.OrganizationID, current.OrderID, state); err != nil {
			return paymentError(err)
		}
	}
	if state == "CHECKING" && current.PayBy != nil && PaymentConfirmedLate(*current.PayBy, now) {
		// Still unresolved more than 24 hours after pay_by (provider down,
		// complete-but-unpaid, or a disconnected account). Keep the hold — never
		// release without evidence — and escalate once so a person contacts the
		// restaurant and Stripe.
		if err = insertReview(ctx, tx, current, "CHECKING_UNRESOLVED", "payment still unresolved more than 24 hours after pay_by; hold kept", session.ID, session.PaymentIntent); err != nil {
			return err
		}
	}
	next := NextReconciliationQuery(current.createdOr(now), now)
	if state == "PAID" || state == "EXPIRED" {
		if _, err = tx.Exec(ctx, `UPDATE online_payment_attempts SET claim_token=NULL,claim_until=NULL,last_checked_at=$3,next_check_at=NULL,revision=revision+1
		 WHERE organization_id=$1 AND order_id=$2`, current.OrganizationID, current.OrderID, now); err != nil {
			return paymentError(err)
		}
	} else if _, err = tx.Exec(ctx, `UPDATE online_payment_attempts SET claim_token=NULL,claim_until=NULL,last_checked_at=$3,next_check_at=$4,revision=revision+1
	 WHERE organization_id=$1 AND order_id=$2`, current.OrganizationID, current.OrderID, now, next); err != nil {
		return paymentError(err)
	}
	return paymentError(tx.Commit(ctx))
}

// insertReview appends a review record. Escalation kinds are kept once per
// order (unique partial index), so repeated worker passes do not spam reviews.
func insertReview(ctx context.Context, tx pgx.Tx, attempt PaymentAttempt, kind, detail, session, intent string) error {
	_, err := tx.Exec(ctx, `INSERT INTO online_payment_reviews(organization_id,order_id,kind,session_id,payment_intent,detail) VALUES($1,$2,$3,$4,$5,$6)
	 ON CONFLICT (organization_id,order_id,kind) WHERE kind IN ('PROVIDER_UNREACHABLE','CHECKING_UNRESOLVED','ACCOUNT_DISCONNECTED','PAID_TIME_UNAVAILABLE') DO NOTHING`,
		attempt.OrganizationID, attempt.OrderID, kind, nullableText(session), nullableText(intent), detail)
	return paymentError(err)
}

func nullableText(value string) any {
	if value == "" {
		return nil
	}
	return value
}

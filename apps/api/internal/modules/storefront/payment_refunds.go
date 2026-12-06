package storefront

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/platform/stripe"
)

var customerRefundIDPattern = regexp.MustCompile(`^re_[A-Za-z0-9]{1,220}$`)

type CustomerRefundGateway interface {
	CustomerRefundFingerprint(stripe.CustomerRefundCharge) (string, error)
	CreateCustomerRefund(context.Context, stripe.CustomerRefundCharge) (stripe.CustomerRefund, error)
	RetrieveCustomerRefund(context.Context, stripe.CustomerRefundCharge, string) (stripe.CustomerRefund, error)
}

type RefundIntent struct {
	ID                 string
	OrderID            string
	AmountMinor        int64
	State              string
	ProviderID         *string
	RequestFingerprint string
	PaymentIntent      string
	CreatedAt          time.Time
	// Account and LiveMode come from the frozen payment attempt, never from
	// current setup, so a refund always targets the account that was charged.
	Account  *string
	LiveMode bool
}

func (intent RefundIntent) charge(org string) stripe.CustomerRefundCharge {
	charge := stripe.CustomerRefundCharge{OrganizationID: org, OrderID: intent.OrderID, RefundID: intent.ID, PaymentIntent: intent.PaymentIntent, AmountMinor: intent.AmountMinor, Live: intent.LiveMode}
	if intent.Account != nil {
		charge.Account = *intent.Account
	}
	return charge
}

// refundGateway selects the adapter for the attempt's persisted binding.
// Connected attempts only ever use the Connect platform in the same mode;
// they never fall back to the legacy platform-account client.
func (service *Service) refundGateway(attempt PaymentAttempt) (CustomerRefundGateway, error) {
	if attempt.Connected() {
		gateway, available := service.Connect.(CustomerRefundGateway)
		if !service.connectEnabled() || !available || attempt.LiveMode != service.Connect.Live() {
			return nil, stripe.ErrUnavailable
		}
		return gateway, nil
	}
	gateway, available := service.CustomerPayments.(CustomerRefundGateway)
	if !available {
		return nil, stripe.ErrUnavailable
	}
	return gateway, nil
}

// refundBinding copies the attempt's frozen account and mode onto an intent.
func refundBinding(intent RefundIntent, attempt PaymentAttempt) RefundIntent {
	intent.Account, intent.LiveMode = attempt.AccountID, attempt.LiveMode
	return intent
}

func readRefundIntent(ctx context.Context, tx pgx.Tx, org, order string) (RefundIntent, error) {
	var intent RefundIntent
	err := tx.QueryRow(ctx, "SELECT id::text,order_id::text,amount_minor,state,provider_id,request_fingerprint,payment_intent,created_at FROM online_refund_intents WHERE organization_id=$1 AND order_id=$2 FOR UPDATE", org, order).Scan(&intent.ID, &intent.OrderID, &intent.AmountMinor, &intent.State, &intent.ProviderID, &intent.RequestFingerprint, &intent.PaymentIntent, &intent.CreatedAt)
	return intent, err
}

func (service *Service) prepareCustomerCancellation(ctx context.Context, user, org, order, key string) (RefundIntent, CustomerRefundGateway, error) {
	authorization, attempt, err := service.authorizeStaffPayment(ctx, user, org, order)
	if err != nil {
		return RefundIntent{}, nil, err
	}
	gateway, err := service.refundGateway(attempt)
	if err != nil {
		authorization.Tx.Rollback(ctx)
		return RefundIntent{}, nil, err
	}
	intent, err := service.prepareCancellationIntent(ctx, authorization, attempt, user, org, order, key, gateway)
	return intent, gateway, err
}

func (service *Service) prepareCancellationIntent(ctx context.Context, authorization *organization.Authorization, attempt PaymentAttempt, user, org, order, key string, gateway CustomerRefundGateway) (RefundIntent, error) {
	tx := authorization.Tx
	defer tx.Rollback(ctx)
	recheck := func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		return authorization.Recheck(ctx)
	}
	intent, err := readRefundIntent(ctx, tx, org, order)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return RefundIntent{}, paymentError(err)
	}
	if failure := recheck(); failure != nil {
		return RefundIntent{}, failure
	}
	if err == nil {
		if intent.ID != key {
			return RefundIntent{}, ErrConflict
		}
		return refundBinding(intent, attempt), nil
	}
	if attempt.State != "PAID" || attempt.PaymentIntent == nil {
		return RefundIntent{}, ErrConflict
	}
	var status string
	var cart *string
	if err = tx.QueryRow(ctx, "SELECT status,cart_id::text FROM online_orders WHERE organization_id=$1 AND id=$2", org, order).Scan(&status, &cart); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if !slices.Contains([]string{"PENDING", "PREPARING", "READY"}, status) || cart != nil {
		return RefundIntent{}, ErrConflict
	}
	if !attempt.Connected() && !service.CustomerPayments.Enabled() {
		return RefundIntent{}, stripe.ErrUnavailable
	}
	intent = refundBinding(RefundIntent{ID: key, OrderID: order, AmountMinor: attempt.AmountMinor, PaymentIntent: *attempt.PaymentIntent}, attempt)
	identity, err := gateway.CustomerRefundFingerprint(intent.charge(org))
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO online_refund_intents(id,organization_id,order_id,actor_id,purpose,amount_minor,payment_intent,request_fingerprint) VALUES($1,$2,$3,$4,'CANCEL_BEFORE_SHIPMENT',$5,$6,$7)", key, org, order, user, intent.AmountMinor, intent.PaymentIntent, identity); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if err = organization.RecordAudit(ctx, tx, org, user, "online_refund.requested", key); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	intent, err = readRefundIntent(ctx, tx, org, order)
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	return refundBinding(intent, attempt), nil
}

func (service *Service) CancelPaidCustomerOrder(ctx context.Context, user, org, order, key string) (RefundIntent, error) {
	return service.processCustomerRefund(ctx, user, org, order, key, "")
}

func (service *Service) ReconcileCustomerRefund(ctx context.Context, user, org, order, key, providerID string) (RefundIntent, error) {
	if !customerRefundIDPattern.MatchString(providerID) {
		return RefundIntent{}, ErrInput
	}
	return service.processCustomerRefund(ctx, user, org, order, key, providerID)
}

func (service *Service) processCustomerRefund(ctx context.Context, user, org, order, key, discoveredID string) (RefundIntent, error) {
	if !uuidPattern.MatchString(key) {
		return RefundIntent{}, ErrInput
	}
	var intent RefundIntent
	var gateway CustomerRefundGateway
	var err error
	if discoveredID == "" {
		intent, gateway, err = service.prepareCustomerCancellation(ctx, user, org, order, key)
	} else {
		authorization, attempt, problem := service.authorizeStaffPayment(ctx, user, org, order)
		if problem != nil {
			return RefundIntent{}, problem
		}
		tx := authorization.Tx
		gateway, err = service.refundGateway(attempt)
		if err == nil {
			intent, err = readRefundIntent(ctx, tx, org, order)
			intent = refundBinding(intent, attempt)
		}
		if err == nil {
			err = ctx.Err()
			if err == nil {
				err = authorization.Recheck(ctx)
			}
		}
		tx.Rollback(ctx)
		if errors.Is(err, stripe.ErrUnavailable) {
			return RefundIntent{}, err
		}
		if err == nil && (intent.ID != key || intent.ProviderID != nil && *intent.ProviderID != discoveredID) {
			return RefundIntent{}, ErrConflict
		}
	}
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if slices.Contains([]string{"SUCCEEDED", "FAILED", "CANCELED"}, intent.State) {
		return intent, nil
	}
	identity, err := gateway.CustomerRefundFingerprint(intent.charge(org))
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if identity != intent.RequestFingerprint {
		return RefundIntent{}, ErrConflict
	}
	if err = ctx.Err(); err != nil {
		return RefundIntent{}, err
	}
	network, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var refund stripe.CustomerRefund
	source := "RETRIEVE"
	if intent.ProviderID == nil && discoveredID == "" {
		if intent.Account == nil && !service.CustomerPayments.Enabled() {
			return RefundIntent{}, stripe.ErrUnavailable
		}
		if time.Since(intent.CreatedAt) >= 23*time.Hour {
			return RefundIntent{}, ErrConflict
		}
		source = "CREATE"
		refund, err = gateway.CreateCustomerRefund(network, intent.charge(org))
	} else {
		providerID := discoveredID
		if intent.ProviderID != nil {
			providerID = *intent.ProviderID
		}
		refund, err = gateway.RetrieveCustomerRefund(network, intent.charge(org), providerID)
	}
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	expected := discoveredID
	if intent.ProviderID != nil {
		expected = *intent.ProviderID
	}
	if err = refund.Validate(intent.charge(org), expected); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	authorization, attempt, err := service.authorizeStaffPayment(ctx, user, org, order)
	if err != nil {
		return RefundIntent{}, err
	}
	tx := authorization.Tx
	defer tx.Rollback(ctx)
	recheck := func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		return authorization.Recheck(ctx)
	}
	current, err := readRefundIntent(ctx, tx, org, order)
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	current = refundBinding(current, attempt)
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if current.ID != intent.ID || current.RequestFingerprint != identity {
		return RefundIntent{}, ErrConflict
	}
	currentIdentity, err := gateway.CustomerRefundFingerprint(current.charge(org))
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if currentIdentity != identity {
		return RefundIntent{}, ErrConflict
	}
	expected = discoveredID
	if current.ProviderID != nil {
		expected = *current.ProviderID
	}
	if err = refund.Validate(current.charge(org), expected); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	outcome := strings.ToUpper(refund.Status)
	hash := digest(struct {
		ID, Outcome, Intent, Currency string
		Amount                        int64
	}{refund.ID, outcome, refund.PaymentIntent, refund.Currency, refund.AmountMinor})
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO online_refund_observations(organization_id,order_id,refund_id,actor_id,source,provider_id,outcome,payment_intent,amount_minor,currency,fingerprint,account_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(organization_id,refund_id,source,fingerprint) DO NOTHING", org, order, current.ID, user, source, refund.ID, outcome, refund.PaymentIntent, refund.AmountMinor, refund.Currency, hash, current.Account); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if slices.Contains([]string{"SUCCEEDED", "FAILED", "CANCELED"}, current.State) {
		if slices.Contains([]string{"SUCCEEDED", "FAILED", "CANCELED"}, outcome) && outcome != current.State {
			return RefundIntent{}, ErrConflict
		}
	} else if _, err = tx.Exec(ctx, "UPDATE online_refund_intents SET provider_id=$3,state=$4,revision=revision+1,updated_at=now() WHERE organization_id=$1 AND order_id=$2", org, order, refund.ID, outcome); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	current, err = readRefundIntent(ctx, tx, org, order)
	if err != nil {
		return RefundIntent{}, paymentError(err)
	}
	current = refundBinding(current, attempt)
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if current.State == "SUCCEEDED" {
		if err = settleRefundedOrder(ctx, tx, org, order, current.ID, user, recheck); err != nil {
			return RefundIntent{}, err
		}
	}
	if err = recheck(); err != nil {
		return RefundIntent{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return RefundIntent{}, paymentError(err)
	}
	return current, nil
}

// settleRefundedOrder applies the effects of a verified successful full
// refund once: release the hold, cancel the order, and record the event and
// audit. actor is empty for system (webhook) settlement; the audit then names
// the user who requested the refund.
func settleRefundedOrder(ctx context.Context, tx pgx.Tx, org, order, refund, actor string, recheck func() error) error {
	if _, err := tx.Exec(ctx, "UPDATE online_payment_attempts SET revision=revision+1,updated_at=now() WHERE organization_id=$1 AND order_id=$2 AND NOT stock_hold_released", org, order); err != nil {
		return paymentError(err)
	}
	if err := recheck(); err != nil {
		return err
	}
	var status string
	if err := tx.QueryRow(ctx, "SELECT status FROM online_orders WHERE organization_id=$1 AND id=$2", org, order).Scan(&status); err != nil {
		return paymentError(err)
	}
	if err := recheck(); err != nil {
		return err
	}
	if status == "CANCELLED" {
		return nil
	}
	if _, err := tx.Exec(ctx, "UPDATE online_orders SET status='CANCELLED',revision=revision+1,updated_at=now() WHERE organization_id=$1 AND id=$2", org, order); err != nil {
		return paymentError(err)
	}
	if err := recheck(); err != nil {
		return err
	}
	var eventActor any
	if actor != "" {
		eventActor = actor
	}
	if _, err := tx.Exec(ctx, "INSERT INTO online_order_events(organization_id,order_id,status,message,actor_id) VALUES($1,$2,'CANCELLED','Full charge refunded before shipment',$3)", org, order, eventActor); err != nil {
		return paymentError(err)
	}
	if err := recheck(); err != nil {
		return err
	}
	auditActor := actor
	if auditActor == "" {
		if err := tx.QueryRow(ctx, "SELECT actor_id::text FROM online_refund_intents WHERE organization_id=$1 AND id=$2", org, refund).Scan(&auditActor); err != nil {
			return paymentError(err)
		}
	}
	if err := organization.RecordAudit(ctx, tx, org, auditActor, "online_refund.succeeded", refund); err != nil {
		return paymentError(err)
	}
	return nil
}

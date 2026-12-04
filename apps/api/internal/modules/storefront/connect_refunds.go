package storefront

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/platform/stripe"
)

// acceptConnectRefundEvent records a verified refund.updated / refund.failed
// event from a restaurant's connected account. The refund must already exist
// as a user-requested intent; the event is matched against the stored
// account, mode, refund, intent, amount and currency before any effect, and a
// terminal state is applied only once. A successful refund cancels and
// releases the order exactly as the staff flow does.
func (service *Service) acceptConnectRefundEvent(ctx context.Context, event stripe.ConnectEvent) error {
	refund := event.Refund
	if refund == nil {
		return ErrNotFound
	}
	if refund.Metadata["smartpos_purpose"] != stripe.CustomerRefundPurpose {
		// Refunds the restaurant makes outside SmartPOS (for example in its own
		// Stripe Dashboard) are acknowledged and ignored, so Stripe does not keep
		// redelivering them and disable the Connect endpoint.
		return ErrEventIgnored
	}
	org, order, key := refund.Metadata["organization_id"], refund.Metadata["order_id"], refund.Metadata["refund_id"]
	if !uuidPattern.MatchString(org) || !uuidPattern.MatchString(order) || !uuidPattern.MatchString(key) {
		return ErrNotFound
	}
	if event.Type == "refund.failed" && refund.Status != "failed" {
		return ErrConflict
	}
	tx, err := service.paymentTx(ctx, org)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// Only this verified-webhook transaction may write system refund evidence;
	// other anonymous (empty-user) transactions cannot, by database guard.
	if _, err = tx.Exec(ctx, "SELECT set_config('app.system_actor','connect_refund_webhook',true)"); err != nil {
		return paymentError(err)
	}
	// System settlement is marked in the audit request ID with the event ID.
	ctx = organization.WithRequestID(ctx, "stripe-event:"+event.ID)
	attempt, err := readPayment(ctx, tx, org, order)
	if err != nil {
		return err
	}
	// The binding is authoritative: an event from any other connected account
	// or mode cannot touch this tenant's refund.
	if !attempt.Connected() || *attempt.AccountID != event.Account || attempt.LiveMode != event.LiveMode {
		return ErrNotFound
	}
	intent, err := readRefundIntent(ctx, tx, org, order)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return paymentError(err)
	}
	intent = refundBinding(intent, attempt)
	if intent.ID != key {
		return ErrNotFound
	}
	expected := ""
	if intent.ProviderID != nil {
		expected = *intent.ProviderID
	}
	if err = refund.Validate(intent.charge(org), expected); err != nil {
		return paymentError(err)
	}
	outcome := strings.ToUpper(refund.Status)
	terminal := []string{"SUCCEEDED", "FAILED", "CANCELED"}
	hash := digest(struct {
		Event, ID, Outcome, Intent, Currency, Account string
		Amount                                        int64
	}{event.ID, refund.ID, outcome, refund.PaymentIntent, refund.Currency, event.Account, refund.AmountMinor})
	if _, err = tx.Exec(ctx, `INSERT INTO online_refund_observations(organization_id,order_id,refund_id,actor_id,source,provider_id,outcome,payment_intent,amount_minor,currency,fingerprint,account_id)
	 VALUES($1,$2,$3,NULL,'WEBHOOK',$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(organization_id,refund_id,source,fingerprint) DO NOTHING`,
		org, order, intent.ID, refund.ID, outcome, refund.PaymentIntent, refund.AmountMinor, refund.Currency, hash, event.Account); err != nil {
		return paymentError(err)
	}
	switch {
	case slices.Contains(terminal, intent.State):
		// Terminal states never change. A conflicting later event (for example
		// a refund that fails after it succeeded) is kept as evidence and sent
		// to review instead of reversing the cancellation.
		if slices.Contains(terminal, outcome) && outcome != intent.State {
			if err = insertReview(ctx, tx, attempt, "REFUND_REVERSED", "provider reported "+strings.ToLower(outcome)+" after refund was "+strings.ToLower(intent.State), "", refund.PaymentIntent); err != nil {
				return err
			}
		}
	case outcome != intent.State:
		if _, err = tx.Exec(ctx, "UPDATE online_refund_intents SET provider_id=$3,state=$4,revision=revision+1,updated_at=now() WHERE organization_id=$1 AND order_id=$2", org, order, refund.ID, outcome); err != nil {
			return paymentError(err)
		}
		if outcome == "SUCCEEDED" {
			if err = settleRefundedOrder(ctx, tx, org, order, intent.ID, "", func() error { return ctx.Err() }); err != nil {
				return err
			}
		}
	}
	return paymentError(tx.Commit(ctx))
}

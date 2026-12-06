package storefront_test

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/restaurant"
	"smartpos/api/internal/platform/stripe"
)

// fakeAccountGateway stands in for the Stripe platform; it never calls Stripe.
type fakeAccountGateway struct {
	mu       sync.Mutex
	creates  int
	links    int
	live     bool
	account  stripe.ConnectedAccount
	createOK bool
	target   stripe.OnboardingReturn
}

func (gateway *fakeAccountGateway) Enabled() bool { return true }
func (gateway *fakeAccountGateway) Live() bool    { return gateway.live }
func (gateway *fakeAccountGateway) CreateConnectedAccount(_ context.Context, org string) (stripe.ConnectedAccount, error) {
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	gateway.creates++
	if !gateway.createOK {
		return stripe.ConnectedAccount{}, stripe.ErrUnavailable
	}
	return stripe.ConnectedAccount{ID: "acct_" + strings.ReplaceAll(org, "-", "")[:20]}, nil
}
func (gateway *fakeAccountGateway) AccountOnboardingLink(_ context.Context, account, _ string, target stripe.OnboardingReturn) (string, error) {
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	gateway.links++
	gateway.target = target
	return "https://connect.stripe.com/setup/s/" + account + "/synthetic", nil
}
func (gateway *fakeAccountGateway) RetrieveConnectedAccount(_ context.Context, account string) (stripe.ConnectedAccount, error) {
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	result := gateway.account
	result.ID = account
	return result, nil
}

func paymentAccountAcceptance(t *testing.T, ctx, guestCtx context.Context, organizations *organization.Service, owner, guest, org, foreignOrg string) {
	t.Helper()
	gateway := &fakeAccountGateway{createOK: true}
	service := &restaurant.Service{Organization: organizations, Payments: gateway}

	if _, err := service.StartPaymentAccountOnboarding(guestCtx, guest, org, stripe.ReturnToSetup); !errors.Is(err, organization.ErrNotFound) && !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("foreign user started onboarding: %v", err)
	}
	disabled := &restaurant.Service{Organization: organizations}
	if _, err := disabled.StartPaymentAccountOnboarding(ctx, owner, org, stripe.ReturnToSetup); !errors.Is(err, restaurant.ErrPaymentsUnavailable) {
		t.Fatalf("onboarding without a platform: %v", err)
	}

	gateway.createOK = false
	if _, err := service.StartPaymentAccountOnboarding(ctx, owner, org, stripe.ReturnToSetup); err == nil {
		t.Fatal("failed account creation returned a link")
	}
	gateway.createOK = true
	first, err := service.StartPaymentAccountOnboarding(ctx, owner, org, stripe.ReturnToSetup)
	if err != nil || !strings.HasPrefix(first, "https://connect.stripe.com/") {
		t.Fatalf("onboarding link: %q %v", first, err)
	}
	second, err := service.StartPaymentAccountOnboarding(ctx, owner, org, stripe.ReturnToSettings)
	if err != nil || second == "" || gateway.target != stripe.ReturnToSettings {
		t.Fatalf("settings onboarding link: %v target=%q", err, gateway.target)
	}
	if _, err = service.StartPaymentAccountOnboarding(ctx, owner, org, stripe.OnboardingReturn("https://evil.test")); !errors.Is(err, restaurant.ErrInput) {
		t.Fatalf("unknown return target accepted: %v", err)
	}
	if gateway.creates != 2 || gateway.links != 2 {
		t.Fatalf("account creation must be reused after success: creates=%d links=%d", gateway.creates, gateway.links)
	}
	if !strings.Contains(first, "acct_") || first[strings.Index(first, "acct_"):strings.LastIndex(first, "/")] != second[strings.Index(second, "acct_"):strings.LastIndex(second, "/")] {
		t.Fatal("second onboarding used a different connected account")
	}

	status, err := service.RefreshPaymentAccount(ctx, owner, org)
	if err != nil || !status.Connected || status.Ready {
		t.Fatalf("unready account status: %+v %v", status, err)
	}
	if _, err = service.SavePayments(ctx, owner, org, "c4711111-1111-4111-8111-111111111111", restaurant.SetupPaymentsInput{Cash: true, PromptPay: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("PromptPay saved before Stripe readiness: %v", err)
	}

	gateway.account = stripe.ConnectedAccount{ChargesEnabled: true, PayoutsEnabled: true, DetailsSubmitted: true, PromptPay: "active", PayoutBankLast4: "1234", PayoutBankName: "KASIKORNBANK"}
	status, err = service.RefreshPaymentAccount(ctx, owner, org)
	if err != nil || !status.Ready || status.BankLast4 != "1234" || status.BankName != "KASIKORNBANK" {
		t.Fatalf("ready account status: %+v %v", status, err)
	}
	state, err := service.Setup(ctx, owner, org, "")
	if err != nil || !state.Capabilities.PromptPay || state.PaymentAccount == nil || !state.PaymentAccount.Ready {
		t.Fatalf("setup did not report PromptPay capability: %+v %v", state.Capabilities, err)
	}
	state, err = service.SavePayments(ctx, owner, org, "c4722222-2222-4222-8222-222222222222", restaurant.SetupPaymentsInput{Cash: true, PromptPay: true})
	if err != nil {
		t.Fatalf("save ready PromptPay: %v", err)
	}
	if payments, ok := state.Payments.(map[string]any); !ok || payments["promptpay"] != true {
		t.Fatalf("PromptPay switch not persisted: %+v", state.Payments)
	}

	if _, err = service.RefreshPaymentAccount(guestCtx, guest, org); !errors.Is(err, organization.ErrNotFound) && !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("foreign user refreshed payment account: %v", err)
	}
	foreignState, err := service.Setup(ctx, owner, foreignOrg, "")
	if err == nil && foreignState.PaymentAccount != nil && foreignState.PaymentAccount.Connected {
		t.Fatal("payment account leaked to another restaurant")
	}

	account := first[strings.Index(first, "acct_"):strings.LastIndex(first, "/")]
	gateway.account.ChargesEnabled = false
	if err = service.ApplyPaymentAccountObservation(ctx, stripe.ConnectedAccount{ID: account}); err != nil {
		t.Fatalf("apply webhook observation: %v", err)
	}
	if status, err = service.RefreshPaymentAccount(ctx, owner, org); err != nil || status.Ready {
		t.Fatalf("observation did not revoke readiness: %+v %v", status, err)
	}
	if err = service.ApplyPaymentAccountObservation(ctx, stripe.ConnectedAccount{ID: "acct_unknownaccount"}); !errors.Is(err, restaurant.ErrNotFound) {
		t.Fatalf("unknown account observation: %v", err)
	}
	if err = service.DisconnectPaymentAccount(ctx, account); err != nil {
		t.Fatalf("disconnect: %v", err)
	}
	if err = service.DisconnectPaymentAccount(ctx, account); err != nil {
		t.Fatalf("disconnect replay: %v", err)
	}
	status, err = service.RefreshPaymentAccount(ctx, owner, org)
	if err != nil || !status.Disconnected || status.Ready {
		t.Fatalf("disconnected status: %+v %v", status, err)
	}
	if _, err = service.StartPaymentAccountOnboarding(ctx, owner, org, stripe.ReturnToSetup); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("disconnected account restarted onboarding: %v", err)
	}
	if _, err = service.SavePayments(ctx, owner, org, "c4733333-3333-4333-8333-333333333333", restaurant.SetupPaymentsInput{Cash: true, PromptPay: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("PromptPay saved after disconnect: %v", err)
	}
}

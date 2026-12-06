package stripe

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

const connectPurpose = "restaurant_payments"

var bankLast4Pattern = regexp.MustCompile(`^[0-9]{4}$`)

// ConnectedAccount is the subset of a restaurant's Stripe account SmartPOS
// may keep: readiness flags and a masked default THB payout destination.
type ConnectedAccount struct {
	ID               string
	LiveMode         bool
	ChargesEnabled   bool
	PayoutsEnabled   bool
	DetailsSubmitted bool
	PromptPay        string
	PayoutBankLast4  string
	PayoutBankName   string
}

// ReadyForPromptPay reports whether Stripe says the account can take PromptPay
// charges and pay the restaurant out. Bank display details are not required.
func (account ConnectedAccount) ReadyForPromptPay() bool {
	return account.ChargesEnabled && account.PayoutsEnabled && account.DetailsSubmitted && account.PromptPay == "active"
}

type accountObjectJSON struct {
	ID               string            `json:"id"`
	Object           string            `json:"object"`
	LiveMode         *bool             `json:"livemode"`
	ChargesEnabled   bool              `json:"charges_enabled"`
	PayoutsEnabled   bool              `json:"payouts_enabled"`
	DetailsSubmitted bool              `json:"details_submitted"`
	Capabilities     map[string]string `json:"capabilities"`
	Metadata         map[string]string `json:"metadata"`
	ExternalAccounts struct {
		Data []struct {
			Object             string `json:"object"`
			Currency           string `json:"currency"`
			DefaultForCurrency bool   `json:"default_for_currency"`
			Last4              string `json:"last4"`
			BankName           string `json:"bank_name"`
		} `json:"data"`
	} `json:"external_accounts"`
}

// account validates the provider response against the account and mode that
// were requested. The v1 Account object has no documented livemode field, so a
// present value must match the platform mode and an absent one is accepted.
func (value accountObjectJSON) account(expectedID, org string, live bool) (ConnectedAccount, error) {
	if value.Object != "account" || !accountPattern.MatchString(value.ID) || (expectedID != "" && value.ID != expectedID) ||
		(value.LiveMode != nil && *value.LiveMode != live) {
		return ConnectedAccount{}, ErrConflict
	}
	if org != "" && (value.Metadata["smartpos_purpose"] != connectPurpose || value.Metadata["organization_id"] != org) {
		return ConnectedAccount{}, ErrConflict
	}
	result := ConnectedAccount{ID: value.ID, LiveMode: live, ChargesEnabled: value.ChargesEnabled, PayoutsEnabled: value.PayoutsEnabled,
		DetailsSubmitted: value.DetailsSubmitted, PromptPay: value.Capabilities["promptpay_payments"]}
	for _, bank := range value.ExternalAccounts.Data {
		if bank.Object == "bank_account" && bank.Currency == "thb" && bank.DefaultForCurrency && bankLast4Pattern.MatchString(bank.Last4) {
			result.PayoutBankLast4 = bank.Last4
			result.PayoutBankName = sanitizedBankName(bank.BankName)
			break
		}
	}
	return result, nil
}

func sanitizedBankName(name string) string {
	name = strings.TrimSpace(name)
	if len(name) > 100 || strings.ContainsAny(name, "\x00\r\n") {
		return ""
	}
	return name
}

func connectAccountKey(org string) string {
	sum := sha256.Sum256([]byte("smartpos-connect-account-v1:" + org))
	return "connect-account-" + hex.EncodeToString(sum[:])
}

// CreateConnectedAccount creates the restaurant's Standard-equivalent Stripe
// account (no controller properties). The idempotency key is stable per
// organization so a retried request cannot create a second account while the
// key is retained; callers must persist the returned ID before retrying later.
func (platform *Platform) CreateConnectedAccount(ctx context.Context, org string) (ConnectedAccount, error) {
	if !platform.Enabled() {
		return ConnectedAccount{}, ErrUnavailable
	}
	if !uuidPattern.MatchString(org) {
		return ConnectedAccount{}, ErrInput
	}
	// Stripe rejects promptpay_payments unless card_payments and transfers are
	// requested with it (verified in test mode 2026-12-04). Food is still a
	// direct charge on this account; SmartPOS never creates transfers.
	form := url.Values{"country": {"TH"}, "metadata[smartpos_purpose]": {connectPurpose}, "metadata[organization_id]": {org},
		"capabilities[promptpay_payments][requested]": {"true"}, "capabilities[card_payments][requested]": {"true"}, "capabilities[transfers][requested]": {"true"}}
	var object accountObjectJSON
	if _, err := platform.client.requestAs(ctx, "", http.MethodPost, "/accounts", connectAccountKey(org), form, &object); err != nil {
		return ConnectedAccount{}, err
	}
	return object.account("", org, platform.Live())
}

// OnboardingReturn names the SmartPOS page Stripe sends the owner back to. It is
// an allowlisted page key, never a caller-supplied URL.
type OnboardingReturn string

const (
	ReturnToSetup    OnboardingReturn = "setup"
	ReturnToSettings OnboardingReturn = "settings"
)

var onboardingReturnPaths = map[OnboardingReturn]string{ReturnToSetup: "/setup", ReturnToSettings: "/settings"}

// Valid reports whether the target is one of the allowlisted pages.
func (target OnboardingReturn) Valid() bool {
	_, ok := onboardingReturnPaths[target]
	return ok
}

// AccountOnboardingLink returns a single-use Stripe-hosted onboarding URL. It is
// never stored or logged; only an exact https connect.stripe.com URL is returned.
func (platform *Platform) AccountOnboardingLink(ctx context.Context, account, org string, target OnboardingReturn) (string, error) {
	if !platform.Enabled() {
		return "", ErrUnavailable
	}
	page, ok := onboardingReturnPaths[target]
	if !ok || !accountPattern.MatchString(account) || !uuidPattern.MatchString(org) {
		return "", ErrInput
	}
	origin := platform.client.origin
	form := url.Values{"account": {account}, "type": {"account_onboarding"},
		"return_url": {origin + page + "?stripe=return"}, "refresh_url": {origin + page + "?stripe=refresh"}}
	var object struct {
		Object string `json:"object"`
		URL    string `json:"url"`
	}
	if _, err := platform.client.requestAs(ctx, "", http.MethodPost, "/account_links", "", form, &object); err != nil {
		return "", err
	}
	parsed, err := url.Parse(object.URL)
	if object.Object != "account_link" || err != nil || parsed.Scheme != "https" || parsed.Host != "connect.stripe.com" || parsed.User != nil {
		return "", ErrUnavailable
	}
	return object.URL, nil
}

// RetrieveConnectedAccount reads readiness for an account the platform created.
func (platform *Platform) RetrieveConnectedAccount(ctx context.Context, account string) (ConnectedAccount, error) {
	if !platform.Enabled() {
		return ConnectedAccount{}, ErrUnavailable
	}
	if !accountPattern.MatchString(account) {
		return ConnectedAccount{}, ErrInput
	}
	var object accountObjectJSON
	if _, err := platform.client.requestAs(ctx, "", http.MethodGet, "/accounts/"+account, "", nil, &object); err != nil {
		return ConnectedAccount{}, err
	}
	return object.account(account, "", platform.Live())
}

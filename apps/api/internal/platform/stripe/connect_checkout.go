package stripe

import (
	"context"
	"net/http"
	"time"
)

// connectedCharge rejects anything that could reach the platform account: a
// missing or malformed connected account, or a mode that differs from the
// platform's configured mode.
func (platform *Platform) connectedCharge(charge CustomerCharge) error {
	if !platform.Enabled() {
		return ErrUnavailable
	}
	if err := charge.Validate(); err != nil || charge.Account == "" || charge.Live != platform.Live() {
		return ErrInput
	}
	return nil
}

// CustomerRequestFingerprint identifies the exact connected create request,
// including the Stripe-Account it is sent as.
func (platform *Platform) CustomerRequestFingerprint(charge CustomerCharge) (string, error) {
	if err := platform.connectedCharge(charge); err != nil {
		return "", err
	}
	return checkoutFingerprint(platform.client, charge), nil
}

// CreateConnectedCheckout creates a PromptPay-only Checkout Session as a
// direct charge on the restaurant's account. It never sets transfer_data,
// on_behalf_of or an application fee.
func (platform *Platform) CreateConnectedCheckout(ctx context.Context, charge CustomerCharge) (CustomerSession, error) {
	if err := platform.connectedCharge(charge); err != nil {
		return CustomerSession{}, err
	}
	var session CustomerSession
	status, err := platform.client.requestAs(ctx, charge.Account, http.MethodPost, "/checkout/sessions", customerCheckoutKey(charge), checkoutForm(platform.client.origin, charge), &session)
	if err != nil {
		reason := "no_http_response"
		if status >= 200 && status < 300 {
			reason = "response_decode"
		} else if status != 0 {
			reason = "http_response"
		}
		return CustomerSession{}, checkoutDiagnostic{cause: err, reason: reason, status: status}
	}
	if reason, err := session.validate(charge, ""); err != nil {
		return CustomerSession{}, checkoutDiagnostic{cause: err, reason: reason, status: status}
	}
	return session, nil
}

func (platform *Platform) RetrieveConnectedCheckout(ctx context.Context, charge CustomerCharge, id string) (CustomerSession, error) {
	if err := platform.connectedCharge(charge); err != nil || !sessionIDValid(id, charge.Live) {
		return CustomerSession{}, ErrInput
	}
	var session CustomerSession
	if _, err := platform.client.requestAs(ctx, charge.Account, http.MethodGet, "/checkout/sessions/"+id, "", nil, &session); err != nil {
		return CustomerSession{}, err
	}
	if err := session.Validate(charge, id); err != nil {
		return CustomerSession{}, err
	}
	return session, nil
}

// PaidAt returns the provider's successful-payment time: the created time of
// the PaymentIntent's latest charge, only when that charge succeeded, is paid
// and captured, and matches the frozen amount and currency (Gate 2, 2026-12-04).
func (platform *Platform) PaidAt(ctx context.Context, charge CustomerCharge, intent string) (time.Time, error) {
	if err := platform.connectedCharge(charge); err != nil || !intentPattern.MatchString(intent) {
		return time.Time{}, ErrInput
	}
	var object struct {
		ID           string `json:"id"`
		Object       string `json:"object"`
		LiveMode     bool   `json:"livemode"`
		Status       string `json:"status"`
		LatestCharge *struct {
			Object        string `json:"object"`
			Status        string `json:"status"`
			Paid          bool   `json:"paid"`
			Captured      bool   `json:"captured"`
			Amount        int64  `json:"amount"`
			Currency      string `json:"currency"`
			Created       int64  `json:"created"`
			PaymentIntent string `json:"payment_intent"`
		} `json:"latest_charge"`
	}
	if _, err := platform.client.requestAs(ctx, charge.Account, http.MethodGet, "/payment_intents/"+intent+"?expand[]=latest_charge", "", nil, &object); err != nil {
		return time.Time{}, err
	}
	paid := object.LatestCharge
	if object.Object != "payment_intent" || object.ID != intent || object.LiveMode != charge.Live || object.Status != "succeeded" || paid == nil ||
		paid.Object != "charge" || paid.Status != "succeeded" || !paid.Paid || !paid.Captured || paid.PaymentIntent != intent ||
		paid.Amount != charge.AmountMinor || paid.Currency != "thb" || paid.Created <= 0 {
		return time.Time{}, ErrConflict
	}
	return time.Unix(paid.Created, 0).UTC(), nil
}

// ExpireConnectedCheckout stops an open session so its QR can no longer be
// paid. Callers must still retrieve the session before releasing any hold.
func (platform *Platform) ExpireConnectedCheckout(ctx context.Context, charge CustomerCharge, id string) (CustomerSession, error) {
	if err := platform.connectedCharge(charge); err != nil || !sessionIDValid(id, charge.Live) {
		return CustomerSession{}, ErrInput
	}
	var session CustomerSession
	if _, err := platform.client.requestAs(ctx, charge.Account, http.MethodPost, "/checkout/sessions/"+id+"/expire", "", nil, &session); err != nil {
		return CustomerSession{}, err
	}
	if err := session.Validate(charge, id); err != nil {
		return CustomerSession{}, err
	}
	return session, nil
}

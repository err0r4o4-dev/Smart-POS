package stripe

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const CustomerPurpose = "online_order_test_payment"

var shopSlugPattern = regexp.MustCompile(`^[a-z][a-z0-9-]{2,49}$`)
var webhookKeyPattern = regexp.MustCompile(`^whsec_[A-Za-z0-9_]{16,240}$`)

type CustomerClient struct {
	client        *Client
	webhookSecret string
	enabled       bool
}

func NewCustomerClient(client *Client, webhookSecret string, enabled bool) (*CustomerClient, error) {
	if webhookSecret != "" && !webhookKeyPattern.MatchString(webhookSecret) {
		return nil, errors.New("invalid Stripe webhook signing secret")
	}
	if enabled && (!client.Configured() || webhookSecret == "") {
		return nil, errors.New("customer Checkout requires test key and webhook signing secret")
	}
	return &CustomerClient{client: client, webhookSecret: webhookSecret, enabled: enabled}, nil
}

func (client *CustomerClient) Enabled() bool {
	return client != nil && client.enabled && client.client.Configured() && client.webhookSecret != ""
}

type CustomerCharge struct {
	OrganizationID string
	OrderID        string
	Slug           string
	AmountMinor    int64
	ExpiresAt      time.Time
	LegacyCardOnly bool
	// Account is the restaurant's connected account for a direct charge; empty
	// only for legacy platform test attempts. Live is the frozen attempt mode.
	Account string
	Live    bool
}

func (charge CustomerCharge) Validate() error {
	if !uuidPattern.MatchString(charge.OrganizationID) || !uuidPattern.MatchString(charge.OrderID) || !shopSlugPattern.MatchString(charge.Slug) || strings.HasSuffix(charge.Slug, "-") || strings.Contains(charge.Slug, "--") || charge.AmountMinor < 1000 || charge.AmountMinor > 99999999 || charge.ExpiresAt.IsZero() || charge.ExpiresAt.Unix() <= 0 {
		return ErrInput
	}
	if (charge.Account != "" && !accountPattern.MatchString(charge.Account)) || (charge.Live && charge.Account == "") || (charge.Account != "" && charge.LegacyCardOnly) {
		return ErrInput
	}
	return nil
}

type CustomerSession struct {
	ID            string            `json:"id"`
	Object        string            `json:"object"`
	LiveMode      *bool             `json:"livemode"`
	Mode          string            `json:"mode"`
	URL           string            `json:"url"`
	Status        string            `json:"status"`
	PaymentStatus string            `json:"payment_status"`
	AmountMinor   int64             `json:"amount_total"`
	Currency      string            `json:"currency"`
	PaymentIntent string            `json:"payment_intent"`
	ExpiresAt     int64             `json:"expires_at"`
	Metadata      map[string]string `json:"metadata"`
}

type checkoutDiagnostic struct {
	cause  error
	reason string
	status int
}

func (err checkoutDiagnostic) Error() string { return err.cause.Error() }
func (err checkoutDiagnostic) Unwrap() error { return err.cause }

// CustomerCheckoutDiagnostic returns only internal labels and the HTTP status, never provider payloads.
func CustomerCheckoutDiagnostic(err error) (string, int) {
	var diagnostic checkoutDiagnostic
	if errors.As(err, &diagnostic) {
		return diagnostic.reason, diagnostic.status
	}
	return "", 0
}

func (session CustomerSession) Validate(charge CustomerCharge, expected string) error {
	_, err := session.validate(charge, expected)
	return err
}

func (session CustomerSession) validate(charge CustomerCharge, expected string) (string, error) {
	if err := charge.Validate(); err != nil {
		return "charge_input", err
	}
	if session.Metadata["smartpos_purpose"] != CustomerPurpose || session.Metadata["organization_id"] != charge.OrganizationID || session.Metadata["order_id"] != charge.OrderID {
		return "session_metadata", ErrNotFound
	}
	if session.Object != "checkout.session" || session.LiveMode == nil || *session.LiveMode != charge.Live || session.Mode != "payment" || !sessionIDValid(session.ID, charge.Live) || (expected != "" && expected != session.ID) {
		return "session_identity", ErrConflict
	}
	if session.AmountMinor != charge.AmountMinor || session.Currency != "thb" {
		return "session_amount_currency", ErrConflict
	}
	if session.ExpiresAt != charge.ExpiresAt.Unix() {
		return "session_expiry", ErrConflict
	}
	if session.Status != "open" && session.Status != "complete" && session.Status != "expired" {
		return "session_state", ErrConflict
	}
	if session.PaymentStatus != "paid" && session.PaymentStatus != "unpaid" {
		return "session_payment_state", ErrConflict
	}
	if session.PaymentIntent != "" && !intentPattern.MatchString(session.PaymentIntent) {
		return "session_payment_intent", ErrConflict
	}
	if session.PaymentStatus == "paid" && (session.Status != "complete" || !intentPattern.MatchString(session.PaymentIntent)) {
		return "session_payment_intent", ErrConflict
	}
	if session.URL != "" || session.Status == "open" {
		if reason := customerCheckoutURLRejection(session.URL, session.ID); reason != "" {
			return reason, ErrConflict
		}
	}
	return "", nil
}

func customerCheckoutURLRejection(raw, sessionID string) string {
	if raw == "" {
		return "session_url_missing"
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return "session_url_parse"
	}
	const checkoutHost = "checkout.stripe.com"
	switch {
	case parsed.Scheme != "https":
		return "session_url_scheme"
	case parsed.Hostname() != checkoutHost:
		return "session_url_host"
	case parsed.Host != checkoutHost:
		return "session_url_port"
	case parsed.User != nil:
		return "session_url_credentials"
	}
	// Stripe changes the short hosted prefix (/c/pay, /g/pay) without notice.
	// Accept one or two lowercase letters before /pay/ or the /pay/c/ form; the
	// exact host and the session ID still have to match.
	match := checkoutPathPattern.FindStringSubmatch(parsed.EscapedPath())
	switch {
	case match == nil:
		return "session_url_checkout_path"
	case match[1] != sessionID:
		return "session_url_session_mismatch"
	default:
		return ""
	}
}

var checkoutPathPattern = regexp.MustCompile(`^/(?:[a-z]{1,2}/pay|pay/c)/(.*)$`)

func (client *CustomerClient) CustomerRequestFingerprint(charge CustomerCharge) (string, error) {
	if client == nil || !client.client.Configured() {
		return "", ErrUnavailable
	}
	if err := charge.Validate(); err != nil || charge.Account != "" {
		return "", ErrInput
	}
	return checkoutFingerprint(client.client, charge), nil
}

// checkoutFingerprint binds the exact provider request: credential, API
// version, idempotency key, form and (for direct charges) the connected account.
func checkoutFingerprint(client *Client, charge CustomerCharge) string {
	mac := hmac.New(sha256.New, []byte(client.secret))
	mac.Write([]byte("POST https://api.stripe.com/v1/checkout/sessions\n" + stripeAPIVersion + "\n" + customerCheckoutKey(charge) + "\n" + checkoutForm(client.origin, charge).Encode()))
	if charge.Account != "" {
		mac.Write([]byte("\nStripe-Account: " + charge.Account))
	}
	return hex.EncodeToString(mac.Sum(nil))
}

func (client *CustomerClient) customerCheckoutForm(charge CustomerCharge) url.Values {
	return checkoutForm(client.client.origin, charge)
}

func checkoutForm(origin string, charge CustomerCharge) url.Values {
	returnPath := origin + "/shop/" + charge.Slug + "/track/" + charge.OrderID
	method := "promptpay"
	if charge.LegacyCardOnly {
		method = "card"
	}
	// Legacy platform test dispatches keep their original name so a retry
	// replays the exact recorded request; connected charges (test or live)
	// carry no test wording.
	name := "SmartPOS test order " + charge.OrderID
	if charge.Account != "" {
		name = "Order " + charge.OrderID
	}
	form := url.Values{
		"mode": {"payment"}, "success_url": {returnPath + "?payment_return=1"}, "cancel_url": {returnPath + "?payment_return=1"},
		"payment_method_types[0]": {method}, "expires_at": {strconv.FormatInt(charge.ExpiresAt.Unix(), 10)},
		"line_items[0][price_data][currency]": {"thb"}, "line_items[0][price_data][unit_amount]": {strconv.FormatInt(charge.AmountMinor, 10)},
		"line_items[0][price_data][product_data][name]": {name}, "line_items[0][quantity]": {"1"},
	}
	for name, value := range map[string]string{"smartpos_purpose": CustomerPurpose, "organization_id": charge.OrganizationID, "order_id": charge.OrderID} {
		form.Set("metadata["+name+"]", value)
		form.Set("payment_intent_data[metadata]["+name+"]", value)
	}
	return form
}

func customerCheckoutKey(charge CustomerCharge) string {
	return "customer-" + (Scope{OrganizationID: charge.OrganizationID, UserID: charge.OrderID}).key("customer-checkout", charge.OrderID)
}

func (client *CustomerClient) CreateCustomerCheckout(ctx context.Context, charge CustomerCharge) (CustomerSession, error) {
	if !client.Enabled() {
		return CustomerSession{}, ErrUnavailable
	}
	if err := charge.Validate(); err != nil || charge.Account != "" {
		return CustomerSession{}, ErrInput
	}
	form := client.customerCheckoutForm(charge)
	var session CustomerSession
	status, err := client.client.requestWithStatus(ctx, http.MethodPost, "/checkout/sessions", customerCheckoutKey(charge), form, &session)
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

func (client *CustomerClient) RetrieveCustomerCheckout(ctx context.Context, charge CustomerCharge, id string) (CustomerSession, error) {
	if client == nil || !sessionPattern.MatchString(id) || charge.Validate() != nil || charge.Account != "" {
		return CustomerSession{}, ErrInput
	}
	var session CustomerSession
	if err := client.client.request(ctx, http.MethodGet, "/checkout/sessions/"+id, "", nil, &session); err != nil {
		return CustomerSession{}, err
	}
	if err := session.Validate(charge, id); err != nil {
		return CustomerSession{}, err
	}
	return session, nil
}

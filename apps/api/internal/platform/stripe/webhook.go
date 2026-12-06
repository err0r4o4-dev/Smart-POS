package stripe

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var eventIDPattern = regexp.MustCompile(`^evt_[A-Za-z0-9]{1,220}$`)

type CustomerEvent struct {
	ID       string `json:"id"`
	Object   string `json:"object"`
	Type     string `json:"type"`
	LiveMode *bool  `json:"livemode"`
	Created  int64  `json:"created"`
	Data     struct {
		Object CustomerSession `json:"object"`
	} `json:"data"`
}

func (client *CustomerClient) VerifyCustomerEvent(body []byte, signature string, now time.Time) (CustomerEvent, error) {
	if client == nil || client.webhookSecret == "" {
		return CustomerEvent{}, ErrUnavailable
	}
	if err := verifySignature(body, signature, client.webhookSecret, now); err != nil {
		return CustomerEvent{}, err
	}
	var envelope struct {
		CustomerEvent
		Data struct {
			Object json.RawMessage `json:"object"`
		} `json:"data"`
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	if decoder.Decode(&envelope) != nil || decoder.Decode(new(any)) != io.EOF {
		return CustomerEvent{}, ErrInput
	}
	event := envelope.CustomerEvent
	if !eventIDPattern.MatchString(event.ID) || event.Object != "event" || event.Type == "" || event.LiveMode == nil || *event.LiveMode || event.Created <= 0 {
		return CustomerEvent{}, ErrInput
	}
	if event.Type != "checkout.session.completed" && event.Type != "checkout.session.expired" {
		return CustomerEvent{}, ErrNotFound
	}
	if json.Unmarshal(envelope.Data.Object, &event.Data.Object) != nil || event.Data.Object.Object != "checkout.session" || !sessionPattern.MatchString(event.Data.Object.ID) || event.Data.Object.LiveMode == nil || *event.Data.Object.LiveMode {
		return CustomerEvent{}, ErrInput
	}
	return event, nil
}

// verifySignature checks a Stripe-Signature header (t=, one or more v1=) over
// the exact raw body within a five-minute tolerance.
func verifySignature(body []byte, signature, secret string, now time.Time) error {
	if len(body) == 0 || len(body) > 256<<10 || len(signature) > 2048 {
		return ErrInput
	}
	var timestamp string
	var timestampSeen bool
	var signatures [][]byte
	for _, part := range strings.Split(signature, ",") {
		name, value, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok {
			return ErrInput
		}
		if name == "t" {
			if timestampSeen {
				return ErrInput
			}
			timestampSeen = true
			timestamp = value
		} else if name == "v1" {
			decoded, err := hex.DecodeString(value)
			if err != nil || len(decoded) != sha256.Size {
				return ErrInput
			}
			signatures = append(signatures, decoded)
		}
	}
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil || seconds <= 0 || now.Sub(time.Unix(seconds, 0)) > 5*time.Minute || time.Unix(seconds, 0).Sub(now) > 5*time.Minute {
		return ErrInput
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp + "."))
	mac.Write(body)
	expected := mac.Sum(nil)
	valid := false
	for _, candidate := range signatures {
		valid = hmac.Equal(expected, candidate) || valid
	}
	if !valid {
		return ErrInput
	}
	return nil
}

// ConnectEvent is a verified event from a restaurant's connected account.
type ConnectEvent struct {
	ID            string
	Type          string
	Account       string
	LiveMode      bool
	Created       int64
	Session       CustomerSession
	AccountObject *ConnectedAccount
	Refund        *CustomerRefund
}

var connectCheckoutEvents = map[string]bool{
	"checkout.session.completed": true, "checkout.session.expired": true,
	"checkout.session.async_payment_succeeded": true, "checkout.session.async_payment_failed": true,
}

// VerifyConnectEvent authenticates a Connect webhook with the platform's
// Connect signing secret. It requires the connected account and the platform
// mode before any data is trusted. Authenticated but unsupported event types
// return ErrNotFound so the caller can acknowledge and ignore them.
func (platform *Platform) VerifyConnectEvent(body []byte, signature string, now time.Time) (ConnectEvent, error) {
	if !platform.Enabled() {
		return ConnectEvent{}, ErrUnavailable
	}
	if err := verifySignature(body, signature, platform.webhookSecret, now); err != nil {
		return ConnectEvent{}, err
	}
	var envelope struct {
		ID       string `json:"id"`
		Object   string `json:"object"`
		Type     string `json:"type"`
		Account  string `json:"account"`
		LiveMode *bool  `json:"livemode"`
		Created  int64  `json:"created"`
		Data     struct {
			Object json.RawMessage `json:"object"`
		} `json:"data"`
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	if decoder.Decode(&envelope) != nil || decoder.Decode(new(any)) != io.EOF {
		return ConnectEvent{}, ErrInput
	}
	live := platform.Live()
	if !eventIDPattern.MatchString(envelope.ID) || envelope.Object != "event" || envelope.Type == "" || envelope.Created <= 0 ||
		envelope.LiveMode == nil || *envelope.LiveMode != live || !accountPattern.MatchString(envelope.Account) {
		return ConnectEvent{}, ErrInput
	}
	event := ConnectEvent{ID: envelope.ID, Type: envelope.Type, Account: envelope.Account, LiveMode: live, Created: envelope.Created}
	switch {
	case connectCheckoutEvents[envelope.Type]:
		if json.Unmarshal(envelope.Data.Object, &event.Session) != nil || event.Session.Object != "checkout.session" ||
			!sessionIDValid(event.Session.ID, live) || event.Session.LiveMode == nil || *event.Session.LiveMode != live {
			return ConnectEvent{}, ErrInput
		}
	case envelope.Type == "account.updated":
		var object accountObjectJSON
		if json.Unmarshal(envelope.Data.Object, &object) != nil {
			return ConnectEvent{}, ErrInput
		}
		account, err := object.account(envelope.Account, "", live)
		if err != nil {
			return ConnectEvent{}, ErrInput
		}
		event.AccountObject = &account
	case envelope.Type == "refund.updated" || envelope.Type == "refund.failed":
		// Only the shape is checked here; the storefront matches the refund to
		// its stored account, intent, amount and currency before using it.
		var refund CustomerRefund
		if json.Unmarshal(envelope.Data.Object, &refund) != nil || refund.Object != "refund" || !refundPattern.MatchString(refund.ID) {
			return ConnectEvent{}, ErrInput
		}
		event.Refund = &refund
	case envelope.Type == "account.application.deauthorized":
	default:
		return ConnectEvent{}, ErrNotFound
	}
	return event, nil
}

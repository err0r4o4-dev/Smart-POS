package stripe

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
)

var connectedCharge = CustomerCharge{
	OrganizationID: testScope.OrganizationID,
	OrderID:        testKey,
	Slug:           "test-shop",
	AmountMinor:    2000,
	ExpiresAt:      time.Unix(1800001860, 0),
	Account:        "acct_shop",
}

func connectedSessionObject() map[string]any {
	session := customerSessionObject()
	session["expires_at"] = connectedCharge.ExpiresAt.Unix()
	return session
}

func TestConnectedCheckoutSendsAccountHeader(test *testing.T) {
	var calls []string
	platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
		if request.Header.Get("Stripe-Account") != "acct_shop" {
			test.Fatalf("%s %s without connected account header", request.Method, request.URL.Path)
		}
		calls = append(calls, request.Method+" "+request.URL.Path)
		if request.Method == http.MethodPost && request.URL.Path == "/v1/checkout/sessions" {
			if err := request.ParseForm(); err != nil {
				test.Fatal(err)
			}
			if request.Form.Get("payment_method_types[0]") != "promptpay" || request.Form.Get("payment_method_types[1]") != "" {
				test.Fatal("connected checkout must offer exactly PromptPay")
			}
			for field := range request.Form {
				if strings.Contains(field, "transfer_data") || strings.Contains(field, "on_behalf_of") || strings.Contains(field, "application_fee") {
					test.Fatalf("connected checkout must not move funds through the platform: %s", field)
				}
			}
			if request.Header.Get("Idempotency-Key") == "" {
				test.Fatal("connected checkout create must be idempotent")
			}
		}
		session := connectedSessionObject()
		if strings.HasSuffix(request.URL.Path, "/expire") {
			session["status"], session["url"] = "expired", nil
		}
		return stripeResponse(session), nil
	})
	if _, err := platform.CreateConnectedCheckout(context.Background(), connectedCharge); err != nil {
		test.Fatal(err)
	}
	if _, err := platform.RetrieveConnectedCheckout(context.Background(), connectedCharge, testSessionID); err != nil {
		test.Fatal(err)
	}
	expired, err := platform.ExpireConnectedCheckout(context.Background(), connectedCharge, testSessionID)
	if err != nil || expired.Status != "expired" {
		test.Fatalf("expire: %+v %v", expired, err)
	}
	want := []string{"POST /v1/checkout/sessions", "GET /v1/checkout/sessions/" + testSessionID, "POST /v1/checkout/sessions/" + testSessionID + "/expire"}
	if strings.Join(calls, "|") != strings.Join(want, "|") {
		test.Fatalf("calls = %q", calls)
	}
}

func TestConnectedCheckoutRequiresAccountAndMode(test *testing.T) {
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		test.Fatal("invalid connected charge reached Stripe")
		return nil, nil
	})
	for name, change := range map[string]func(*CustomerCharge){
		"empty account":     func(charge *CustomerCharge) { charge.Account = "" },
		"malformed account": func(charge *CustomerCharge) { charge.Account = "acct_bad/x" },
		"live charge":       func(charge *CustomerCharge) { charge.Live = true },
	} {
		test.Run(name, func(test *testing.T) {
			charge := connectedCharge
			change(&charge)
			if _, err := platform.CreateConnectedCheckout(context.Background(), charge); !errors.Is(err, ErrInput) {
				test.Fatalf("create: %v", err)
			}
			if _, err := platform.RetrieveConnectedCheckout(context.Background(), charge, testSessionID); !errors.Is(err, ErrInput) {
				test.Fatalf("retrieve: %v", err)
			}
			if _, err := platform.ExpireConnectedCheckout(context.Background(), charge, testSessionID); !errors.Is(err, ErrInput) {
				test.Fatalf("expire: %v", err)
			}
		})
	}
}

func TestConnectedCheckoutRejectsLiveMismatch(test *testing.T) {
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		session := connectedSessionObject()
		session["livemode"] = true
		session["id"] = "cs_live_synthetic"
		session["url"] = "https://checkout.stripe.com/c/pay/cs_live_synthetic"
		return stripeResponse(session), nil
	})
	if _, err := platform.CreateConnectedCheckout(context.Background(), connectedCharge); !errors.Is(err, ErrConflict) {
		test.Fatalf("live session on test platform: %v", err)
	}
}

func TestConnectedFingerprintBindsAccount(test *testing.T) {
	platform := testPlatform(test, nil)
	first, err := platform.CustomerRequestFingerprint(connectedCharge)
	if err != nil {
		test.Fatal(err)
	}
	other := connectedCharge
	other.Account = "acct_other"
	second, err := platform.CustomerRequestFingerprint(other)
	if err != nil || first == second {
		test.Fatal("connected fingerprint must change with the account")
	}
}

func TestConnectedPaidAtUsesSucceededChargeTime(test *testing.T) {
	charge := func(change func(map[string]any)) map[string]any {
		value := map[string]any{"object": "charge", "status": "succeeded", "paid": true, "captured": true, "amount": connectedCharge.AmountMinor,
			"currency": "thb", "created": 1800001000, "payment_intent": "pi_synthetic"}
		if change != nil {
			change(value)
		}
		return value
	}
	for _, item := range []struct {
		name   string
		intent map[string]any
		ok     bool
	}{
		{"succeeded", map[string]any{"latest_charge": charge(nil)}, true},
		{"intent processing", map[string]any{"status": "processing", "latest_charge": charge(nil)}, false},
		{"charge pending", map[string]any{"latest_charge": charge(func(value map[string]any) { value["status"] = "pending" })}, false},
		{"amount differs", map[string]any{"latest_charge": charge(func(value map[string]any) { value["amount"] = 1 })}, false},
		{"other intent", map[string]any{"latest_charge": charge(func(value map[string]any) { value["payment_intent"] = "pi_other" })}, false},
		{"no charge", map[string]any{"latest_charge": nil}, false},
	} {
		test.Run(item.name, func(test *testing.T) {
			platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
				if request.Header.Get("Stripe-Account") != "acct_shop" || request.URL.Path != "/v1/payment_intents/pi_synthetic" || request.URL.Query().Get("expand[]") != "latest_charge" {
					test.Fatalf("unexpected request %s %s", request.URL, request.Header.Get("Stripe-Account"))
				}
				value := map[string]any{"id": "pi_synthetic", "object": "payment_intent", "livemode": false, "status": "succeeded"}
				for key, field := range item.intent {
					value[key] = field
				}
				return stripeResponse(value), nil
			})
			paidAt, err := platform.PaidAt(context.Background(), connectedCharge, "pi_synthetic")
			if item.ok != (err == nil) || (item.ok && paidAt.Unix() != 1800001000) {
				test.Fatalf("paidAt=%v err=%v", paidAt, err)
			}
		})
	}
}

func connectEventBody(test *testing.T, change func(map[string]any)) []byte {
	test.Helper()
	session := connectedSessionObject()
	session["status"], session["payment_status"], session["payment_intent"], session["url"] = "complete", "paid", "pi_synthetic", nil
	event := map[string]any{"id": "evt_connect", "object": "event", "type": "checkout.session.completed", "livemode": false,
		"account": "acct_shop", "created": webhookNow.Unix(), "data": map[string]any{"object": session}}
	if change != nil {
		change(event)
	}
	body, err := json.Marshal(event)
	if err != nil {
		test.Fatal(err)
	}
	return body
}

func TestVerifyConnectEventRequiresAccountAndMode(test *testing.T) {
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		test.Fatal("verification must not call Stripe")
		return nil, nil
	})
	verify := func(body []byte) (ConnectEvent, error) {
		return platform.VerifyConnectEvent(body, signedCustomerBody(body, webhookNow, connectWebhookSecret), webhookNow)
	}
	event, err := verify(connectEventBody(test, nil))
	if err != nil || event.Account != "acct_shop" || event.Type != "checkout.session.completed" || event.Session.PaymentStatus != "paid" || event.LiveMode {
		test.Fatalf("valid connect event: %+v %v", event, err)
	}
	for name, change := range map[string]func(map[string]any){
		"missing account":   func(value map[string]any) { delete(value, "account") },
		"malformed account": func(value map[string]any) { value["account"] = "acct_bad/x" },
		"live event":        func(value map[string]any) { value["livemode"] = true },
		"live session": func(value map[string]any) {
			value["data"].(map[string]any)["object"].(map[string]any)["livemode"] = true
		},
	} {
		test.Run(name, func(test *testing.T) {
			if _, err := verify(connectEventBody(test, change)); !errors.Is(err, ErrInput) {
				test.Fatalf("expected input rejection, got %v", err)
			}
		})
	}
	body := connectEventBody(test, nil)
	if _, err = platform.VerifyConnectEvent(body, signedCustomerBody(body, webhookNow, customerWebhookSecret), webhookNow); !errors.Is(err, ErrInput) {
		test.Fatalf("wrong signing secret accepted: %v", err)
	}
	ignored := connectEventBody(test, func(value map[string]any) {
		value["type"] = "payment_intent.created"
		value["data"] = map[string]any{"object": map[string]any{"id": "pi_x", "object": "payment_intent"}}
	})
	if _, err = verify(ignored); !errors.Is(err, ErrNotFound) {
		test.Fatalf("unsupported type must be ignorable: %v", err)
	}
	account := connectEventBody(test, func(value map[string]any) {
		value["type"] = "account.updated"
		value["data"] = map[string]any{"object": accountObject("acct_shop", testScope.OrganizationID)}
	})
	if event, err = verify(account); err != nil || event.Type != "account.updated" || event.AccountObject == nil || event.AccountObject.ID != "acct_shop" {
		test.Fatalf("account.updated: %+v %v", event, err)
	}
	foreign := connectEventBody(test, func(value map[string]any) {
		value["type"] = "account.updated"
		value["data"] = map[string]any{"object": accountObject("acct_other", testScope.OrganizationID)}
	})
	if _, err = verify(foreign); !errors.Is(err, ErrInput) {
		test.Fatalf("account object must match event account: %v", err)
	}
	deauthorized := connectEventBody(test, func(value map[string]any) {
		value["type"] = "account.application.deauthorized"
		value["data"] = map[string]any{"object": map[string]any{"id": "ca_synthetic", "object": "application"}}
	})
	if event, err = verify(deauthorized); err != nil || event.Type != "account.application.deauthorized" || event.Account != "acct_shop" {
		test.Fatalf("deauthorized: %+v %v", event, err)
	}
	for _, kind := range []string{"checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"} {
		body := connectEventBody(test, func(value map[string]any) { value["type"] = kind })
		if event, err = verify(body); err != nil || event.Type != kind {
			test.Fatalf("%s: %v", kind, err)
		}
	}
}

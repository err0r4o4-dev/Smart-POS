package stripe

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"testing"
)

var connectedRefundCharge = func() CustomerRefundCharge {
	charge := refundCharge
	charge.Account = "acct_shop"
	return charge
}()

func TestCustomerRefundUsesConnectedAccount(test *testing.T) {
	var keys []string
	var calls []string
	platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
		if request.Header.Get("Stripe-Account") != "acct_shop" {
			test.Fatalf("%s %s without the attempt's connected account", request.Method, request.URL.Path)
		}
		calls = append(calls, request.Method+" "+request.URL.Path)
		if request.Method == http.MethodPost {
			body, err := io.ReadAll(request.Body)
			if err != nil {
				test.Fatal(err)
			}
			keys = append(keys, request.Header.Get("Idempotency-Key"))
			mac := hmac.New(sha256.New, []byte("sk_test_synthetic"))
			mac.Write([]byte(request.Method + " " + request.URL.String() + "\n" + request.Header.Get("Stripe-Version") + "\n" + request.Header.Get("Idempotency-Key") + "\n" + string(body) + "\nStripe-Account: acct_shop"))
			fingerprint, err := freshPlatform(test).CustomerRefundFingerprint(connectedRefundCharge)
			if err != nil || fingerprint != hex.EncodeToString(mac.Sum(nil)) {
				test.Fatalf("connected refund fingerprint does not bind the actual request: %v", err)
			}
		}
		return stripeResponse(customerRefundFixture()), nil
	})
	for range 2 {
		if _, err := platform.CreateCustomerRefund(context.Background(), connectedRefundCharge); err != nil {
			test.Fatal(err)
		}
	}
	if _, err := platform.RetrieveCustomerRefund(context.Background(), connectedRefundCharge, "re_customerRefund"); err != nil {
		test.Fatal(err)
	}
	if len(keys) != 2 || keys[0] == "" || keys[0] != keys[1] {
		test.Fatalf("connected refund idempotency key must be stable: %q", keys)
	}
	if len(calls) != 3 || calls[2] != "GET /v1/refunds/re_customerRefund" {
		test.Fatalf("calls = %q", calls)
	}
	connected, err := platform.CustomerRefundFingerprint(connectedRefundCharge)
	if err != nil {
		test.Fatal(err)
	}
	other := connectedRefundCharge
	other.Account = "acct_other"
	if changed, err := platform.CustomerRefundFingerprint(other); err != nil || changed == connected {
		test.Fatalf("refund identity must bind the connected account: %v", err)
	}
	refuse := testPlatform(test, func(*http.Request) (*http.Response, error) {
		test.Fatal("refund without its bound account or mode reached Stripe")
		return nil, nil
	})
	missing := connectedRefundCharge
	missing.Account = ""
	live := connectedRefundCharge
	live.Live = true
	malformed := connectedRefundCharge
	malformed.Account = "acct_bad/x"
	for name, charge := range map[string]CustomerRefundCharge{"missing account": missing, "live on test platform": live, "malformed account": malformed} {
		if _, err := refuse.CreateCustomerRefund(context.Background(), charge); !errors.Is(err, ErrInput) {
			test.Fatalf("%s create: %v", name, err)
		}
		if _, err := refuse.RetrieveCustomerRefund(context.Background(), charge, "re_customerRefund"); !errors.Is(err, ErrInput) {
			test.Fatalf("%s retrieve: %v", name, err)
		}
		if _, err := refuse.CustomerRefundFingerprint(charge); !errors.Is(err, ErrInput) {
			test.Fatalf("%s fingerprint: %v", name, err)
		}
	}
}

// freshPlatform returns a test platform used inside the transport closure; the
// fingerprint check needs the same secret and origin as the request sender.
func freshPlatform(test *testing.T) *Platform {
	test.Helper()
	value, err := NewPlatform("sk_test_synthetic", connectWebhookSecret, ModeTest, "http://localhost:8088")
	if err != nil {
		test.Fatal(err)
	}
	return value
}

func TestLegacyRefundClientRefusesConnectedCharge(test *testing.T) {
	gateway, err := NewSandbox("sk_test_syntheticRefundWire", "http://localhost:8088")
	if err != nil {
		test.Fatal(err)
	}
	client, err := NewCustomerClient(gateway, customerWebhookSecret, true)
	if err != nil {
		test.Fatal(err)
	}
	gateway.http.Transport = roundTripFunc(func(request *http.Request) (*http.Response, error) {
		test.Fatal("connected refund reached the platform account")
		return nil, nil
	})
	if _, err = client.CreateCustomerRefund(context.Background(), connectedRefundCharge); !errors.Is(err, ErrInput) {
		test.Fatalf("legacy create: %v", err)
	}
	if _, err = client.RetrieveCustomerRefund(context.Background(), connectedRefundCharge, "re_customerRefund"); !errors.Is(err, ErrInput) {
		test.Fatalf("legacy retrieve: %v", err)
	}
	if _, err = client.CustomerRefundFingerprint(connectedRefundCharge); !errors.Is(err, ErrInput) {
		test.Fatalf("legacy fingerprint: %v", err)
	}
}

func TestVerifyConnectRefundEvents(test *testing.T) {
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		test.Fatal("verification must not call Stripe")
		return nil, nil
	})
	refundObject := func() map[string]any {
		refund := customerRefundFixture()
		return map[string]any{"id": refund.ID, "object": "refund", "status": "pending", "amount": refund.AmountMinor, "currency": "thb",
			"payment_intent": refund.PaymentIntent, "metadata": refund.Metadata}
	}
	for _, kind := range []string{"refund.updated", "refund.failed"} {
		body := connectEventBody(test, func(value map[string]any) {
			value["type"] = kind
			value["data"] = map[string]any{"object": refundObject()}
		})
		event, err := platform.VerifyConnectEvent(body, signedCustomerBody(body, webhookNow, connectWebhookSecret), webhookNow)
		if err != nil || event.Type != kind || event.Refund == nil || event.Refund.ID != "re_customerRefund" || event.Account != "acct_shop" {
			test.Fatalf("%s: %+v %v", kind, event, err)
		}
	}
	for name, change := range map[string]func(map[string]any){
		"wrong object": func(value map[string]any) { value["object"] = "charge" },
		"bad id":       func(value map[string]any) { value["id"] = "ch_notarefund" },
	} {
		object := refundObject()
		change(object)
		body := connectEventBody(test, func(value map[string]any) {
			value["type"] = "refund.updated"
			value["data"] = map[string]any{"object": object}
		})
		if _, err := platform.VerifyConnectEvent(body, signedCustomerBody(body, webhookNow, connectWebhookSecret), webhookNow); !errors.Is(err, ErrInput) {
			test.Fatalf("%s: %v", name, err)
		}
	}
}

func TestConnectedCheckoutLineItemNamesTheOrderWithoutTestWording(test *testing.T) {
	connected := checkoutForm("http://localhost:8088", connectedCharge).Get("line_items[0][price_data][product_data][name]")
	if connected != "Order "+connectedCharge.OrderID {
		test.Fatalf("connected line item = %q", connected)
	}
	legacy := connectedCharge
	legacy.Account = ""
	// Legacy platform test dispatches keep their exact form so retries replay.
	if name := checkoutForm("http://localhost:8088", legacy).Get("line_items[0][price_data][product_data][name]"); name != "SmartPOS test order "+legacy.OrderID {
		test.Fatalf("legacy line item changed: %q", name)
	}
}

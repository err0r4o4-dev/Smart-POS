package stripe

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

const connectWebhookSecret = "whsec_synthetic_connect_test_only"
const otherOrganization = "44444444-4444-4444-8444-444444444444"

func testPlatform(test *testing.T, transport roundTripFunc) *Platform {
	test.Helper()
	platform, err := NewPlatform("sk_test_synthetic", connectWebhookSecret, ModeTest, "http://localhost:8088")
	if err != nil {
		test.Fatal(err)
	}
	platform.client.http.Transport = transport
	return platform
}

func accountObject(id, org string) map[string]any {
	return map[string]any{
		"id": id, "object": "account", "charges_enabled": false, "details_submitted": false, "payouts_enabled": false,
		"capabilities": map[string]any{}, "metadata": map[string]string{"smartpos_purpose": "restaurant_payments", "organization_id": org},
		"external_accounts": map[string]any{"object": "list", "data": []any{}},
	}
}

func TestRequestAsSetsStripeAccountHeader(test *testing.T) {
	var headers []string
	platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
		headers = append(headers, request.Header.Get("Stripe-Account"))
		return stripeResponse(map[string]any{"id": "x"}), nil
	})
	var result map[string]any
	if _, err := platform.client.requestAs(context.Background(), "acct_123", http.MethodGet, "/checkout/sessions/x", "", nil, &result); err != nil {
		test.Fatal(err)
	}
	if _, err := platform.client.requestAs(context.Background(), "", http.MethodGet, "/checkout/sessions/x", "", nil, &result); err != nil {
		test.Fatal(err)
	}
	if len(headers) != 2 || headers[0] != "acct_123" || headers[1] != "" {
		test.Fatalf("Stripe-Account headers = %q", headers)
	}
}

func TestRequestAsRejectsMalformedAccountBeforeNetwork(test *testing.T) {
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		test.Fatal("malformed connected account reached Stripe")
		return nil, nil
	})
	for _, account := range []string{"acct_", "acct_a/b", "acct_x\r\nX-Evil: 1", "cus_123", strings.Repeat("a", 300)} {
		var result map[string]any
		if _, err := platform.client.requestAs(context.Background(), account, http.MethodGet, "/accounts", "", nil, &result); !errors.Is(err, ErrInput) {
			test.Fatalf("%q: %v", account, err)
		}
	}
}

func TestCreateConnectedAccountForm(test *testing.T) {
	var keys []string
	platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
		if request.Method != http.MethodPost || request.URL.String() != "https://api.stripe.com/v1/accounts" {
			test.Fatalf("unexpected endpoint %s %s", request.Method, request.URL)
		}
		if request.Header.Get("Stripe-Account") != "" {
			test.Fatal("account creation must run as the platform")
		}
		if err := request.ParseForm(); err != nil {
			test.Fatal(err)
		}
		for field, expected := range map[string]string{
			"country": "TH", "metadata[smartpos_purpose]": "restaurant_payments",
			// Stripe only grants promptpay_payments when card_payments and transfers are requested with it.
			"capabilities[promptpay_payments][requested]": "true", "capabilities[card_payments][requested]": "true", "capabilities[transfers][requested]": "true",
		} {
			if request.Form.Get(field) != expected {
				test.Fatalf("field %s = %q", field, request.Form.Get(field))
			}
		}
		if org := request.Form.Get("metadata[organization_id]"); org != testScope.OrganizationID && org != otherOrganization {
			test.Fatalf("organization metadata = %q", org)
		}
		for field := range request.Form {
			if field == "type" || strings.HasPrefix(field, "controller") || strings.Contains(field, "fee") {
				test.Fatalf("account creation must use Standard-equivalent defaults, got %s", field)
			}
		}
		keys = append(keys, request.Header.Get("Idempotency-Key"))
		return stripeResponse(accountObject("acct_shop", request.Form.Get("metadata[organization_id]"))), nil
	})
	account, err := platform.CreateConnectedAccount(context.Background(), testScope.OrganizationID)
	if err != nil {
		test.Fatal(err)
	}
	if account.ID != "acct_shop" || account.LiveMode || account.ChargesEnabled || account.ReadyForPromptPay() {
		test.Fatalf("unexpected account %+v", account)
	}
	if _, err = platform.CreateConnectedAccount(context.Background(), testScope.OrganizationID); err != nil {
		test.Fatal(err)
	}
	if _, err = platform.CreateConnectedAccount(context.Background(), otherOrganization); err != nil {
		test.Fatal(err)
	}
	if len(keys) != 3 || keys[0] == "" || keys[0] != keys[1] || keys[0] == keys[2] || strings.Contains(keys[0], testScope.OrganizationID) {
		test.Fatalf("account creation key must be stable per organization and opaque: %q", keys)
	}
}

func TestCreateConnectedAccountRejectsMismatchedResponses(test *testing.T) {
	for name, change := range map[string]func(map[string]any){
		"live response on test platform": func(value map[string]any) { value["livemode"] = true },
		"foreign organization metadata": func(value map[string]any) {
			value["metadata"] = map[string]string{"smartpos_purpose": "restaurant_payments", "organization_id": otherOrganization}
		},
		"not an account":    func(value map[string]any) { value["object"] = "customer" },
		"malformed account": func(value map[string]any) { value["id"] = "acct_bad/id" },
	} {
		test.Run(name, func(test *testing.T) {
			platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
				value := accountObject("acct_shop", testScope.OrganizationID)
				change(value)
				return stripeResponse(value), nil
			})
			if _, err := platform.CreateConnectedAccount(context.Background(), testScope.OrganizationID); !errors.Is(err, ErrConflict) {
				test.Fatalf("expected conflict, got %v", err)
			}
		})
	}
}

func TestConnectedAccountCallsRequireEnabledPlatformAndValidInput(test *testing.T) {
	disabled, err := NewPlatform("", "", ModeOff, "http://localhost:8088")
	if err != nil {
		test.Fatal(err)
	}
	if _, err = disabled.CreateConnectedAccount(context.Background(), testScope.OrganizationID); !errors.Is(err, ErrUnavailable) {
		test.Fatalf("disabled platform: %v", err)
	}
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		test.Fatal("invalid input reached Stripe")
		return nil, nil
	})
	if _, err = platform.CreateConnectedAccount(context.Background(), "not-a-uuid"); !errors.Is(err, ErrInput) {
		test.Fatalf("invalid organization: %v", err)
	}
	if _, err = platform.AccountOnboardingLink(context.Background(), "acct_bad/x", testScope.OrganizationID, ReturnToSetup); !errors.Is(err, ErrInput) {
		test.Fatalf("invalid account link account: %v", err)
	}
	if _, err = platform.AccountOnboardingLink(context.Background(), "acct_shop", testScope.OrganizationID, OnboardingReturn("https://evil.test")); !errors.Is(err, ErrInput) {
		test.Fatalf("unknown return target: %v", err)
	}
	if _, err = platform.RetrieveConnectedAccount(context.Background(), "acct_"); !errors.Is(err, ErrInput) {
		test.Fatalf("invalid retrieve account: %v", err)
	}
}

func TestAccountOnboardingLinkURLChecks(test *testing.T) {
	for _, item := range []struct {
		name, url string
		valid     bool
	}{
		{"hosted onboarding", "https://connect.stripe.com/setup/s/acct_shop/abc", true},
		{"plain http", "http://connect.stripe.com/setup/s/abc", false},
		{"other host", "https://connect.stripe.com.evil.test/setup/s/abc", false},
		{"credentials", "https://user:pass@connect.stripe.com/setup/s/abc", false},
		{"explicit port", "https://connect.stripe.com:443/setup/s/abc", false},
		{"missing", "", false},
	} {
		test.Run(item.name, func(test *testing.T) {
			platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
				if request.Method != http.MethodPost || request.URL.String() != "https://api.stripe.com/v1/account_links" {
					test.Fatalf("unexpected endpoint %s %s", request.Method, request.URL)
				}
				if request.Header.Get("Idempotency-Key") != "" || request.Header.Get("Stripe-Account") != "" {
					test.Fatal("account links are single-use and created as the platform")
				}
				if err := request.ParseForm(); err != nil {
					test.Fatal(err)
				}
				for field, expected := range map[string]string{
					"account": "acct_shop", "type": "account_onboarding",
					"return_url": "http://localhost:8088/setup?stripe=return", "refresh_url": "http://localhost:8088/setup?stripe=refresh",
				} {
					if request.Form.Get(field) != expected {
						test.Fatalf("field %s = %q", field, request.Form.Get(field))
					}
				}
				return stripeResponse(map[string]any{"object": "account_link", "url": item.url, "expires_at": 1800000000}), nil
			})
			link, err := platform.AccountOnboardingLink(context.Background(), "acct_shop", testScope.OrganizationID, ReturnToSetup)
			if item.valid {
				if err != nil || link != item.url {
					test.Fatalf("link=%q err=%v", link, err)
				}
				return
			}
			if !errors.Is(err, ErrUnavailable) || link != "" {
				test.Fatalf("unsafe link accepted: %q %v", link, err)
			}
		})
	}
}

// A launched store connects from /settings, so Stripe must return there; the
// target is a fixed allowlisted page, never a caller-supplied URL.
func TestAccountOnboardingLinkReturnsToSettings(test *testing.T) {
	platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
		if err := request.ParseForm(); err != nil {
			test.Fatal(err)
		}
		if request.Form.Get("return_url") != "http://localhost:8088/settings?stripe=return" ||
			request.Form.Get("refresh_url") != "http://localhost:8088/settings?stripe=refresh" {
			test.Fatalf("return=%q refresh=%q", request.Form.Get("return_url"), request.Form.Get("refresh_url"))
		}
		return stripeResponse(map[string]any{"object": "account_link", "url": "https://connect.stripe.com/setup/s/acct_shop/abc"}), nil
	})
	if _, err := platform.AccountOnboardingLink(context.Background(), "acct_shop", testScope.OrganizationID, ReturnToSettings); err != nil {
		test.Fatal(err)
	}
}

func TestRetrieveConnectedAccountMasksBank(test *testing.T) {
	platform := testPlatform(test, func(request *http.Request) (*http.Response, error) {
		if request.Method != http.MethodGet || request.URL.String() != "https://api.stripe.com/v1/accounts/acct_shop" {
			test.Fatalf("unexpected endpoint %s %s", request.Method, request.URL)
		}
		value := accountObject("acct_shop", testScope.OrganizationID)
		value["charges_enabled"], value["payouts_enabled"], value["details_submitted"] = true, true, true
		value["capabilities"] = map[string]any{"promptpay_payments": "active", "card_payments": "inactive"}
		value["external_accounts"] = map[string]any{"object": "list", "data": []any{
			map[string]any{"object": "bank_account", "currency": "usd", "default_for_currency": true, "last4": "9999", "bank_name": "OTHER BANK"},
			map[string]any{"object": "bank_account", "currency": "thb", "default_for_currency": false, "last4": "8888", "bank_name": "SECOND BANK"},
			map[string]any{"object": "bank_account", "currency": "thb", "default_for_currency": true, "last4": "1234", "bank_name": "KASIKORNBANK", "account_number": "0001234567890", "routing_number": "004"},
		}}
		return stripeResponse(value), nil
	})
	account, err := platform.RetrieveConnectedAccount(context.Background(), "acct_shop")
	if err != nil {
		test.Fatal(err)
	}
	if account.PayoutBankLast4 != "1234" || account.PayoutBankName != "KASIKORNBANK" {
		test.Fatalf("payout bank = %q %q", account.PayoutBankName, account.PayoutBankLast4)
	}
	if !account.ChargesEnabled || !account.PayoutsEnabled || !account.DetailsSubmitted || account.PromptPay != "active" || !account.ReadyForPromptPay() {
		test.Fatalf("readiness not reported: %+v", account)
	}
	if strings.Contains(account.PayoutBankName+account.PayoutBankLast4, "0001234567890") {
		test.Fatal("full bank account number leaked")
	}
}

func TestRetrieveConnectedAccountReadiness(test *testing.T) {
	for _, item := range []struct {
		name      string
		change    func(map[string]any)
		ready     bool
		bankShown bool
		conflict  bool
		bankLast4 string
		promptPay string
	}{
		{"no thb default bank", func(value map[string]any) {
			value["external_accounts"] = map[string]any{"object": "list", "data": []any{
				map[string]any{"object": "bank_account", "currency": "thb", "default_for_currency": false, "last4": "1234", "bank_name": "KASIKORNBANK"},
			}}
		}, true, false, false, "", "active"},
		{"malformed last4 hidden", func(value map[string]any) {
			value["external_accounts"] = map[string]any{"object": "list", "data": []any{
				map[string]any{"object": "bank_account", "currency": "thb", "default_for_currency": true, "last4": "12a4", "bank_name": "KASIKORNBANK"},
			}}
		}, true, false, false, "", "active"},
		{"promptpay pending", func(value map[string]any) {
			value["capabilities"] = map[string]any{"promptpay_payments": "pending"}
		}, false, true, false, "1234", "pending"},
		{"payouts disabled", func(value map[string]any) { value["payouts_enabled"] = false }, false, true, false, "1234", "active"},
		{"different account returned", func(value map[string]any) { value["id"] = "acct_other" }, false, false, true, "", ""},
	} {
		test.Run(item.name, func(test *testing.T) {
			platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
				value := accountObject("acct_shop", testScope.OrganizationID)
				value["charges_enabled"], value["payouts_enabled"], value["details_submitted"] = true, true, true
				value["capabilities"] = map[string]any{"promptpay_payments": "active"}
				value["external_accounts"] = map[string]any{"object": "list", "data": []any{
					map[string]any{"object": "bank_account", "currency": "thb", "default_for_currency": true, "last4": "1234", "bank_name": "KASIKORNBANK"},
				}}
				item.change(value)
				return stripeResponse(value), nil
			})
			account, err := platform.RetrieveConnectedAccount(context.Background(), "acct_shop")
			if item.conflict {
				if !errors.Is(err, ErrConflict) {
					test.Fatalf("expected conflict, got %v", err)
				}
				return
			}
			if err != nil {
				test.Fatal(err)
			}
			if account.ReadyForPromptPay() != item.ready || account.PromptPay != item.promptPay || account.PayoutBankLast4 != item.bankLast4 || (account.PayoutBankName != "") != item.bankShown {
				test.Fatalf("unexpected readiness %+v", account)
			}
		})
	}
}

func TestConnectProviderFailureIsUnavailable(test *testing.T) {
	platform := testPlatform(test, func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusBadGateway, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"private"}}`))}, nil
	})
	_, err := platform.RetrieveConnectedAccount(context.Background(), "acct_shop")
	if !errors.Is(err, ErrUnavailable) || strings.Contains(err.Error(), "private") {
		test.Fatalf("provider failure must be sanitized: %v", err)
	}
}

package storefront

import (
	"smartpos/api/internal/modules/organization"
	"strings"
	"testing"
	"time"
)

func TestOrderInputValidation(t *testing.T) {
	valid := OrderInput{Items: []ItemInput{{VariantID: "11111111-1111-4111-8111-111111111111", Quantity: "1.000"}}, QuoteID: strings.Repeat("a", 64), AccessToken: strings.Repeat("b", 64), CustomerName: "  ลูกค้า  ", ContactPhone: " 081-234-5678 "}
	if err := valid.validate(); err != nil {
		t.Fatal(err)
	}
	if valid.CustomerName != "ลูกค้า" || valid.ContactPhone != "081-234-5678" {
		t.Fatal("contact must be normalized")
	}
	for name, change := range map[string]func(*OrderInput){
		"missing token":     func(input *OrderInput) { input.AccessToken = "" },
		"short token":       func(input *OrderInput) { input.AccessToken = "token" },
		"invalid phone":     func(input *OrderInput) { input.ContactPhone = "<script>" },
		"empty name":        func(input *OrderInput) { input.CustomerName = " " },
		"control character": func(input *OrderInput) { input.CustomerNote = "a\x00b" },
		"oversized note":    func(input *OrderInput) { input.CustomerNote = strings.Repeat("ก", 1001) },
		"empty cart":        func(input *OrderInput) { input.Items = nil },
		"duplicate variant": func(input *OrderInput) { input.Items = append(input.Items, input.Items[0]) },
		"invalid variant":   func(input *OrderInput) { input.Items = []ItemInput{{VariantID: "foreign", Quantity: "1"}} },
	} {
		t.Run(name, func(t *testing.T) {
			input := valid
			input.Items = append([]ItemInput{}, valid.Items...)
			change(&input)
			if input.validate() == nil {
				t.Fatal("invalid input accepted")
			}
		})
	}
}

func TestOrderInputPaymentMethod(t *testing.T) {
	base := OrderInput{Items: []ItemInput{{VariantID: "11111111-1111-4111-8111-111111111111", Quantity: "1.000"}}, QuoteID: strings.Repeat("a", 64), AccessToken: strings.Repeat("b", 64), CustomerName: "ลูกค้า", ContactPhone: "0812345678"}
	for _, tc := range []struct {
		name, method, fulfillment, want string
		ok                              bool
	}{
		{"legacy default is PromptPay", "", "PICKUP", "PROMPTPAY", true},
		{"PromptPay pickup", "PROMPTPAY", "PICKUP", "PROMPTPAY", true},
		{"cash pickup", "CASH", "PICKUP", "CASH", true},
		{"lower case normalized", "cash", "PICKUP", "CASH", true},
		{"cash delivery not supported yet", "CASH", "DELIVERY", "", false},
		{"bank transfer removed", "BANK_TRANSFER", "PICKUP", "", false},
		{"unknown", "CARD", "PICKUP", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := base
			input.Items = append([]ItemInput{}, base.Items...)
			input.PaymentMethod, input.Fulfillment = tc.method, tc.fulfillment
			if tc.fulfillment == "DELIVERY" {
				lat, lon := 13.75, 100.5
				input.DeliveryAddress, input.DeliveryLat, input.DeliveryLon = "Synthetic road", &lat, &lon
			}
			err := input.validate()
			if tc.ok != (err == nil) || (tc.ok && input.PaymentMethod != tc.want) {
				t.Fatalf("method=%q err=%v", input.PaymentMethod, err)
			}
		})
	}
}

func TestCashOrdersSkipPrepaymentGate(t *testing.T) {
	if !requiresPrepayment("PROMPTPAY") || requiresPrepayment("CASH") {
		t.Fatal("only PromptPay orders need a paid attempt before preparation")
	}
}

func TestSeparateSourceInputAndTerminalSelection(t *testing.T) {
	front := "11111111-1111-4111-8111-111111111111"
	back := "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"
	input := SettingsInput{Slug: "source-shop", Name: "Synthetic shop", TerminalID: front, OnlineTerminalID: back}
	if err := input.validate(); err != nil || input.OnlineTerminalID != strings.ToLower(back) {
		t.Fatalf("valid separate source: %+v error %v", input, err)
	}
	shop := Settings{TerminalID: front, OnlineTerminalID: input.OnlineTerminalID}
	if shop.orderTerminalID() != strings.ToLower(back) {
		t.Fatal("online terminal must override the front source")
	}
	shop.OnlineTerminalID = ""
	if shop.orderTerminalID() != front {
		t.Fatal("legacy shared-source configuration must be preserved")
	}
	for _, invalid := range []string{front, "not-a-terminal"} {
		input.OnlineTerminalID = invalid
		if input.validate() == nil {
			t.Fatalf("invalid separate source accepted: %s", invalid)
		}
	}
}
func TestGenerateRandomSlug(t *testing.T) {
	seen := map[string]struct{}{}
	for i := 0; i < 64; i++ {
		got, err := generateRandomSlug()
		if err != nil {
			t.Fatalf("generateRandomSlug failed: %v", err)
		}
		if !randomSlugPattern.MatchString(got) {
			t.Fatalf("generateRandomSlug() = %q, does not match %s", got, randomSlugPattern)
		}
		if !slugPattern.MatchString(got) || strings.HasSuffix(got, "-") || strings.Contains(got, "--") {
			t.Fatalf("generateRandomSlug() = %q, invalid under storefront slug constraints", got)
		}
		if _, dup := seen[got]; dup {
			t.Fatalf("duplicate random slug %q across 64 samples", got)
		}
		seen[got] = struct{}{}
	}
}

func TestStorefrontCoverValidation(t *testing.T) {
	for _, tc := range []struct {
		path string
		ok   bool
	}{
		{"", true},
		{"/images/market-sip-soi/v2/covers/market-test.webp", true},
		{"https://example.test/cover.webp", false},
		{"//example.test/cover.webp", false},
		{"/images/a/../cover.webp", false},
		{"/images/%2e%2e/cover.webp", false},
		{"/images/covers/cover.webp?secret=x", false},
		{"/images/covers/vector.svg", false},
	} {
		input := SettingsInput{Name: "Test store", CoverImageURL: &tc.path}
		if err := input.validate(); (err == nil) != tc.ok {
			t.Errorf("cover %q: valid=%v, got %v", tc.path, tc.ok, err)
		}
	}
}

func TestSettingsValidation(t *testing.T) {
	input := SettingsInput{Name: "ร้านทดสอบ", TerminalID: "11111111-1111-4111-8111-111111111111"}
	if input.validate() != nil {
		t.Fatal("valid settings without slug rejected")
	}
	// Legacy callers may still pass a slug string in JSON; validation must ignore
	// it (even malformed values) because the server owns slug assignment.
	for _, slug := range []string{"test-shop", "ab", "UPPERCASE", "shop--name", "shop-", "../shop", "ร้านค้า"} {
		next := input
		next.Slug = slug
		if next.validate() != nil {
			t.Fatalf("validation rejected ignored client slug %q", slug)
		}
		if next.Slug != "" {
			t.Fatalf("validation retained client slug %q as %q", slug, next.Slug)
		}
	}
	input.AcceptingOrders = true
	if input.validate() == nil {
		t.Fatal("unpublished shop accepts orders")
	}
}
func TestOrderTransitionsNeverCreatePaidState(t *testing.T) {
	states := []string{"PENDING", "PREPARING", "READY", "COMPLETED", "CANCELLED", "REJECTED", "EXPIRED"}
	for _, current := range states {
		if canTransition(current, "COMPLETED") {
			t.Fatal("staff transition must not fabricate sale")
		}
	}
	for _, terminal := range states[3:] {
		for _, next := range states {
			if canTransition(terminal, next) {
				t.Fatalf("terminal %s allowed %s", terminal, next)
			}
		}
	}
	if !canTransition("PENDING", "PREPARING") || !canTransition("PREPARING", "READY") || canTransition("PENDING", "READY") {
		t.Fatal("preparation flow invalid")
	}
}
func TestOrderExpiryDoesNotDropLinkedPaymentWork(t *testing.T) {
	now := time.Now()
	cart := "11111111-1111-4111-8111-111111111111"
	if effectiveStatus("READY", now, nil, now) != "EXPIRED" {
		t.Fatal("expiry boundary not respected")
	}
	if effectiveStatus("READY", now.Add(-time.Hour), &cart, now) != "READY" {
		t.Fatal("linked cart must be reconciled")
	}
	if effectiveStatus("COMPLETED", now.Add(-time.Hour), nil, now) != "COMPLETED" {
		t.Fatal("completed history changed")
	}
}
func TestBranchAuthorization(t *testing.T) {
	if !branchAllowed(organization.Member{Role: "OWNER"}, "branch") {
		t.Fatal("owner denied")
	}
	actor := organization.Member{Role: "CASHIER", BranchIDs: []string{"assigned"}}
	if !branchAllowed(actor, "assigned") || branchAllowed(actor, "foreign") {
		t.Fatal("branch scope violated")
	}
}
func TestTrackingHashAndFingerprint(t *testing.T) {
	token := strings.Repeat("a", 64)
	if accessHash(token) == token || len(accessHash(token)) != 64 || accessHash(token) == accessHash(strings.Repeat("b", 64)) {
		t.Fatal("tracking token must be stored hashed")
	}
	if digest(OrderInput{CustomerName: "one"}) == digest(OrderInput{CustomerName: "two"}) {
		t.Fatal("request fingerprint does not bind contact")
	}
}

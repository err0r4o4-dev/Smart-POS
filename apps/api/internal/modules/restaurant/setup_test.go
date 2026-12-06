package restaurant

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

func TestSetupRoutesAreRegistered(t *testing.T) {
	router := chi.NewRouter()
	(Handler{Service: &Service{}}).TenantRoutes(router)
	seen := map[string]bool{}
	if err := chi.Walk(router, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		seen[method+" "+route] = true
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for _, route := range []string{
		"GET /restaurant/menu/{variantId}/modifiers",
		"PUT /restaurant/menu/{variantId}/modifiers",
		"GET /restaurant/availability",
		"PUT /restaurant/availability",
		"GET /restaurant/setup",
		"PUT /restaurant/setup/profile",
		"PUT /restaurant/setup/services",
		"PUT /restaurant/setup/tables",
		"PUT /restaurant/setup/menu",
		"PUT /restaurant/setup/payments",
		"PUT /restaurant/setup/orders",
		"POST /restaurant/setup/complete",
		"PUT /restaurant/profile",
		"PUT /restaurant/services",
		"PUT /restaurant/payments",
	} {
		if !seen[route] {
			t.Fatalf("missing route %s", route)
		}
	}
}

func TestRestaurantProfileInputRejectsSetupOnlyFields(t *testing.T) {
	for _, body := range []string{
		`{"revision":1,"name":"Shop","contact_email":"","contact_phone":"","address":"x","service_modes":{"dine_in":true,"takeaway":false,"delivery":false}}`,
		`{"revision":1,"name":"Shop","contact_email":"","contact_phone":"","address":"x","business_type":"RETAIL"}`,
		`{"revision":1,"name":"Shop","contact_email":"","contact_phone":"","address":"x","code":"OTHER"}`,
		`{"revision":1,"name":"Shop","contact_email":"","contact_phone":"","address":"x","branch_id":"11111111-1111-4111-8111-111111111111"}`,
		// Omitted contact fields must not be read as "clear this value".
		`{"revision":1,"name":"Shop"}`,
		`{"revision":1,"name":"Shop","contact_email":"","contact_phone":""}`,
		`{"revision":1,"name":"Shop","contact_email":"","address":"x"}`,
	} {
		router := chi.NewRouter()
		Handler{Service: &Service{}}.TenantRoutes(router)
		req := httptest.NewRequest(http.MethodPut, "/restaurant/profile", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != http.StatusBadRequest {
			t.Fatalf("setup-only profile field accepted (%d): %s", res.Code, body)
		}
	}
}

func TestRestaurantProfileInputValidation(t *testing.T) {
	text := func(value string) *string { return &value }
	valid := RestaurantProfileInput{Revision: 1, Name: " Shop ", ContactEmail: text("owner@example.test"), ContactPhone: text("0800000000"), Address: text(" 1 Road ")}
	if err := valid.normalize(); err != nil || valid.Name != "Shop" || *valid.Address != "1 Road" {
		t.Fatalf("valid profile rejected: %v %q", err, valid.Name)
	}
	for name, change := range map[string]func(*RestaurantProfileInput){
		"blank name":       func(input *RestaurantProfileInput) { input.Name = " " },
		"bad email":        func(input *RestaurantProfileInput) { input.ContactEmail = text("not-email") },
		"missing revision": func(input *RestaurantProfileInput) { input.Revision = 0 },
		"missing email":    func(input *RestaurantProfileInput) { input.ContactEmail = nil },
		"missing phone":    func(input *RestaurantProfileInput) { input.ContactPhone = nil },
		"missing address":  func(input *RestaurantProfileInput) { input.Address = nil },
		"newline address":  func(input *RestaurantProfileInput) { input.Address = text("1 Road\nInjected") },
		"nul name":         func(input *RestaurantProfileInput) { input.Name = "Shop\x00" },
		"location address": func(input *RestaurantProfileInput) {
			input.Location = &SetupLocationInput{Address: "other", Confirmed: true}
		},
	} {
		t.Run(name, func(t *testing.T) {
			input := valid
			change(&input)
			if input.normalize() == nil {
				t.Fatal("invalid profile accepted")
			}
		})
	}
}

func TestRestaurantAdditionsRequireAnEnabledChoice(t *testing.T) {
	service := &Service{}
	if _, err := service.SaveRestaurantServices(nil, "", "", RestaurantServicesInput{Revision: 1}); !errors.Is(err, ErrInput) {
		t.Fatalf("empty service addition: %v", err)
	}
	if _, err := service.SaveRestaurantPayments(nil, "", "", RestaurantPaymentsInput{Revision: 1}); !errors.Is(err, ErrInput) {
		t.Fatalf("empty payment addition: %v", err)
	}
	for _, body := range []string{`{"revision":1,"cash":false}`, `{"revision":1,"card":true}`} {
		router := chi.NewRouter()
		Handler{Service: service}.TenantRoutes(router)
		req := httptest.NewRequest(http.MethodPut, "/restaurant/payments", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != http.StatusBadRequest {
			t.Fatalf("payment body %s status %d", body, res.Code)
		}
	}
}

func TestStripeOnboardingReturnTarget(t *testing.T) {
	router := chi.NewRouter()
	Handler{Service: &Service{}}.TenantRoutes(router)
	for _, tc := range []struct {
		query string
		want  int
	}{
		{"", 503},
		{"?return_to=setup", 503},
		{"?return_to=settings", 503},
		{"?return_to=https://evil.test", 400},
		{"?return_to=SETTINGS", 400},
		{"?return_to=settings&return_to=setup", 400},
	} {
		t.Run(tc.query, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/restaurant/setup/payments/stripe/onboarding"+tc.query, nil)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != tc.want {
				t.Fatalf("status = %d, want %d", response.Code, tc.want)
			}
		})
	}
}

func TestMenuModifierWriteRejectsInvalidRequestBeforeService(t *testing.T) {
	router := chi.NewRouter()
	Handler{}.TenantRoutes(router)
	req := httptest.NewRequest(http.MethodPut, "/restaurant/menu/11111111-1111-4111-8111-111111111111/modifiers", strings.NewReader(`{"revision":0,"groups":[]}`))
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("invalid modifier write status = %d, want 400", res.Code)
	}
}

func TestRestaurantSetupDoesNotRequireBranch(t *testing.T) {
	profile := SetupProfileInput{Name: "Restaurant", BusinessType: "RESTAURANT"}
	if err := profile.Validate(); err != nil {
		t.Fatalf("branchless profile rejected: %v", err)
	}
	if err := (SetupTablesInput{}).Validate(); err != nil {
		t.Fatalf("branchless takeaway tables rejected: %v", err)
	}
	if err := (SetupPaymentsInput{Cash: true}).Validate(); err != nil {
		t.Fatalf("branchless cash configuration rejected: %v", err)
	}
	if err := (SetupOrdersInput{VATRate: "7.00", ServiceChargeRate: "0"}).Validate(); err != nil {
		t.Fatalf("branchless exact charge configuration rejected: %v", err)
	}
	if err := (SetupCompleteInput{}).Validate(); err != nil {
		t.Fatalf("branchless completion rejected: %v", err)
	}
	profile.BranchID = "not-a-branch"
	if err := profile.Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("malformed legacy branch accepted: %v", err)
	}
}

func TestSetupCompleteOrderingHoursRequest(t *testing.T) {
	router := chi.NewRouter()
	Handler{Service: &Service{}}.TenantRoutes(router)
	for _, tc := range []struct {
		name string
		body string
		want int
	}{
		{"optional", `{}`, 503},
		{"valid", `{"ordering_hours":{"weekly_windows":[{"weekday":1,"start":"09:00","end":"24:00"}]}}`, 503},
		{"empty", `{"ordering_hours":{"weekly_windows":[]}}`, 400},
		{"overlap", `{"ordering_hours":{"weekly_windows":[{"weekday":1,"start":"09:00","end":"13:00"},{"weekday":1,"start":"12:00","end":"14:00"}]}}`, 400},
		{"legacy branch", `{"branch_id":"11111111-1111-4111-8111-111111111111","ordering_hours":{"weekly_windows":[{"weekday":1,"start":"09:00","end":"13:00"}]}}`, 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/restaurant/setup/complete", strings.NewReader(tc.body))
			request.Header.Set("Content-Type", "application/json")
			request.Header.Set("Idempotency-Key", "11111111-1111-4111-8111-111111111111")
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != tc.want {
				t.Fatalf("status = %d, want %d", response.Code, tc.want)
			}
		})
	}
}

func TestSetupSixStepsAndExactAmounts(t *testing.T) {
	for i, key := range []string{"profile", "services", "tables", "menu", "payments", "orders"} {
		if got := setupStepKey(i + 1); got != key {
			t.Fatalf("step %d: %s", i+1, got)
		}
	}
	branch := "11111111-1111-4111-8111-111111111111"
	for _, tc := range []struct {
		rate  string
		valid bool
	}{{"100.00", true}, {"100.01", false}, {"1.001", false}, {"NaN", false}} {
		input := SetupOrdersInput{BranchID: branch, VATRate: tc.rate, ServiceChargeRate: "0"}
		if (input.Validate() == nil) != tc.valid {
			t.Errorf("rate %s", tc.rate)
		}
	}
	for _, tc := range []struct {
		price string
		valid bool
	}{{"1000.00", true}, {"0", false}, {"1.001", false}} {
		input := SetupMenuInput{BranchID: branch, Categories: []SetupCategoryInput{{Name: "Food"}}, Items: []SetupMenuItemInput{{Name: "Rice", Category: "Food", Price: tc.price}}}
		if (input.Validate() == nil) != tc.valid {
			t.Errorf("price %s", tc.price)
		}
	}
	if (SetupPaymentsInput{BranchID: branch, Cash: true, PromptPay: true}).Validate() == nil {
		t.Error("unconfigured PromptPay accepted")
	}
}

func TestSetupReadinessUsesLiveDataSeparatelyFromProgress(t *testing.T) {
	steps := map[int]bool{1: true, 2: true, 3: true, 4: true, 5: true, 6: true}
	state := SetupState{}
	applySetupReadiness(&state, steps, []bool{true, true, true, false, true, true})
	if !state.Ready || state.CurrentStep != "review" || state.Steps[3].Ready || !state.Steps[0].Ready {
		t.Fatalf("optional menu blocked setup or lost live state: %+v", state)
	}
	applySetupReadiness(&state, steps, []bool{true, false, true, true, true, true})
	if state.Ready || state.CurrentStep != "services" {
		t.Fatalf("disabled services accepted: %+v", state)
	}
	delete(steps, 6)
	applySetupReadiness(&state, steps, []bool{true, true, true, true, true, true})
	if !state.Ready || state.CurrentStep != "orders" || state.Steps[5].Complete {
		t.Fatalf("live readiness should be independent of progress: %+v", state)
	}
	steps[6] = true
	applySetupReadiness(&state, steps, []bool{true, true, true, true, true, true})
	if !state.Ready || state.CurrentStep != "review" {
		t.Fatalf("ready state rejected: %+v", state)
	}
}

func TestSetupReadinessAllowsMenuAfterCompletion(t *testing.T) {
	for _, menuSaved := range []bool{false, true} {
		for _, menuAvailable := range []bool{false, true} {
			steps := map[int]bool{1: true, 2: true, 3: true, 4: menuSaved, 5: true, 6: true}
			state := SetupState{}
			applySetupReadiness(&state, steps, []bool{true, true, true, menuAvailable, true, true})
			if !state.Ready || !state.Readiness.Ready || state.CurrentStep != "review" || len(state.Readiness.Incomplete) != 0 {
				t.Fatalf("optional menu blocked setup (saved=%v, available=%v): %+v", menuSaved, menuAvailable, state)
			}
			if len(state.Steps) != 6 || state.Steps[3].Complete != menuSaved || state.Steps[3].Ready != menuAvailable {
				t.Fatalf("legacy menu progress or live state changed: %+v", state.Steps)
			}
		}
	}
}

func TestSetupReadinessStillRequiresNonMenuSettings(t *testing.T) {
	for _, step := range []int{1, 2, 3, 5, 6} {
		t.Run(setupStepKey(step), func(t *testing.T) {
			steps := map[int]bool{1: true, 2: true, 3: true, 5: true, 6: true}
			live := []bool{true, true, true, false, true, true}
			live[step-1] = false
			state := SetupState{}
			applySetupReadiness(&state, steps, live)
			if state.Ready || state.Readiness.Ready || state.CurrentStep != setupStepKey(step) || len(state.Readiness.Incomplete) != 1 || state.Readiness.Incomplete[0].Key != setupStepKey(step) {
				t.Fatalf("required %s ignored or optional menu still blocks: %+v", setupStepKey(step), state)
			}
		})
	}
}

func TestSetupPaymentsKeepMethodsDistinct(t *testing.T) {
	branch := "11111111-1111-4111-8111-111111111111"
	if err := (SetupPaymentsInput{BranchID: branch, BankTransfer: true}).Validate(); err != nil {
		t.Fatal(err)
	}
	if err := (SetupPaymentsInput{BranchID: branch, PromptPay: true}).Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("PromptPay: %v", err)
	}
	if err := (SetupPaymentsInput{BranchID: branch}).Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("no payment: %v", err)
	}
}

func TestSetupProfileInputValidation(t *testing.T) {
	valid := SetupProfileInput{
		BranchID:     "11111111-1111-4111-8111-111111111111",
		Name:         "ร้านกาแฟ",
		Code:         "REST_01",
		BusinessType: "RESTAURANT",
		ContactEmail: "owner@example.test",
		ServiceModes: ServiceModes{DineIn: true, Takeaway: true},
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("valid profile rejected: %v", err)
	}

	invalid := valid
	invalid.BranchID = "foreign-branch"
	if err := invalid.Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("invalid branch: got %v, want ErrInput", err)
	}
}

func TestSetupTablesRejectsDuplicateCodesAndInvalidBranch(t *testing.T) {
	input := SetupTablesInput{
		BranchID: "11111111-1111-4111-8111-111111111111",
		Zones:    []SetupZoneInput{{Code: "MAIN", Name: "Main"}},
		Tables: []SetupTableInput{
			{Code: "A1", Name: "Table 1", Seats: 2, ZoneCode: "MAIN"},
			{Code: "A1", Name: "Table 1 duplicate", Seats: 2, ZoneCode: "MAIN"},
		},
	}
	if err := input.Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("duplicate table code: got %v, want ErrInput", err)
	}
}

func TestOrganizationSetupLeavesNewTableCodesForAllocation(t *testing.T) {
	tables := SetupTablesInput{
		Zones: []SetupZoneInput{{Code: "MAIN", Name: "Main"}},
		Tables: []SetupTableInput{
			{Code: "TABLE_2", Name: "Kept", ZoneCode: "MAIN"},
			{Name: "New", ZoneCode: "MAIN"},
		},
	}
	if err := tables.normalize(""); err != nil {
		t.Fatal(err)
	}
	if tables.Tables[0].Code != "TABLE_2" || tables.Tables[1].Code != "" {
		t.Fatalf("explicit code must survive and new code must remain unset: %+v", tables.Tables)
	}
}

func TestSetupMutationRequiresIdempotencyKey(t *testing.T) {
	if err := validateSetupIdempotencyKey(""); !errors.Is(err, ErrInput) {
		t.Fatalf("empty key: got %v, want ErrInput", err)
	}
	if err := validateSetupIdempotencyKey("not-a-uuid"); !errors.Is(err, ErrInput) {
		t.Fatalf("malformed key: got %v, want ErrInput", err)
	}
	if err := validateSetupIdempotencyKey("11111111-1111-4111-8111-111111111111"); err != nil {
		t.Fatalf("valid key rejected: %v", err)
	}
}

func TestSetupPaymentsNeverAcceptCardActivation(t *testing.T) {
	input := SetupPaymentsInput{BranchID: "11111111-1111-4111-8111-111111111111", Cash: true, Card: true}
	if err := input.Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("card activation: got %v, want ErrInput", err)
	}
}

func TestSetupServiceDoesNotFabricateSuccessWithoutSchema(t *testing.T) {
	service := &Service{}
	_, err := service.Setup(nil, "user", "organization", "branch")
	if !errors.Is(err, ErrSetupUnavailable) {
		t.Fatalf("got %v, want ErrSetupUnavailable", err)
	}
}

func TestSetupMenuDefaultUnitIsTenantScopedAndIdempotent(t *testing.T) {
	if setupDefaultUnitCode != "EA" || setupDefaultUnitName != "ชิ้น" {
		t.Fatalf("unexpected default unit: %q/%q", setupDefaultUnitCode, setupDefaultUnitName)
	}
	if !strings.Contains(setupDefaultUnitInsertSQL, "organization_id") {
		t.Fatal("default unit insert lost tenant scope")
	}
	if !strings.Contains(setupDefaultUnitInsertSQL, "ON CONFLICT (organization_id,code) DO NOTHING") {
		t.Fatal("default unit insert is not idempotent")
	}
}

func TestSetupReadinessIgnoresRemovedOperationalPrerequisites(t *testing.T) {
	steps := map[int]bool{1: true, 2: true, 3: true, 4: true, 5: true, 6: true}
	state := SetupState{}
	applySetupReadiness(&state, steps, []bool{true, true, true, true, true, true})
	if !state.Ready {
		t.Fatalf("removed POS/stock prerequisites still block setup: %+v", state.Readiness.Incomplete)
	}
}
func TestSetupQRGenerationRequiresTables(t *testing.T) {
	input := SetupTablesInput{BranchID: "11111111-1111-4111-8111-111111111111", GenerateQR: true}
	if err := input.Validate(); !errors.Is(err, ErrInput) {
		t.Fatalf("generation without tables: got %v, want ErrInput", err)
	}
}

func TestSetupReadStateOmitsBearerTokens(t *testing.T) {
	encoded, err := json.Marshal(SetupState{OrganizationID: "org", BranchID: "branch"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "qr_token") || strings.Contains(string(encoded), "issued_table_qr_tokens") {
		t.Fatalf("setup read state leaked QR bearer: %s", encoded)
	}
}

func TestSetupMenuDTOPreservesCatalogIdentity(t *testing.T) {
	input := SetupMenuInput{
		BranchID:   "11111111-1111-4111-8111-111111111111",
		Categories: []SetupCategoryInput{{ID: "22222222-2222-4222-8222-222222222222", Name: "Food"}},
		Items:      []SetupMenuItemInput{{ProductID: "33333333-3333-4333-8333-333333333333", VariantID: "44444444-4444-4444-8444-444444444444", CategoryID: "22222222-2222-4222-8222-222222222222", SKU: "LEGACY-1", Category: "Food", Name: "Rice", Price: "10.00"}},
	}
	encoded, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	var decoded SetupMenuInput
	if err = json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.Categories[0].ID == "" || decoded.Items[0].ProductID == "" || decoded.Items[0].VariantID == "" || decoded.Items[0].CategoryID == "" || decoded.Items[0].SKU == "" {
		t.Fatalf("catalog identity was not preserved: %+v", decoded)
	}
}

func TestSetupMenuUnitUsesCanonicalCountEA(t *testing.T) {
	if !strings.Contains(setupMenuUnitLookupSQL, "code=$2") || !strings.Contains(setupMenuUnitLookupSQL, "unit_type='COUNT'") || strings.Contains(setupMenuUnitLookupSQL, "ORDER BY") {
		t.Fatalf("unit lookup is not canonical and tenant scoped: %s", setupMenuUnitLookupSQL)
	}
}

func TestSetupProfileReadinessRequiresRestaurantProfile(t *testing.T) {
	valid := map[string]any{
		"organization": map[string]any{"name": "Cafe", "code": "CAFE", "business_type": "RESTAURANT"},
		"branch":       map[string]any{"name": "Main", "code": "MAIN"},
	}
	if !setupProfileReady(valid) {
		t.Fatal("complete restaurant profile rejected")
	}
	for name, profile := range map[string]any{
		"wrong business":            map[string]any{"organization": map[string]any{"name": "Cafe", "code": "CAFE", "business_type": "RETAIL"}, "branch": map[string]any{"name": "Main", "code": "MAIN"}},
		"missing organization name": map[string]any{"organization": map[string]any{"name": "", "code": "CAFE", "business_type": "RESTAURANT"}, "branch": map[string]any{"name": "Main", "code": "MAIN"}},
		"missing branch code":       map[string]any{"organization": map[string]any{"name": "Cafe", "code": "CAFE", "business_type": "RESTAURANT"}, "branch": map[string]any{"name": "Main", "code": ""}},
	} {
		t.Run(name, func(t *testing.T) {
			if setupProfileReady(profile) {
				t.Fatal("incomplete profile reported ready")
			}
		})
	}
}

func TestSetupProfileAllowsOmittedBranch(testContext *testing.T) {
	var input SetupProfileInput
	if err := json.Unmarshal([]byte(`{"organization":{"name":"Cafe","business_type":"RESTAURANT"}}`), &input); err != nil {
		testContext.Fatal(err)
	}
	branch := "11111111-1111-4111-8111-111111111111"
	if err := input.normalize(branch); err != nil {
		testContext.Fatalf("omitted branch and code rejected: %v", err)
	}
	if input.BranchID != branch || input.Branch != nil || input.Code != "" {
		testContext.Fatalf("omitted metadata changed: %+v", input)
	}
	first, err := json.Marshal(input)
	if err != nil {
		testContext.Fatal(err)
	}
	var retry SetupProfileInput
	if err := json.Unmarshal([]byte(`{"organization":{"name":"Cafe","business_type":"RESTAURANT"}}`), &retry); err != nil {
		testContext.Fatal(err)
	}
	if err := retry.normalize(branch); err != nil {
		testContext.Fatal(err)
	}
	second, err := json.Marshal(retry)
	if err != nil || string(first) != string(second) {
		testContext.Fatalf("retry fingerprint input differs: %s / %s: %v", first, second, err)
	}
	retry.Organization.Code = "invalid code!"
	if err := retry.normalize(branch); !errors.Is(err, ErrInput) {
		testContext.Fatalf("invalid explicit organization code: %v", err)
	}
}

func TestSetupProfileExplicitBranchRequiresNameAndCode(testContext *testing.T) {
	for _, tc := range []struct {
		name, branch string
		valid        bool
	}{
		{"omitted", `null`, true},
		{"empty", `{}`, false},
		{"missing name", `{"code":"MAIN"}`, false},
		{"missing code", `{"name":"Main"}`, false},
		{"blank name", `{"name":"  ","code":"MAIN"}`, false},
		{"invalid code", `{"name":"Main","code":"bad code"}`, false},
		{"41 character code", `{"name":"Main","code":"` + strings.Repeat("A", 41) + `"}`, true},
		{"50 character code", `{"name":"Main","code":"` + strings.Repeat("A", 50) + `"}`, true},
		{"51 character code", `{"name":"Main","code":"` + strings.Repeat("A", 51) + `"}`, false},
		{"legacy branch", `{"name":"Main","code":"MAIN","address":"Old address","phone":"123","email":"a@example.com"}`, true},
	} {
		testContext.Run(tc.name, func(testContext *testing.T) {
			var input SetupProfileInput
			payload := `{"branch_id":"11111111-1111-4111-8111-111111111111","organization":{"name":"Cafe","business_type":"RESTAURANT"},"branch":` + tc.branch + `}`
			if err := json.Unmarshal([]byte(payload), &input); err != nil {
				testContext.Fatal(err)
			}
			err := input.Validate()
			if tc.valid && err != nil {
				testContext.Fatalf("valid profile rejected: %v", err)
			}
			if !tc.valid && !errors.Is(err, ErrInput) {
				testContext.Fatalf("incomplete branch: got %v, want ErrInput", err)
			}
		})
	}
}

func TestSetupProfilePreservesExplicitBranchFingerprint(testContext *testing.T) {
	branchCode := strings.Repeat("A", 50)
	payload := `{"organization":{"name":" Cafe ","code":" cafe ","business_type":"RESTAURANT","contact_email":" cafe@example.com ","contact_phone":"123","address":"Cafe address"},"branch":{"name":"  Main branch  ","code":"` + branchCode + `","address":"  Address  ","phone":" 123 ","email":" Test@example.com "}}`
	var input SetupProfileInput
	if err := json.Unmarshal([]byte(payload), &input); err != nil {
		testContext.Fatal(err)
	}
	branch := "11111111-1111-4111-8111-111111111111"
	if err := input.normalize(branch); err != nil {
		testContext.Fatal(err)
	}
	var expected SetupProfileInput
	baseline := `{"branch_id":"` + branch + `","name":"Cafe","code":"CAFE","business_type":"RESTAURANT","contact_email":"cafe@example.com","contact_phone":"123","address":"Cafe address","organization":{"name":" Cafe ","code":" cafe ","business_type":"RESTAURANT","contact_email":" cafe@example.com ","contact_phone":"123","address":"Cafe address"},"branch":{"name":"  Main branch  ","code":"` + branchCode + `","address":"  Address  ","phone":" 123 ","email":" Test@example.com "}}`
	if err := json.Unmarshal([]byte(baseline), &expected); err != nil {
		testContext.Fatal(err)
	}
	expectedFingerprintInput, err := json.Marshal(expected)
	if err != nil {
		testContext.Fatal(err)
	}
	first, err := json.Marshal(input)
	if err != nil {
		testContext.Fatal(err)
	}
	if string(first) != string(expectedFingerprintInput) {
		testContext.Fatalf("legacy fingerprint input changed: got %s, want %s", first, expectedFingerprintInput)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := input.Validate(); err != nil {
			testContext.Fatal(err)
		}
	}
	afterValidation, err := json.Marshal(input)
	if err != nil || string(afterValidation) != string(first) {
		testContext.Fatalf("repeated validation changed fingerprint input: %s / %s: %v", first, afterValidation, err)
	}
	var retry SetupProfileInput
	if err := json.Unmarshal([]byte(payload), &retry); err != nil {
		testContext.Fatal(err)
	}
	if err := retry.normalize(branch); err != nil {
		testContext.Fatal(err)
	}
	second, err := json.Marshal(retry)
	if err != nil || string(first) != string(second) {
		testContext.Fatalf("retry fingerprint input differs: %s / %s: %v", first, second, err)
	}
}

func TestSetupMenuAllowsOrganizationScope(testContext *testing.T) {
	input := SetupMenuInput{Categories: []SetupCategoryInput{{Name: "Meals"}}, Items: []SetupMenuItemInput{{Category: "Meals", Name: "Soup", Price: "45.25"}}}
	if err := input.Validate(); err != nil {
		testContext.Fatalf("organization menu rejected: %v", err)
	}
	input.BranchID = "not-a-branch"
	if err := input.Validate(); !errors.Is(err, ErrInput) {
		testContext.Fatalf("malformed legacy branch accepted: %v", err)
	}
}

func TestSetupCompletionRequiresOneProgressRow(t *testing.T) {
	if err := completeSetupProgressResult(0); !errors.Is(err, ErrConflict) {
		t.Fatalf("zero rows: got %v", err)
	}
	if err := completeSetupProgressResult(1); err != nil {
		t.Fatalf("one row: %v", err)
	}
	if err := completeSetupProgressResult(2); !errors.Is(err, ErrConflict) {
		t.Fatalf("multiple rows: got %v", err)
	}
}

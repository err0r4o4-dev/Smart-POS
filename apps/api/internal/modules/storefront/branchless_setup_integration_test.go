package storefront_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/restaurant"
	"smartpos/api/internal/modules/storefront"
)

func verifyBranchlessSetup(t *testing.T, ctx, guestCtx context.Context, organizations *organization.Service, owner, guest, org string) {
	t.Helper()
	service := &restaurant.Service{Organization: organizations}
	state, err := service.Setup(ctx, owner, org, "")
	if err != nil || state.BranchID != "" || state.Ready || state.Completed {
		t.Fatalf("initial branchless setup: ready=%v completed=%v error=%v", state.Ready, state.Completed, err)
	}
	if _, err = service.Setup(guestCtx, guest, org, ""); !errors.Is(err, organization.ErrNotFound) && !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("foreign setup read allowed: %v", err)
	}
	if _, err = service.SavePayments(guestCtx, guest, org, "95711111-1111-4111-8111-111111111111", restaurant.SetupPaymentsInput{Cash: true}); !errors.Is(err, organization.ErrNotFound) && !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("foreign setup write allowed: %v", err)
	}
	if _, err = service.Complete(ctx, owner, org, "", "84711111-1111-4111-8111-111111111111"); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("incomplete setup completed: %v", err)
	}
	profile := restaurant.SetupProfileInput{
		Name: "Restaurant without branches", BusinessType: "RESTAURANT", Address: "Synthetic restaurant address",
		Location: &restaurant.SetupLocationInput{Latitude: 13.7, Longitude: 100.5, Address: "Synthetic restaurant address", Confirmed: true},
	}
	key := "85711111-1111-4111-8111-111111111111"
	type outcome struct{ err error }
	results := make(chan outcome, 4)
	for attempt := 0; attempt < cap(results); attempt++ {
		go func() {
			_, problem := service.SaveProfile(ctx, owner, org, key, profile)
			results <- outcome{problem}
		}()
	}
	for attempt := 0; attempt < cap(results); attempt++ {
		if result := <-results; result.err != nil {
			t.Fatalf("concurrent branchless profile: %v", result.err)
		}
	}
	changed := profile
	changed.Name = "Conflicting replay"
	if _, err = service.SaveProfile(ctx, owner, org, key, changed); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("changed profile replay allowed: %v", err)
	}
	state, err = service.SaveServices(ctx, owner, org, "86711111-1111-4111-8111-111111111111", restaurant.SetupServicesInput{ServiceModes: restaurant.ServiceModes{DineIn: true, Takeaway: true}})
	if err != nil || state.Ready {
		t.Fatalf("services before tables/payments ready: %v", err)
	}
	tables := restaurant.SetupTablesInput{GenerateQR: true,
		Zones:  []restaurant.SetupZoneInput{{Code: "MAIN", Name: "Dining room"}},
		Tables: []restaurant.SetupTableInput{{Code: "T1", Name: "Table one", Seats: 4, ZoneCode: "MAIN"}},
	}
	state, err = service.SaveTables(ctx, owner, org, "87711111-1111-4111-8111-111111111111", tables)
	if err != nil || len(state.IssuedTableQRTokens) != 1 {
		t.Fatalf("branchless table setup: %v", err)
	}
	issued := state.IssuedTableQRTokens[0]
	replay, err := service.SaveTables(ctx, owner, org, "87711111-1111-4111-8111-111111111111", tables)
	if err != nil || len(replay.IssuedTableQRTokens) != 1 || replay.IssuedTableQRTokens[0] != issued {
		t.Fatalf("table token replay changed: %v", err)
	}
	editedTables := tables
	editedTables.GenerateQR = false
	editedTables.QREnabled = true
	editedTables.Tables = []restaurant.SetupTableInput{{Code: "T1", Name: "Renamed table", Seats: 4, ZoneCode: "MAIN"}}
	edited, err := service.SaveTables(ctx, owner, org, "87811111-1111-4111-8111-111111111111", editedTables)
	if err != nil || len(edited.IssuedTableQRTokens) != 0 {
		t.Fatalf("editing an enabled table reissued its QR: %v", err)
	}
	originalQR := issued
	t.Run("native_qr_save_issues_only_for_new_table", func(t *testing.T) {
		withNewTable := editedTables
		withNewTable.Tables = append([]restaurant.SetupTableInput{}, editedTables.Tables...)
		withNewTable.Tables = append(withNewTable.Tables, restaurant.SetupTableInput{Code: "T2", Name: "Table two", Seats: 2, ZoneCode: "MAIN"})
		saved, err := service.SaveTables(ctx, owner, org, "87911111-1111-4111-8111-111111111111", withNewTable)
		if err != nil || len(saved.IssuedTableQRTokens) != 1 || saved.IssuedTableQRTokens[0].Code != "T2" {
			t.Fatalf("adding a table did not issue QR only for the new table: %v", err)
		}
		tx, _, err := organizations.Authorized(ctx, owner, org, "organization.read")
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		for _, qr := range []restaurant.IssuedTableQRToken{originalQR, saved.IssuedTableQRTokens[0]} {
			got, err := restaurant.ResolveNativeTableQR(ctx, tx, org, qr.QRToken)
			if err != nil || got.TableID != qr.TableID || got.Code != qr.Code {
				t.Fatalf("QR did not identify its table after adding a table: %v", err)
			}
		}
	})
	rotation := editedTables
	rotation.GenerateQR = true
	rotated, err := service.SaveTables(ctx, owner, org, "88011111-1111-4111-8111-111111111111", rotation)
	if err != nil || len(rotated.IssuedTableQRTokens) != 1 {
		t.Fatalf("explicit QR rotation failed: %v", err)
	}
	issued = rotated.IssuedTableQRTokens[0]
	if issued.TableID != originalQR.TableID || issued.Code != originalQR.Code || issued.QRToken == originalQR.QRToken {
		t.Fatal("explicit QR rotation did not replace the token on the same table")
	}
	t.Run("native table sessions", func(t *testing.T) {
		// Dedicated restaurants keep this suite's setup commands and QR state
		// separate from the shared branchless fixture's later invariants.
		tables := restaurant.SetupTablesInput{GenerateQR: true,
			Zones: []restaurant.SetupZoneInput{{Code: "MAIN", Name: "Dining room"}},
			Tables: []restaurant.SetupTableInput{
				{Code: "T1", Name: "Table one", Seats: 4, ZoneCode: "MAIN"},
				{Code: "T2", Name: "Table two", Seats: 2, ZoneCode: "MAIN"},
			},
		}
		fixture := func(seed, name string) (string, restaurant.IssuedTableQRToken) {
			t.Helper()
			created, problem := organizations.CreateRestaurant(ctx, owner, seed+"0-1111-4111-8111-111111111111", organization.OrganizationInput{Name: name, BusinessType: "RESTAURANT"})
			if problem != nil {
				t.Fatal(problem)
			}
			id := created.Organization.ID
			if _, problem = service.SaveProfile(ctx, owner, id, seed+"1-1111-4111-8111-111111111111", restaurant.SetupProfileInput{Name: name, BusinessType: "RESTAURANT"}); problem != nil {
				t.Fatal(problem)
			}
			if _, problem = service.SaveServices(ctx, owner, id, seed+"2-1111-4111-8111-111111111111", restaurant.SetupServicesInput{ServiceModes: restaurant.ServiceModes{DineIn: true}}); problem != nil {
				t.Fatal(problem)
			}
			state, problem := service.SaveTables(ctx, owner, id, seed+"3-1111-4111-8111-111111111111", tables)
			if problem != nil || len(state.IssuedTableQRTokens) != 2 {
				t.Fatalf("session fixture tables: %v", problem)
			}
			for _, token := range state.IssuedTableQRTokens {
				if token.Code == "T1" {
					return id, token
				}
			}
			t.Fatal("session fixture T1 QR missing")
			return "", restaurant.IssuedTableQRToken{}
		}
		sessionOrg, sessionQR := fixture("a071111", "Session restaurant")
		otherOrg, otherQR := fixture("a072222", "Session isolation restaurant")
		current := tables
		current.GenerateQR = false
		verifyNativeTableSessions(t, ctx, organizations, owner, sessionOrg, current, sessionQR, otherOrg, otherQR)
	})
	if _, err = service.SavePayments(ctx, owner, org, "88711111-1111-4111-8111-111111111111", restaurant.SetupPaymentsInput{Cash: true}); err != nil {
		t.Fatal(err)
	}
	state, err = service.SaveOrders(ctx, owner, org, "89711111-1111-4111-8111-111111111111", restaurant.SetupOrdersInput{VATRate: "7.00", ServiceChargeRate: "10.00", KitchenQueue: true})
	if err != nil || !state.Ready || state.Completed || state.BranchID != "" || state.Location == nil || state.Location.Address != profile.Address {
		t.Fatalf("branchless readiness/location failed: ready=%v completed=%v error=%v", state.Ready, state.Completed, err)
	}
	if len(state.IssuedTableQRTokens) != 0 {
		t.Fatal("unrelated mutation exposed table tokens")
	}
	invalidTables := tables
	invalidTables.Tables = []restaurant.SetupTableInput{{Code: "TOO_LONG_NAME", Name: strings.Repeat("x", 101), Seats: 2, ZoneCode: "MAIN"}}
	if _, err = service.SaveTables(ctx, owner, org, "90711111-1111-4111-8111-111111111111", invalidTables); err == nil {
		t.Fatal("invalid replacement tables did not roll back")
	}
	verifyBranchlessMenu(t, ctx, guestCtx, organizations, owner, guest, org)
	launch := restaurant.SetupCompleteInput{OrderingHours: &restaurant.SetupOrderingHours{}}
	for day := 1; day <= 7; day++ {
		launch.OrderingHours.WeeklyWindows = append(launch.OrderingHours.WeeklyWindows, restaurant.AvailabilityWindow{Weekday: day, Start: "00:00", End: "24:00"})
	}
	const launchKey = "91711111-1111-4111-8111-111111111111"
	if _, err = service.CompleteWithDetails(guestCtx, guest, org, launchKey, launch); !errors.Is(err, organization.ErrDenied) && !errors.Is(err, organization.ErrNotFound) {
		t.Fatalf("foreign completion with hours allowed: %v", err)
	}
	state, err = service.CompleteWithDetails(ctx, owner, org, launchKey, launch)
	if err != nil || !state.Completed || !state.Ready {
		t.Fatalf("branchless completion failed: %v", err)
	}
	if _, err = service.CompleteWithDetails(ctx, owner, org, launchKey, launch); err != nil {
		t.Fatalf("completion replay failed: %v", err)
	}
	hours, err := service.AvailabilitySettings(ctx, owner, org)
	if err != nil || !hours.ManagedHours || hours.ManualMode || hours.Revision != 1 || hours.Timezone != "Asia/Bangkok" || len(hours.WeeklyWindows) != 7 {
		t.Fatalf("setup hours and single-write replay: %+v, %v", hours, err)
	}
	if _, err = service.CompleteWithDetails(ctx, owner, org, "93711111-1111-4111-8111-111111111111", launch); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("setup hours could be reapplied after opening: %v", err)
	}
	if _, err = service.SavePayments(ctx, owner, org, "92711111-1111-4111-8111-111111111111", restaurant.SetupPaymentsInput{Cash: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("completed setup was mutated: %v", err)
	}
	tx, _, err := organizations.Authorized(ctx, owner, org, "organization.read")
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var branches, stock, terminals, inventoryCommands, commands, profileAudits, auditBranches, activeTables int
	var vat, charge, tokenHash string
	var trialStarted bool
	err = tx.QueryRow(ctx, `SELECT
	 (SELECT count(*) FROM branches WHERE organization_id=$1),
	 (SELECT count(*) FROM stock_locations WHERE organization_id=$1),
	 (SELECT count(*) FROM pos_terminals WHERE organization_id=$1),
	 (SELECT count(*) FROM inventory_operations WHERE organization_id=$1),
	 (SELECT count(*) FROM restaurant_setup_commands WHERE organization_id=$1),
	 (SELECT count(*) FROM organization_audit_events WHERE organization_id=$1 AND event_type='RESTAURANT_SETUP_PROFILE'),
	 (SELECT coalesce(sum(cardinality(branch_ids)),0) FROM organization_audit_events WHERE organization_id=$1),
	 (SELECT count(*) FROM restaurant_dining_tables WHERE organization_id=$1 AND status='ACTIVE'),
	 vat_rate::text,service_charge_rate::text,trial_ends_at>completed_at
	 FROM restaurant_profiles WHERE organization_id=$1`, org).Scan(&branches, &stock, &terminals, &inventoryCommands, &commands, &profileAudits, &auditBranches, &activeTables, &vat, &charge, &trialStarted)
	if err != nil {
		t.Fatal(err)
	}
	if branches != 0 || stock != 0 || terminals != 0 || inventoryCommands != 0 || commands != 11 || profileAudits != 1 || auditBranches != 0 || activeTables != 1 || vat != "7.00" || charge != "10.00" || !trialStarted {
		t.Fatalf("branchless setup infrastructure, exact charges, rollback, replay or trial invariant failed: branches=%d stock=%d terminals=%d inventory=%d commands=%d profileAudits=%d auditBranches=%d tables=%d vat=%s charge=%s trial=%v",
			branches, stock, terminals, inventoryCommands, commands, profileAudits, auditBranches, activeTables, vat, charge, trialStarted)
	}
	if err = tx.QueryRow(ctx, "SELECT qr_token_hash FROM restaurant_dining_tables WHERE organization_id=$1 AND id=$2", org, issued.TableID).Scan(&tokenHash); err != nil {
		t.Fatal(err)
	}
	var zoneID string
	if err = tx.QueryRow(ctx, "SELECT zone_id::text FROM restaurant_dining_tables WHERE organization_id=$1 AND id=$2", org, issued.TableID).Scan(&zoneID); err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256([]byte(issued.QRToken))
	if tokenHash != hex.EncodeToString(digest[:]) {
		t.Fatal("QR hash changed during failed replacement")
	}
	t.Run("native_qr_identifies_only_active_table", func(t *testing.T) {
		check := func(scoped pgx.Tx, restaurantID, qr string, want bool) {
			t.Helper()
			got, err := restaurant.ResolveNativeTableQR(ctx, scoped, restaurantID, qr)
			if want {
				if err != nil || got.TableID != issued.TableID || got.Code != issued.Code || got.Name != "Renamed table" {
					t.Fatalf("issued QR did not identify the native table: %v", err)
				}
				public, err := json.Marshal(got)
				if err != nil || string(public) != `{"code":"T1","name":"Renamed table"}` {
					t.Fatal("native table context contains more than its public code and name")
				}
				return
			}
			if !errors.Is(err, restaurant.ErrNotFound) || got != (restaurant.NativeTableQRContext{}) {
				t.Fatalf("invalid table context returned data or unexpected error: %v", err)
			}
		}
		check(tx, org, issued.QRToken, true)
		check(tx, org, originalQR.QRToken, false)
		check(tx, org, "", false)
		check(tx, org, strings.Repeat("0", 64), false)
		check(tx, "11111111-1111-4111-8111-111111111111", issued.QRToken, false)
		for _, statement := range []string{
			"UPDATE restaurant_profiles SET table_qr_enabled=false WHERE organization_id=$1",
			"UPDATE restaurant_dining_tables SET status='INACTIVE' WHERE organization_id=$1",
		} {
			fixture, err := tx.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer fixture.Rollback(ctx)
			if _, err = fixture.Exec(ctx, statement, org); err != nil {
				t.Fatal(err)
			}
			check(fixture, org, issued.QRToken, false)
			if err = fixture.Rollback(ctx); err != nil {
				t.Fatal(err)
			}
		}
		check(tx, org, issued.QRToken, true)
	})
	if _, err = tx.Exec(ctx, "INSERT INTO organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'MANAGER','ACTIVE')", org, guest); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = service.Setup(guestCtx, guest, org, ""); !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("non-owner gained branchless configuration access: %v", err)
	}
	if _, err = service.SavePayments(guestCtx, guest, org, "95711111-1111-4111-8111-111111111111", restaurant.SetupPaymentsInput{Cash: true}); !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("non-owner gained branchless configuration write: %v", err)
	}
	if _, err = service.SaveMenu(guestCtx, guest, org, "96711111-1111-4111-8111-111111111111", restaurant.SetupMenuInput{Categories: []restaurant.SetupCategoryInput{{Name: "Meals"}}, Items: []restaurant.SetupMenuItemInput{{Category: "Meals", Name: "Soup", Price: "45.25"}}}); !errors.Is(err, organization.ErrDenied) {
		t.Fatalf("non-owner gained branchless menu write: %v", err)
	}
	other := verifyBranchlessSetupIsolation(t, ctx, organizations, owner, org, zoneID)
	t.Run("native_qr_stays_scoped_with_same_table_code", func(t *testing.T) {
		const menuImage = "/images/yam-menu/YAM-RICE-01.jpg"
		fixture, _, err := organizations.Authorized(ctx, owner, org, "organization.read")
		if err != nil {
			t.Fatal(err)
		}
		defer fixture.Rollback(ctx)
		if result, err := fixture.Exec(ctx, `UPDATE product_variants v
		 SET attributes=jsonb_set(v.attributes,'{storefront_image_url}',to_jsonb($2::text))
		 FROM restaurant_menu_items m WHERE m.organization_id=$1 AND (v.organization_id,v.id)=(m.organization_id,m.variant_id)`, org, menuImage); err != nil || result.RowsAffected() != 1 {
			t.Fatalf("could not set the menu image fixture: %v", err)
		}
		if err := fixture.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		otherTables := tables
		otherTables.Tables = []restaurant.SetupTableInput{{Code: issued.Code, Name: "Other restaurant table", Seats: 2, ZoneCode: "MAIN"}}
		state, err := service.SaveTables(ctx, owner, other, "95711111-1111-4111-8111-111111111112", otherTables)
		if err != nil || len(state.IssuedTableQRTokens) != 1 {
			t.Fatalf("could not issue the other restaurant's QR: %v", err)
		}
		foreign := state.IssuedTableQRTokens[0]
		if foreign.TableID == issued.TableID || foreign.QRToken == issued.QRToken {
			t.Fatal("different restaurants shared table identity or QR")
		}
		const origin = "https://scanner.example.test"
		scanRoutes := chi.NewRouter()
		storefront.Handler{
			Service: &storefront.Service{Organization: organizations},
			Authentication: identity.Handler{
				Service: &identity.Service{Pool: organizations.Pool},
				Origins: []string{origin},
			},
		}.PublicRoutes(scanRoutes)
		scan := func(org, token, requestOrigin string, want int) string {
			t.Helper()
			payload, err := json.Marshal(map[string]string{"organization_id": org, "table_token": token})
			if err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest(http.MethodPost, "/storefronts/table-qr/resolve", strings.NewReader(string(payload)))
			request.Header.Set("Content-Type", "application/json")
			request.Header.Set("Origin", requestOrigin)
			response := httptest.NewRecorder()
			scanRoutes.ServeHTTP(response, request)
			if response.Code != want || response.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("table QR response = %d, want %d and no-store", response.Code, want)
			}
			return strings.TrimSpace(response.Body.String())
		}
		var publicMenu struct {
			Data struct {
				Code       string
				Name       string
				Restaurant *struct {
					Name          string
					Menu          []map[string]string
					CoverImageURL string `json:"cover_image_url"`
				}
			}
		}
		if err := json.Unmarshal([]byte(scan(org, issued.QRToken, origin, http.StatusOK)), &publicMenu); err != nil {
			t.Fatal(err)
		}
		data := publicMenu.Data
		if data.Code != "T1" || data.Name != "Renamed table" || data.Restaurant == nil || data.Restaurant.Name != profile.Name || len(data.Restaurant.Menu) == 0 {
			t.Fatal("valid QR did not return its completed restaurant and table with a menu")
		}
		if data.Restaurant.CoverImageURL != "" || len(data.Restaurant.Menu) != 1 {
			t.Fatal("QR menu included a cover or extra items without a matching fixture")
		}
		item := data.Restaurant.Menu[0]
		if len(item) != 5 || item["name"] != "Soup updated" || item["category"] != "Meals" || item["price"] != "55.35" || item["image_url"] != menuImage {
			t.Fatal("QR menu did not return only its public fields and image")
		}
		if _, hasVariant := item["variant"]; !hasVariant {
			t.Fatal("QR menu omitted its variant field")
		}
		scan(other, issued.QRToken, origin, http.StatusNotFound)
		scan(org, originalQR.QRToken, origin, http.StatusNotFound)
		scan(org, issued.QRToken, "https://other.example.test", http.StatusForbidden)
		if got := scan(other, foreign.QRToken, origin, http.StatusOK); got != `{"data":{"code":"T1","name":"Other restaurant table"}}` {
			t.Fatal("QR exposed a storefront before its setup was complete")
		}
		for _, tc := range []struct {
			org, otherOrg string
			own, otherQR  restaurant.IssuedTableQRToken
		}{
			{org, other, issued, foreign},
			{other, org, foreign, issued},
		} {
			scoped, _, err := organizations.Authorized(ctx, owner, tc.org, "organization.read")
			if err != nil {
				t.Fatal(err)
			}
			defer scoped.Rollback(ctx)
			got, err := restaurant.ResolveNativeTableQR(ctx, scoped, tc.org, tc.own.QRToken)
			if err != nil || got.TableID != tc.own.TableID || got.Code != tc.own.Code {
				t.Fatalf("valid QR did not resolve in its own transaction: %v", err)
			}
			for _, restaurantID := range []string{tc.org, tc.otherOrg} {
				got, err := restaurant.ResolveNativeTableQR(ctx, scoped, restaurantID, tc.otherQR.QRToken)
				if !errors.Is(err, restaurant.ErrNotFound) || got != (restaurant.NativeTableQRContext{}) {
					t.Fatalf("foreign QR resolved in a transaction for another restaurant: %v", err)
				}
			}
			if err = scoped.Rollback(ctx); err != nil {
				t.Fatal(err)
			}
		}
		otherTables.GenerateQR = false
		otherTables.QREnabled = false
		if _, err := service.SaveTables(ctx, owner, other, "95711111-1111-4111-8111-111111111113", otherTables); err != nil {
			t.Fatal(err)
		}
		scan(other, foreign.QRToken, origin, http.StatusNotFound)
	})
	verifyBranchlessSettings(t, ctx, guestCtx, organizations, owner, guest, org)
	t.Run("owner manages tables after setup", func(t *testing.T) {
		saved, err := service.DiningTables(ctx, owner, org)
		if err != nil || len(saved) != 1 || saved[0].Code != issued.Code {
			t.Fatalf("read completed restaurant tables: %v", err)
		}
		if _, err = service.DiningTables(guestCtx, guest, org); !errors.Is(err, organization.ErrDenied) {
			t.Fatalf("non-owner read table settings: %v", err)
		}
		public := &storefront.Service{Organization: organizations}
		if got, err := public.PublicTableQR(ctx, org, issued.QRToken); err != nil || got.Restaurant == nil || got.Restaurant.CoverImageURL != branchlessFixtureCover {
			t.Fatalf("QR did not return its restaurant's configured cover: %v", err)
		}
		added, err := service.SaveDiningTable(ctx, owner, org, restaurant.DiningTableInput{
			Code: "ADDED", Name: "New table", Seats: 2,
		})
		if err != nil || added.IssuedQR == nil {
			t.Fatalf("add table to completed restaurant: %v", err)
		}
		original := saved[0]
		edit := restaurant.DiningTableInput{Code: original.Code, Name: "Edited name", Seats: 3, Revision: &original.Revision}
		edited, err := service.SaveDiningTable(ctx, owner, org, edit)
		if err != nil || edited.IssuedQR != nil {
			t.Fatalf("edit table without issuing a new QR: %v", err)
		}
		if got, err := public.PublicTableQR(ctx, org, issued.QRToken); err != nil || got.Name != edit.Name {
			t.Fatalf("edit did not preserve original QR: %v", err)
		}
		edit.RotateQR = true
		if _, err = service.SaveDiningTable(ctx, owner, org, edit); !errors.Is(err, restaurant.ErrConflict) {
			t.Fatalf("stale revision changed the table: %v", err)
		}
		edit.Revision = &edited.Table.Revision
		rotated, err := service.SaveDiningTable(ctx, owner, org, edit)
		if err != nil || rotated.IssuedQR == nil {
			t.Fatalf("rotate table QR: %v", err)
		}
		if _, err = public.PublicTableQR(ctx, org, issued.QRToken); !errors.Is(err, storefront.ErrNotFound) {
			t.Fatalf("superseded QR was accepted: %v", err)
		}
		for _, token := range []*restaurant.IssuedTableQRToken{rotated.IssuedQR, added.IssuedQR} {
			if got, err := public.PublicTableQR(ctx, org, token.QRToken); err != nil || got.Code != token.Code {
				t.Fatalf("current QR did not resolve for its table: %v", err)
			}
			if _, err = public.PublicTableQR(ctx, other, token.QRToken); !errors.Is(err, storefront.ErrNotFound) {
				t.Fatalf("current QR resolved in another restaurant: %v", err)
			}
		}
	})
	t.Run("availability_settings", func(t *testing.T) {
		verifyAvailabilitySettings(t, ctx, guestCtx, service, owner, guest, org)
	})
	t.Run("availability_runtime_rls", func(t *testing.T) {
		verifyAvailabilityRLS(t, ctx, organizations.Pool, owner, org, other)
	})
	t.Run("manual_availability_persists", func(t *testing.T) {
		verifyManualAvailabilityPersistence(t, ctx, service, owner, org)
	})
	verifyBranchlessPickup(t, ctx, guestCtx, organizations, owner, guest)
	// Runs last: it renames the restaurant and adds modes other checks assert.
	t.Run("completed_profile_edits_keep_setup_locked", func(t *testing.T) {
		verifyCompletedProfileEdit(t, ctx, guestCtx, organizations, owner, guest, org, profile.Address)
	})
}

func verifyBranchlessSetupIsolation(t *testing.T, ctx context.Context, organizations *organization.Service, owner, original, foreignZone string) string {
	t.Helper()
	other, err := organizations.CreateRestaurant(ctx, owner, "93711111-1111-4111-8111-111111111111", organization.OrganizationInput{Name: "Other branchless restaurant", BusinessType: "RESTAURANT"})
	if err != nil {
		t.Fatal(err)
	}
	service := &restaurant.Service{Organization: organizations}
	if _, err = service.SaveProfile(ctx, owner, other.Organization.ID, "94711111-1111-4111-8111-111111111111", restaurant.SetupProfileInput{Name: "Other restaurant", BusinessType: "RESTAURANT"}); err != nil {
		t.Fatal(err)
	}
	originalState, err := service.Setup(ctx, owner, original, "")
	if err != nil {
		t.Fatal(err)
	}
	originalItem := originalState.Menu.(map[string]any)["items"].([]map[string]any)[0]
	foreignMenu := restaurant.SetupMenuInput{Categories: []restaurant.SetupCategoryInput{{Name: "Meals"}}, Items: []restaurant.SetupMenuItemInput{{VariantID: originalItem["variant_id"].(string), Category: "Meals", Name: "Foreign menu", Price: "1.00"}}}
	if _, err = service.SaveMenu(ctx, owner, other.Organization.ID, "99711111-1111-4111-8111-111111111111", foreignMenu); !errors.Is(err, restaurant.ErrInput) {
		t.Fatalf("cross-organization menu variant accepted: %v", err)
	}
	foreignMenu.Categories[0].ID = originalItem["category_id"].(string)
	if _, err = service.SaveMenu(ctx, owner, other.Organization.ID, "99711111-1111-4111-8111-111111111111", foreignMenu); !errors.Is(err, restaurant.ErrInput) {
		t.Fatalf("cross-organization menu category accepted: %v", err)
	}
	tx, _, err := organizations.Authorized(ctx, owner, other.Organization.ID, "organization.read")
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var visible int
	if err = tx.QueryRow(ctx, "SELECT count(*) FROM restaurant_profiles WHERE organization_id=$1", original).Scan(&visible); err != nil || visible != 0 {
		t.Fatalf("foreign restaurant profile visible through RLS: %v", err)
	}
	if err = tx.QueryRow(ctx, "SELECT (SELECT count(*) FROM restaurant_menu_categories WHERE organization_id=$1)+(SELECT count(*) FROM restaurant_menu_items WHERE organization_id=$1)", original).Scan(&visible); err != nil || visible != 0 {
		t.Fatalf("foreign restaurant menu registry visible through RLS: %v", err)
	}
	if _, err = tx.Exec(ctx, "SAVEPOINT foreign_menu"); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "INSERT INTO restaurant_menu_items(organization_id,product_id,variant_id) VALUES($1,$2,$3)", other.Organization.ID, originalItem["product_id"], originalItem["variant_id"]); err == nil {
		t.Fatal("cross-organization menu registry accepted")
	} else {
		var problem *pgconn.PgError
		if !errors.As(err, &problem) || problem.Code != "23503" {
			t.Fatalf("expected organization-menu FK violation: %v", err)
		}
	}
	if _, err = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT foreign_menu"); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO restaurant_dining_tables(organization_id,zone_id,code,name,seats,qr_token_hash,created_by,updated_by)
	 VALUES($1,$3,'T1','Foreign zone',2,repeat('a',64),$2,$2)`, other.Organization.ID, owner, foreignZone); err == nil {
		t.Fatal("nonexistent/cross-organization zone accepted")
	} else {
		var problem *pgconn.PgError
		if !errors.As(err, &problem) || problem.Code != "23503" {
			t.Fatalf("expected organization-zone FK violation: %v", err)
		}
	}
	return other.Organization.ID
}

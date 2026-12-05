package storefront_test

import (
	"context"
	"errors"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/storefront"
	"smartpos/api/internal/platform/stripe"
)

var randomSlugAcceptancePattern = regexp.MustCompile(`^s-[0-9a-f]{16}$`)

func slugAliasAcceptance(
	t *testing.T,
	ctx context.Context,
	organizations *organization.Service,
	owner, org, foreignOrg string,
	shop storefront.Settings,
) {
	t.Helper()
	service := &storefront.Service{Organization: organizations}

	if !randomSlugAcceptancePattern.MatchString(shop.Slug) {
		t.Fatalf("new storefront did not receive a random slug: %q", shop.Slug)
	}

	// Updating settings with a client-supplied slug must ignore it and preserve
	// the server-assigned slug.
	updated, err := service.SaveSettings(ctx, owner, org, storefront.SettingsInput{
		Slug:            "client-attempt-override",
		Name:            shop.Name + " updated",
		TerminalID:      shop.TerminalID,
		Published:       true,
		AcceptingOrders: true,
		Revision:        shop.Revision,
	})
	if err != nil {
		t.Fatalf("update with ignored slug failed: %v", err)
	}
	if updated.Slug != shop.Slug {
		t.Fatalf("client slug changed storefront slug from %q to %q", shop.Slug, updated.Slug)
	}

	// Runtime role cannot mutate storefronts.slug or write storefront_slug_aliases.
	tx, _, err := organizations.Authorized(ctx, owner, org, "storefront.manage")
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SAVEPOINT slug_immutable"); err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(ctx, "UPDATE storefronts SET slug='hijacked-slug' WHERE organization_id=$1", org)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
		t.Fatalf("expected 23514 on slug update, got %v", err)
	}
	if _, err = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT slug_immutable"); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "SAVEPOINT alias_write_denied"); err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(ctx, "INSERT INTO storefront_slug_aliases(slug,organization_id) VALUES('runtime-injected',$1)", org)
	if !errors.As(err, &pgErr) || pgErr.Code != "42501" {
		t.Fatalf("expected 42501 when runtime writes alias table, got %v", err)
	}
	if _, err = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT alias_write_denied"); err != nil {
		t.Fatal(err)
	}
	if err = tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}

	// Seed a legacy pre-rotation alias via the ephemeral DB owner role, then verify
	// database disjointness/immutability guards and runtime RLS + API resolution.
	const legacyAlias = "legacy-alias-fixture"
	admin, err := pgx.Connect(ctx, os.Getenv("SMARTPOS_SINGLE_STORE_TEST_DSN"))
	if err != nil {
		t.Fatalf("connect ephemeral admin role: %v", err)
	}
	defer admin.Close(ctx)

	if _, err = admin.Exec(ctx, "INSERT INTO storefront_slug_aliases(slug,organization_id,is_migration_origin) VALUES($1,$2,true)", legacyAlias, org); err != nil {
		t.Fatalf("seed legacy alias: %v", err)
	}
	// Alias colliding with active storefront slug must be rejected.
	if _, err = admin.Exec(ctx, "INSERT INTO storefront_slug_aliases(slug,organization_id) VALUES($1,$2)", shop.Slug, org); !errors.As(err, &pgErr) || pgErr.Code != "23505" {
		t.Fatalf("expected 23505 on alias colliding with active slug, got %v", err)
	}
	// Alias rows are immutable once recorded.
	if _, err = admin.Exec(ctx, "UPDATE storefront_slug_aliases SET slug='rewritten-alias' WHERE slug=$1", legacyAlias); !errors.As(err, &pgErr) || pgErr.Code != "23514" {
		t.Fatalf("expected 23514 on alias update, got %v", err)
	}
	// storefront_slug_taken reports both active slugs and aliases as taken.
	for _, candidate := range []string{shop.Slug, legacyAlias} {
		var taken bool
		if err = organizations.Pool.QueryRow(ctx, "SELECT storefront_slug_taken($1)", candidate).Scan(&taken); err != nil || !taken {
			t.Fatalf("storefront_slug_taken(%q) = %v, err=%v; want true", candidate, taken, err)
		}
	}
	var unusedTaken bool
	if err = organizations.Pool.QueryRow(ctx, "SELECT storefront_slug_taken('s-0000000000000000')").Scan(&unusedTaken); err != nil || unusedTaken {
		t.Fatalf("unused slug reported taken=%v err=%v", unusedTaken, err)
	}

	// RLS isolates storefront_slug_aliases per organization under smartpos_runtime.
	rlsTx, _, err := organizations.Authorized(ctx, owner, foreignOrg, "storefront.manage")
	if err != nil {
		t.Fatal(err)
	}
	var visibleToForeign int
	if err = rlsTx.QueryRow(ctx, "SELECT count(*) FROM storefront_slug_aliases WHERE slug=$1", legacyAlias).Scan(&visibleToForeign); err != nil || visibleToForeign != 0 {
		rlsTx.Rollback(ctx)
		t.Fatalf("alias leaked across RLS: count=%d err=%v", visibleToForeign, err)
	}
	if err = rlsTx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}

	// PublicSettings and BrowseProducts resolve the old alias to the shop and
	// return its canonical random slug.
	resolved, err := service.PublicSettings(ctx, legacyAlias)
	if err != nil {
		t.Fatalf("PublicSettings via alias failed: %v", err)
	}
	if resolved.Slug != shop.Slug {
		t.Fatalf("PublicSettings via alias returned slug %q, want canonical %q", resolved.Slug, shop.Slug)
	}

	variant := seedSourceProduct(t, ctx, organizations, owner, org, shop.BranchID, shop.LocationID, shop.LocationID)
	catalog, err := service.BrowseProducts(ctx, legacyAlias, storefront.CatalogQuery{Page: 1})
	if err != nil || catalog.Total != 1 {
		t.Fatalf("BrowseProducts via alias failed: total=%d err=%v", catalog.Total, err)
	}

	// Single-store pinning must still deny foreign aliases.
	pinned := &storefront.Service{Organization: &organization.Service{Pool: organizations.Pool, SingleStoreOrganizationID: foreignOrg}}
	if _, err = pinned.PublicSettings(ctx, legacyAlias); !errors.Is(err, storefront.ErrNotFound) {
		t.Fatalf("pinned deployment exposed foreign alias: %v", err)
	}

	// Order tracking and customer payment lookups work through the old alias too.
	items := []storefront.ItemInput{{VariantID: variant, Quantity: "1.000"}}
	quote, err := service.Quote(ctx, legacyAlias, storefront.QuoteInput{Items: items})
	if err != nil {
		t.Fatalf("Quote via alias failed: %v", err)
	}
	orderInput := storefront.OrderInput{
		Items:        items,
		QuoteID:      quote.ID,
		Fulfillment:  "PICKUP",
		CustomerName: "Alias customer",
		ContactPhone: "0800000000",
		AccessToken:  strings.Repeat("a", 64),
	}
	order, err := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "a6200000-0000-4000-8000-000000000001", orderInput, quote)
	if err != nil {
		t.Fatalf("seed alias order: %v", err)
	}
	tracking := storefront.TrackingInput{OrderID: order.ID, AccessToken: orderInput.AccessToken}
	tracked, err := service.Track(ctx, legacyAlias, tracking)
	if err != nil || tracked.ID != order.ID {
		t.Fatalf("Track via alias failed: id=%q err=%v", tracked.ID, err)
	}
	gateway, err := stripe.NewSandbox("sk_test_syntheticAlias", "http://localhost:8088")
	if err != nil {
		t.Fatal(err)
	}
	payments, err := stripe.NewCustomerClient(gateway, persistenceSigningSecret, true)
	if err != nil {
		t.Fatal(err)
	}
	payService := &storefront.Service{Organization: organizations, CustomerPayments: payments}
	attempt, err := payService.BeginCustomerPayment(ctx, legacyAlias, tracking)
	if err != nil {
		t.Fatalf("BeginCustomerPayment via alias failed: %v", err)
	}
	if attempt.Slug != shop.Slug {
		t.Fatalf("new payment attempt should freeze canonical slug %q, got %q", shop.Slug, attempt.Slug)
	}
	lookedUp, err := payService.CustomerPayment(ctx, legacyAlias, tracking)
	if err != nil || lookedUp.OrderID != order.ID {
		t.Fatalf("CustomerPayment via alias failed: %v", err)
	}

	// An attempt frozen before rotation keeps the pre-rotation slug. Recreate
	// that state the way migration 62 does: freeze the attempt under the shop's
	// slug, then (as the migrator) move the shop to a new random slug and
	// record the frozen one as an alias. Both dispatch checks must accept it.
	inflightInput := orderInput
	inflightInput.AccessToken = strings.Repeat("b", 64)
	inflight, err := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "a6200000-0000-4000-8000-000000000002", inflightInput, quote)
	if err != nil {
		t.Fatalf("seed in-flight order: %v", err)
	}
	inflightTracking := storefront.TrackingInput{OrderID: inflight.ID, AccessToken: inflightInput.AccessToken}
	frozenAttempt, err := payService.BeginCustomerPayment(ctx, shop.Slug, inflightTracking)
	if err != nil || frozenAttempt.Slug != shop.Slug {
		t.Fatalf("freeze pre-rotation attempt: slug=%q err=%v", frozenAttempt.Slug, err)
	}
	const rotatedSlug = "s-0123456789abcdef"
	rotation, err := admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		"SELECT set_config('app.organization_id',$1,true)",
		"ALTER TABLE storefronts DISABLE TRIGGER storefront_slug_immutable",
		"UPDATE storefronts SET slug='" + rotatedSlug + "' WHERE organization_id=$1",
		"ALTER TABLE storefronts ENABLE TRIGGER storefront_slug_immutable",
		"INSERT INTO storefront_slug_aliases(slug,organization_id) VALUES('" + shop.Slug + "',$1)",
	} {
		var args []any
		if strings.Contains(statement, "$1") {
			args = []any{org}
		}
		if _, err = rotation.Exec(ctx, statement, args...); err != nil {
			rotation.Rollback(ctx)
			t.Fatalf("simulate slug rotation (%s): %v", statement, err)
		}
	}
	if err = rotation.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	var dispatched string
	checkout := &checkoutGatewayFixture{CustomerClient: payments}
	checkout.create = func(_ context.Context, charge stripe.CustomerCharge) (stripe.CustomerSession, error) {
		dispatched = charge.Slug
		return stripe.CustomerSession{}, stripe.ErrUnavailable
	}
	checkout.retrieve = func(context.Context, stripe.CustomerCharge, string) (stripe.CustomerSession, error) {
		return stripe.CustomerSession{}, stripe.ErrUnavailable
	}
	dispatchService := &storefront.Service{Organization: organizations, CustomerPayments: checkout}
	if _, err = dispatchService.CreateCustomerCheckout(ctx, rotatedSlug, inflightTracking); !errors.Is(err, stripe.ErrUnavailable) {
		t.Fatalf("in-flight pre-rotation attempt was not dispatched: %v", err)
	}
	if dispatched != shop.Slug {
		t.Fatalf("dispatch must keep the frozen pre-rotation slug %q, got %q", shop.Slug, dispatched)
	}
	verify, _, err := organizations.Authorized(ctx, owner, org, "storefront.manage")
	if err != nil {
		t.Fatal(err)
	}
	defer verify.Rollback(ctx)
	var frozen string
	var dispatchRows int
	if err = verify.QueryRow(ctx, `SELECT attempt.slug,(SELECT count(*) FROM online_payment_dispatches WHERE organization_id=$1 AND order_id=$2)
	 FROM online_payment_attempts attempt WHERE attempt.organization_id=$1 AND attempt.order_id=$2`, org, inflight.ID).Scan(&frozen, &dispatchRows); err != nil || frozen != shop.Slug || dispatchRows != 1 {
		t.Fatalf("pre-rotation attempt changed or was not durably dispatched: slug=%q dispatches=%d err=%v", frozen, dispatchRows, err)
	}
}

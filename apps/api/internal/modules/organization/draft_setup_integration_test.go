package organization_test

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/restaurant"
	"smartpos/api/internal/platform/stripe"
	"smartpos/api/internal/testsupport"
)

// unreachableGateway proves the MFA denial happens before any Stripe call.
type unreachableGateway struct{ t *testing.T }

func (gateway unreachableGateway) Enabled() bool { return true }
func (gateway unreachableGateway) Live() bool    { return false }
func (gateway unreachableGateway) CreateConnectedAccount(context.Context, string) (stripe.ConnectedAccount, error) {
	gateway.t.Fatal("Stripe account created without MFA")
	return stripe.ConnectedAccount{}, nil
}
func (gateway unreachableGateway) AccountOnboardingLink(context.Context, string, string, stripe.OnboardingReturn) (string, error) {
	gateway.t.Fatal("Stripe onboarding link issued without MFA")
	return "", nil
}
func (gateway unreachableGateway) RetrieveConnectedAccount(context.Context, string) (stripe.ConnectedAccount, error) {
	gateway.t.Fatal("Stripe account read without MFA")
	return stripe.ConnectedAccount{}, nil
}

// markLaunched binds a synthetic test-mode payout account so the store is no
// longer a pre-launch draft and every Owner operation requires MFA again.
func markLaunched(t *testing.T, ctx context.Context, admin *pgxpool.Pool, org, account string) {
	t.Helper()
	tx, err := admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true)", org); err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO restaurant_payment_accounts(organization_id,livemode,account_id) VALUES($1,false,$2)`, org, account)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		t.Fatal(err)
	}
}

// verifyDraftSetupWithoutMFA: an Owner may create and draft a restaurant with a
// primary session, but Stripe onboarding, completion and any launched store
// still require MFA.
func verifyDraftSetupWithoutMFA(t *testing.T, ctx context.Context, pool, admin *pgxpool.Pool, auth identity.Handler, template string) {
	t.Helper()
	const email = "draft-owner@example.test"
	var user string
	if err := pool.QueryRow(ctx, `INSERT INTO users(email,email_normalized,password_hash,display_name,email_verified_at)
	 SELECT $2,$2,password_hash,'Synthetic draft owner',clock_timestamp() FROM users WHERE id=$1 RETURNING id`, template, email).Scan(&user); err != nil {
		t.Fatal(err)
	}
	_, token, _, err := auth.Service.Login(ctx, email, "Synthetic-owner-gate-password-2026")
	if err != nil {
		t.Fatal(err)
	}
	primary := testsupport.Authenticate(t, ctx, auth, token)
	organizations := &organization.Service{Pool: pool}
	created, err := organizations.CreateRestaurant(primary, user, "e1000000-0000-4000-8000-000000000001", organization.OrganizationInput{Name: "Draft restaurant", BusinessType: "RESTAURANT"})
	if err != nil || created.Membership.UserID != user {
		t.Fatalf("primary session must create a pre-launch restaurant draft: %v", err)
	}
	org := created.Organization.ID
	service := &restaurant.Service{Organization: organizations, Payments: unreachableGateway{t}}
	if state, problem := service.Setup(primary, user, org, ""); problem != nil || state.OrganizationID != org {
		t.Fatalf("primary session must read its draft setup: %v", problem)
	}
	profile := restaurant.SetupProfileInput{Name: "Draft restaurant", BusinessType: "RESTAURANT", Address: "Synthetic draft address"}
	if state, problem := service.SaveProfile(primary, user, org, "e1000000-0000-4000-8000-000000000002", profile); problem != nil || state.OrganizationID != org {
		t.Fatalf("primary session must save its draft setup: %v", problem)
	}
	verifyDraftTableReplacement(t, primary, service, user, org)
	before := setupBusinessSnapshot(t, ctx, pool, user, org)
	if url, problem := service.StartPaymentAccountOnboarding(primary, user, org, stripe.ReturnToSetup); !errors.Is(problem, identity.ErrMFARequired) || url != "" {
		t.Fatalf("Stripe onboarding must require MFA: %v", problem)
	}
	if status, problem := service.RefreshPaymentAccount(primary, user, org); !errors.Is(problem, identity.ErrMFARequired) || !reflect.DeepEqual(status, restaurant.PaymentAccountStatus{}) {
		t.Fatalf("Stripe refresh must require MFA: %v", problem)
	}
	if state, problem := service.Complete(primary, user, org, "", "e1000000-0000-4000-8000-000000000003"); !errors.Is(problem, identity.ErrMFARequired) || !reflect.DeepEqual(state, restaurant.SetupState{}) {
		t.Fatalf("completing setup must require MFA: %v", problem)
	}
	if setupBusinessSnapshot(t, ctx, pool, user, org) != before {
		t.Fatal("MFA denial changed draft setup state")
	}
	// A bound payout account means the store is no longer a draft.
	markLaunched(t, ctx, admin, org, "acct_DraftLaunched1")
	if state, problem := service.Setup(primary, user, org, ""); !errors.Is(problem, identity.ErrMFARequired) || !reflect.DeepEqual(state, restaurant.SetupState{}) {
		t.Fatalf("launched store setup must require MFA: %v", problem)
	}
	if state, problem := service.SaveProfile(primary, user, org, "e1000000-0000-4000-8000-000000000004", profile); !errors.Is(problem, identity.ErrMFARequired) || !reflect.DeepEqual(state, restaurant.SetupState{}) {
		t.Fatalf("launched store setup write must require MFA: %v", problem)
	}
	if _, problem := organizations.Context(primary, user, org); !errors.Is(problem, identity.ErrMFARequired) {
		t.Fatalf("launched store Context must require MFA: %v", problem)
	}
	if listed, problem := organizations.List(primary, user); !errors.Is(problem, identity.ErrMFARequired) || listed != nil {
		t.Fatalf("list including a launched store must require MFA: %v", problem)
	}
	if _, problem := organizations.CreateRestaurant(primary, user, "e1000000-0000-4000-8000-000000000005", organization.OrganizationInput{Name: "Second draft", BusinessType: "RESTAURANT"}); !errors.Is(problem, identity.ErrMFARequired) {
		t.Fatalf("an Owner with a launched store must use MFA to create another: %v", problem)
	}
	assured := testsupport.EnrollMFA(t, ctx, auth, email, "Synthetic-owner-gate-password-2026")
	if _, problem := organizations.Context(assured.Context, user, org); problem != nil {
		t.Fatalf("MFA Context for launched store failed: %v", problem)
	}
	verifyRetainedDraftAndCompletedLaunch(t, ctx, admin, auth, template)
}

func verifyDraftTableReplacement(t *testing.T, ctx context.Context, service *restaurant.Service, user, org string) {
	t.Helper()
	input := restaurant.SetupTablesInput{
		QREnabled: true,
		Zones:     []restaurant.SetupZoneInput{{Code: "MAIN", Name: "Main"}},
		Tables: []restaurant.SetupTableInput{
			{Code: "TABLE_1", Name: "Remove", ZoneCode: "MAIN", Seats: 2},
			{Code: "TABLE_2", Name: "Keep", ZoneCode: "MAIN", Seats: 2},
		},
	}
	initial, err := service.SaveTables(ctx, user, org, "e1000000-0000-4000-8000-000000000010", input)
	if err != nil || len(initial.IssuedTableQRTokens) != 2 {
		t.Fatalf("expected two initial tables with QR codes: %v", err)
	}
	input.Tables = []restaurant.SetupTableInput{input.Tables[1]}
	if _, err = service.SaveTables(ctx, user, org, "e1000000-0000-4000-8000-000000000011", input); err != nil {
		t.Fatal(err)
	}
	input.Tables = append(input.Tables, restaurant.SetupTableInput{Name: "New", ZoneCode: "MAIN", Seats: 2})
	const key = "e1000000-0000-4000-8000-000000000012"
	saved, err := service.SaveTables(ctx, user, org, key, input)
	if err != nil || len(saved.IssuedTableQRTokens) != 1 {
		t.Fatalf("only the new table should receive a QR code: %v", err)
	}
	newTable := saved.IssuedTableQRTokens[0]
	if newTable.Code != "TABLE_3" || newTable.TableID == initial.IssuedTableQRTokens[0].TableID {
		t.Fatal("new table reused the removed table's identity")
	}
	tables, ok := saved.Tables.(map[string]any)
	if !ok {
		t.Fatal("expected organization setup table settings")
	}
	active, _ := tables["tables"].([]map[string]any)
	if len(active) != 2 || active[0]["code"] != "TABLE_2" || active[0]["id"] != initial.IssuedTableQRTokens[1].TableID || active[1]["code"] != "TABLE_3" {
		t.Fatal("expected the same retained table and the new table in active setup")
	}
	replay, err := service.SaveTables(ctx, user, org, key, input)
	if err != nil || !reflect.DeepEqual(replay.IssuedTableQRTokens, saved.IssuedTableQRTokens) {
		t.Fatalf("replaying the save changed the allocated table identity: %v", err)
	}
}

// verifyRetainedDraftAndCompletedLaunch covers the legacy branch path: a
// primary session can create and draft it, completion requires MFA, and a
// completed setup (no Stripe account) is launched and requires MFA again.
func verifyRetainedDraftAndCompletedLaunch(t *testing.T, ctx context.Context, admin *pgxpool.Pool, auth identity.Handler, template string) {
	t.Helper()
	const email = "draft-branch-owner@example.test"
	pool := auth.Service.Pool
	var user string
	if err := pool.QueryRow(ctx, `INSERT INTO users(email,email_normalized,password_hash,display_name,email_verified_at)
	 SELECT $2,$2,password_hash,'Synthetic branch draft owner',clock_timestamp() FROM users WHERE id=$1 RETURNING id`, template, email).Scan(&user); err != nil {
		t.Fatal(err)
	}
	_, token, _, err := auth.Service.Login(ctx, email, "Synthetic-owner-gate-password-2026")
	if err != nil {
		t.Fatal(err)
	}
	primary := testsupport.Authenticate(t, ctx, auth, token)
	organizations := &organization.Service{Pool: pool}
	created, err := organizations.Create(primary, user, "e2000000-0000-4000-8000-000000000001", organization.CreateInput{OrganizationInput: organization.OrganizationInput{Name: "Branch draft", BusinessType: "RESTAURANT"}})
	if err != nil || len(created.Branches) != 1 {
		t.Fatalf("primary session must create a retained-branch restaurant draft: %v", err)
	}
	org, branch := created.Organization.ID, created.Branches[0].ID
	service := &restaurant.Service{Organization: organizations}
	if state, problem := service.Setup(primary, user, org, branch); problem != nil || state.BranchID != branch {
		t.Fatalf("primary session must read retained draft setup: %v", problem)
	}
	if _, problem := service.SavePayments(primary, user, org, "e2000000-0000-4000-8000-000000000002", restaurant.SetupPaymentsInput{BranchID: branch, Cash: true}); problem != nil {
		t.Fatalf("primary session must save retained draft setup: %v", problem)
	}
	if state, problem := service.Complete(primary, user, org, branch, "e2000000-0000-4000-8000-000000000003"); !errors.Is(problem, identity.ErrMFARequired) || !reflect.DeepEqual(state, restaurant.SetupState{}) {
		t.Fatalf("retained completion must require MFA: %v", problem)
	}
	// Completed setup without any Stripe account is launched.
	tx, err := admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true)", org); err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO restaurant_setup_progress(organization_id,branch_id,status,current_step,completed_at,created_by,updated_by)
		 VALUES($1,$2,'COMPLETED',6,now(),$3,$3) ON CONFLICT(organization_id) DO UPDATE SET status='COMPLETED',current_step=6,completed_at=now()`, org, branch, user)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		t.Fatal(err)
	}
	if state, problem := service.Setup(primary, user, org, branch); !errors.Is(problem, identity.ErrMFARequired) || !reflect.DeepEqual(state, restaurant.SetupState{}) {
		t.Fatalf("completed setup must require MFA: %v", problem)
	}
	if _, problem := organizations.Context(primary, user, org); !errors.Is(problem, identity.ErrMFARequired) {
		t.Fatalf("completed store Context must require MFA: %v", problem)
	}
}

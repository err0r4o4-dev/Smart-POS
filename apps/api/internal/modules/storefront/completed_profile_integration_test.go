package storefront_test

import (
	"context"
	"errors"
	"testing"

	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/restaurant"
)

// verifyCompletedProfileMFA proves a primary-only session cannot change a
// launched restaurant, even with a current revision.
func verifyCompletedProfileMFA(t *testing.T, ctx, primary context.Context, organizations *organization.Service, owner, org string) {
	t.Helper()
	service := &restaurant.Service{Organization: organizations}
	state, err := service.Setup(ctx, owner, org, "")
	if err != nil || !state.Completed {
		t.Fatalf("read completed setup: completed=%v err=%v", state.Completed, err)
	}
	blank := ""
	address := "Primary only address"
	input := restaurant.RestaurantProfileInput{Revision: state.Revision, Name: "Primary only edit", ContactEmail: &blank, ContactPhone: &blank, Address: &address}
	if _, err = service.SaveRestaurantProfile(primary, owner, org, input); !errors.Is(err, identity.ErrMFARequired) {
		t.Fatalf("completed profile edit did not require MFA: %v", err)
	}
	if _, err = service.SaveRestaurantServices(primary, owner, org, restaurant.RestaurantServicesInput{Revision: state.Revision, Delivery: true}); !errors.Is(err, identity.ErrMFARequired) {
		t.Fatalf("completed service addition did not require MFA: %v", err)
	}
	if _, err = service.SaveRestaurantPayments(primary, owner, org, restaurant.RestaurantPaymentsInput{Revision: state.Revision, BankTransfer: true}); !errors.Is(err, identity.ErrMFARequired) {
		t.Fatalf("completed payment addition did not require MFA: %v", err)
	}
}

func verifyCompletedProfileEdit(t *testing.T, ctx, guestCtx context.Context, organizations *organization.Service, owner, guest, org, previousAddress string) {
	t.Helper()
	service := &restaurant.Service{Organization: organizations}
	before, err := service.Setup(ctx, owner, org, "")
	if err != nil || !before.Completed {
		t.Fatalf("read completed setup: completed=%v err=%v", before.Completed, err)
	}
	modes := before.Services
	address := "99 ถนนทดสอบ ต.คลองตัน อ.คลองเตย จ.กรุงเทพมหานคร 10110"
	location := &restaurant.SetupLocationInput{Latitude: 13.7325, Longitude: 100.5841, Address: address, Confirmed: true}
	email, phone := "edited@example.test", "0811111111"
	input := restaurant.RestaurantProfileInput{Revision: before.Revision, Name: "Edited restaurant", ContactEmail: &email, ContactPhone: &phone, Address: &address, Location: location}

	if _, err = service.SaveRestaurantProfile(guestCtx, guest, org, input); !errors.Is(err, organization.ErrDenied) && !errors.Is(err, organization.ErrNotFound) {
		t.Fatalf("foreign user edited completed profile: %v", err)
	}
	stale := input
	stale.Revision = before.Revision - 1
	if _, err = service.SaveRestaurantProfile(ctx, owner, org, stale); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("stale profile revision accepted: %v", err)
	}

	saved, err := service.SaveRestaurantProfile(ctx, owner, org, input)
	if err != nil {
		t.Fatalf("completed profile edit failed: %v", err)
	}
	if !saved.Completed || saved.Revision != before.Revision+1 || saved.Location == nil || saved.Location.Address != address || !saved.Location.Confirmed {
		t.Fatalf("completed profile result: completed=%v revision=%d->%d location=%+v", saved.Completed, before.Revision, saved.Revision, saved.Location)
	}
	if saved.Services.DineIn != modes.DineIn || saved.Services.Takeaway != modes.Takeaway || saved.Services.Delivery != modes.Delivery {
		t.Fatal("profile edit changed service modes")
	}
	if _, err = service.SaveRestaurantProfile(ctx, owner, org, input); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("profile edit reused a consumed revision: %v", err)
	}
	if _, err = service.SaveProfile(ctx, owner, org, "93711111-1111-4111-8111-111111111111", restaurant.SetupProfileInput{Name: "Setup bypass", BusinessType: "RESTAURANT", Address: previousAddress}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("completed setup draft endpoint reopened: %v", err)
	}
	// The older organization update must not change identity after launch.
	launched, err := organizations.Context(ctx, owner, org)
	if err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*organization.OrganizationInput){
		"business type": func(input *organization.OrganizationInput) { input.BusinessType = "RETAIL" },
		"code":          func(input *organization.OrganizationInput) { input.Code = "RENAMED01" },
	} {
		changed := launched.Organization.OrganizationInput
		change(&changed)
		if _, err = organizations.Update(ctx, owner, org, changed); !errors.Is(err, organization.ErrConflict) {
			t.Fatalf("organization update changed %s after launch: %v", name, err)
		}
	}
	unchanged := launched.Organization.OrganizationInput
	unchanged.ContactPhone = "0822222222"
	if _, err = organizations.Update(ctx, owner, org, unchanged); err != nil {
		t.Fatalf("organization update of other fields after launch failed: %v", err)
	}

	// Services and payment methods can be added after launch, never removed.
	enabled := saved
	if enabled, err = service.SaveRestaurantServices(ctx, owner, org, restaurant.RestaurantServicesInput{Revision: saved.Revision, Delivery: true}); err != nil {
		t.Fatalf("add delivery after launch: %v", err)
	}
	if !enabled.Services.Delivery || enabled.Services.DineIn != modes.DineIn || enabled.Services.Takeaway != modes.Takeaway || enabled.Revision != saved.Revision+1 {
		t.Fatalf("service addition changed other modes: %+v", enabled.Services)
	}
	if _, err = service.SaveRestaurantServices(ctx, owner, org, restaurant.RestaurantServicesInput{Revision: enabled.Revision}); !errors.Is(err, restaurant.ErrInput) {
		t.Fatalf("empty service addition accepted: %v", err)
	}
	if _, err = service.SaveRestaurantServices(ctx, owner, org, restaurant.RestaurantServicesInput{Revision: enabled.Revision - 1, Pickup: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("stale service revision accepted: %v", err)
	}
	// Asking for a mode that is already on changes nothing and records nothing.
	if _, err = service.SaveRestaurantServices(ctx, owner, org, restaurant.RestaurantServicesInput{Revision: enabled.Revision, Delivery: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("no-op service addition accepted: %v", err)
	}
	if enabled, err = service.SaveRestaurantPayments(ctx, owner, org, restaurant.RestaurantPaymentsInput{Revision: enabled.Revision, BankTransfer: true}); err != nil {
		t.Fatalf("add bank transfer after launch: %v", err)
	}
	payments, _ := enabled.Payments.(map[string]any)
	if payments["bank_transfer"] != true || payments["cash"] != true {
		t.Fatalf("payment addition changed existing methods: %+v", enabled.Payments)
	}
	if _, err = service.SaveRestaurantPayments(ctx, owner, org, restaurant.RestaurantPaymentsInput{Revision: enabled.Revision, PromptPay: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("PromptPay added without a ready payment account: %v", err)
	}
	if _, err = service.SaveRestaurantPayments(ctx, owner, org, restaurant.RestaurantPaymentsInput{Revision: enabled.Revision - 1, Cash: true, BankTransfer: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("stale payment revision accepted: %v", err)
	}
	if _, err = service.SaveRestaurantPayments(ctx, owner, org, restaurant.RestaurantPaymentsInput{Revision: enabled.Revision, Cash: true}); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("no-op payment addition accepted: %v", err)
	}
	if _, err = service.SaveRestaurantPayments(guestCtx, guest, org, restaurant.RestaurantPaymentsInput{Revision: enabled.Revision, BankTransfer: true}); !errors.Is(err, organization.ErrDenied) && !errors.Is(err, organization.ErrNotFound) {
		t.Fatalf("foreign user added a payment method: %v", err)
	}

	tx, _, err := organizations.Authorized(ctx, owner, org, "organization.read")
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var name, storedEmail, storedPhone, stored string
	var audits, serviceAudits, paymentAudits int
	var cash, bank, delivery bool
	err = tx.QueryRow(ctx, `SELECT o.name,o.contact_email,o.contact_phone,o.address,
	 (SELECT count(*) FROM organization_audit_events WHERE organization_id=$1 AND event_type='RESTAURANT_PROFILE_UPDATED'),
	 (SELECT count(*) FROM organization_audit_events WHERE organization_id=$1 AND event_type='RESTAURANT_SERVICES_ADDED'),
	 (SELECT count(*) FROM organization_audit_events WHERE organization_id=$1 AND event_type='RESTAURANT_PAYMENTS_ADDED'),
	 p.cash_enabled,p.bank_transfer_enabled,p.delivery
	 FROM organizations o JOIN restaurant_profiles p ON p.organization_id=o.id WHERE o.id=$1`, org).Scan(&name, &storedEmail, &storedPhone, &stored, &audits, &serviceAudits, &paymentAudits, &cash, &bank, &delivery)
	if err != nil || name != input.Name || storedEmail != email || storedPhone != "0822222222" || stored != address || audits != 1 || serviceAudits != 1 || paymentAudits != 1 || !cash || !bank || !delivery {
		t.Fatalf("stored profile/audit mismatch: name=%q email=%q phone=%q address=%q audits=%d/%d/%d cash=%v bank=%v delivery=%v err=%v", name, storedEmail, storedPhone, stored, audits, serviceAudits, paymentAudits, cash, bank, delivery, err)
	}
}

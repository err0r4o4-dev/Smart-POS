package storefront

import (
	"context"
	"errors"

	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/restaurant"
)

// SaveSetupDraft uses the caller's locked, MFA-authorized completion transaction.
// A zero revision makes this create-only; it never publishes or opens ordering.
func SaveSetupDraft(ctx context.Context, authorization *organization.Authorization, user, org string, draft restaurant.SetupStorefrontDraft) error {
	input := SettingsInput{Name: draft.Name, ContactPhone: draft.ContactPhone, Description: draft.Description, PickupInstructions: draft.PickupInstructions, ShippingFee: draft.ShippingFee}
	if err := input.validate(); err != nil {
		return restaurant.ErrInput
	}
	_, err := saveOrganizationSettings(ctx, authorization, user, org, input)
	if errors.Is(err, ErrConflict) {
		return restaurant.ErrConflict
	}
	return err
}

func saveOrganizationSettings(ctx context.Context, authorization *organization.Authorization, user, org string, input SettingsInput) (Settings, error) {
	tx := authorization.Tx
	var profileExists bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM restaurant_profiles WHERE organization_id=$1)", org).Scan(&profileExists); err != nil {
		return Settings{}, err
	}
	if !profileExists {
		return Settings{}, ErrConflict
	}
	current, err := settings(ctx, tx, org)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return Settings{}, err
	}
	exists := err == nil
	if exists {
		if current.TerminalID != "" || current.Revision != input.Revision {
			return Settings{}, ErrConflict
		}
		input.Slug = current.Slug
	} else {
		if input.Revision != 0 {
			return Settings{}, ErrConflict
		}
		slug, slugErr := uniqueRandomSlug(ctx, tx)
		if slugErr != nil {
			return Settings{}, dbError(slugErr)
		}
		input.Slug = slug
	}
	if err = authorization.Recheck(ctx); err != nil {
		return Settings{}, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO storefronts(organization_id,source_kind,slug,name,description,contact_phone,pickup_instructions,delivery_enabled,shipping_fee,category_codes,cover_image_url,opening_hours)
	 VALUES($1,'RESTAURANT',$2,$3,$4,$5,$6,$7,$8,COALESCE($9::text[],'{}'),COALESCE($10::text,''),$11::jsonb)
	 ON CONFLICT(organization_id) DO UPDATE SET name=excluded.name,description=excluded.description,
	 contact_phone=excluded.contact_phone,pickup_instructions=excluded.pickup_instructions,
	 delivery_enabled=excluded.delivery_enabled,shipping_fee=excluded.shipping_fee,category_codes=COALESCE($9::text[],storefronts.category_codes),
	 cover_image_url=COALESCE($10::text,storefronts.cover_image_url),opening_hours=COALESCE($11::jsonb,storefronts.opening_hours),revision=storefronts.revision+1,updated_at=now()`,
		org, input.Slug, input.Name, input.Description, input.ContactPhone, input.PickupInstructions, input.DeliveryEnabled, input.ShippingFee, input.CategoryCodes, input.CoverImageURL, input.OpeningHours)
	if err != nil {
		return Settings{}, dbError(err)
	}
	if err = authorization.Recheck(ctx); err != nil {
		return Settings{}, err
	}
	if err = organization.RecordAudit(ctx, tx, org, user, "storefront.updated", org); err != nil {
		return Settings{}, err
	}
	result, err := settings(ctx, tx, org)
	if err != nil {
		return Settings{}, err
	}
	return result, nil
}

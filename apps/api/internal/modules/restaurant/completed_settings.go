package restaurant

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
)

// Post-launch settings. Setup steps lock once a restaurant is open; these
// narrower writes cover what an Owner may still change. Each one requires MFA,
// an exact profile revision, and records an audit event. Services and payment
// methods can only be added, so live orders never lose a mode they rely on.

// Contact fields are pointers so an omitted field is rejected instead of being
// read as "clear this value"; send "" to clear one on purpose.
type RestaurantProfileInput struct {
	Revision     int64               `json:"revision"`
	Name         string              `json:"name"`
	ContactEmail *string             `json:"contact_email"`
	ContactPhone *string             `json:"contact_phone"`
	Address      *string             `json:"address"`
	Location     *SetupLocationInput `json:"location,omitempty"`
}

type RestaurantServicesInput struct {
	Revision int64 `json:"revision"`
	DineIn   bool  `json:"dine_in"`
	Takeaway bool  `json:"takeaway"`
	Delivery bool  `json:"delivery"`
	Pickup   bool  `json:"pickup"`
}

type RestaurantPaymentsInput struct {
	Revision     int64 `json:"revision"`
	Cash         bool  `json:"cash"`
	BankTransfer bool  `json:"bank_transfer"`
	PromptPay    bool  `json:"promptpay"`
}

func profileText(value string, maximum int, required bool) bool {
	length := utf8.RuneCountInString(value)
	return length <= maximum && (!required || length > 0) && !strings.ContainsAny(value, "\x00\r\n")
}

func (input *RestaurantProfileInput) normalize() error {
	if input.ContactEmail == nil || input.ContactPhone == nil || input.Address == nil {
		return ErrInput
	}
	name, email := strings.TrimSpace(input.Name), strings.TrimSpace(*input.ContactEmail)
	phone, address := strings.TrimSpace(*input.ContactPhone), strings.TrimSpace(*input.Address)
	if input.Revision < 1 || !profileText(name, 200, true) || !profileText(phone, 30, false) || !profileText(address, 1000, false) {
		return ErrInput
	}
	if email != "" {
		normalized, err := identity.NormalizeEmail(email)
		if err != nil {
			return ErrInput
		}
		email = normalized
	}
	if input.Location != nil {
		if input.Location.Address != address || input.Location.Validate() != nil {
			return ErrInput
		}
	}
	input.Name, input.ContactEmail, input.ContactPhone, input.Address = name, &email, &phone, &address
	return nil
}

func (input RestaurantServicesInput) any() bool {
	return input.DineIn || input.Takeaway || input.Delivery || input.Pickup
}

func (input RestaurantPaymentsInput) any() bool {
	return input.Cash || input.BankTransfer || input.PromptPay
}

// completedWrite runs one post-launch change under MFA, the organization lock
// and an exact revision check, then bumps the revision and records the audit.
func (service *Service) completedWrite(ctx context.Context, user, org string, revision int64, event string, write func(*organization.Authorization, SetupState) error) (SetupState, error) {
	authorization, err := service.beginOrganizationSetup(ctx, user, org)
	if err != nil {
		return SetupState{}, err
	}
	tx := authorization.Tx
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT 1 FROM restaurant_profiles WHERE organization_id=$1 FOR UPDATE", org); err != nil {
		return SetupState{}, dbError(err)
	}
	state, err := readOrganizationSetup(ctx, tx, org, service.paymentsLive())
	if err != nil {
		return SetupState{}, err
	}
	if !state.Completed || state.Revision != revision {
		return SetupState{}, ErrConflict
	}
	if err = authorization.Recheck(ctx); err != nil {
		return SetupState{}, err
	}
	if err = write(authorization, state); err != nil {
		return SetupState{}, err
	}
	if err = authorization.Recheck(ctx); err != nil {
		return SetupState{}, err
	}
	if _, err = tx.Exec(ctx, "UPDATE restaurant_profiles SET revision=revision+1,updated_by=$2,updated_at=now() WHERE organization_id=$1", org, user); err != nil {
		return SetupState{}, dbError(err)
	}
	if err = organization.RecordAudit(ctx, tx, org, user, event, org); err != nil {
		return SetupState{}, err
	}
	state, err = readOrganizationSetup(ctx, tx, org, service.paymentsLive())
	if err != nil {
		return SetupState{}, err
	}
	if err = authorization.Recheck(ctx); err != nil {
		return SetupState{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return SetupState{}, dbError(err)
	}
	return state, nil
}

// SaveRestaurantProfile changes the launched restaurant's contact details and
// confirmed location. Business type, code and service modes are not editable.
func (service *Service) SaveRestaurantProfile(ctx context.Context, user, org string, input RestaurantProfileInput) (SetupState, error) {
	if err := input.normalize(); err != nil {
		return SetupState{}, err
	}
	return service.completedWrite(ctx, user, org, input.Revision, "RESTAURANT_PROFILE_UPDATED", func(authorization *organization.Authorization, _ SetupState) error {
		tx := authorization.Tx
		if _, err := tx.Exec(ctx, "UPDATE organizations SET name=$2,contact_email=$3,contact_phone=$4,address=$5,updated_at=now() WHERE id=$1",
			org, input.Name, *input.ContactEmail, *input.ContactPhone, *input.Address); err != nil {
			return dbError(err)
		}
		if err := authorization.Recheck(ctx); err != nil {
			return err
		}
		var location any
		if input.Location != nil {
			encoded, err := json.Marshal(input.Location)
			if err != nil {
				return err
			}
			location = encoded
		}
		_, err := tx.Exec(ctx, `UPDATE restaurant_profiles SET
		 location=CASE WHEN $2::jsonb IS NOT NULL THEN $2::jsonb WHEN location->>'address' IS DISTINCT FROM $3 THEN NULL ELSE location END
		 WHERE organization_id=$1`, org, location, *input.Address)
		return dbError(err)
	})
}

// SaveRestaurantServices turns on additional service modes. Modes already on
// stay on; use availability pauses to stop taking a mode temporarily.
func (service *Service) SaveRestaurantServices(ctx context.Context, user, org string, input RestaurantServicesInput) (SetupState, error) {
	if !input.any() || input.Revision < 1 {
		return SetupState{}, ErrInput
	}
	return service.completedWrite(ctx, user, org, input.Revision, "RESTAURANT_SERVICES_ADDED", func(authorization *organization.Authorization, state SetupState) error {
		before := state.Services
		pickupOn := before.Pickup != nil && *before.Pickup
		if (!input.DineIn || before.DineIn) && (!input.Takeaway || before.Takeaway) && (!input.Delivery || before.Delivery) && (!input.Pickup || pickupOn) {
			// Every requested mode is already on: nothing to add or record.
			return ErrConflict
		}
		_, err := authorization.Tx.Exec(ctx, `UPDATE restaurant_profiles SET dine_in=dine_in OR $2,takeaway=takeaway OR $3,
		 delivery=delivery OR $4,pickup=pickup OR $5 WHERE organization_id=$1`, org, input.DineIn, input.Takeaway, input.Delivery, input.Pickup)
		if err != nil {
			return dbError(err)
		}
		pickup := pickupOn || input.Pickup
		after := ServiceModes{DineIn: before.DineIn || input.DineIn, Takeaway: before.Takeaway || input.Takeaway, Delivery: before.Delivery || input.Delivery, Pickup: &pickup}
		type snapshot struct {
			Modes ServiceModes `json:"service_modes"`
		}
		return appendSetupMenuRevision(ctx, authorization.Tx, org, user, snapshot{before}, snapshot{after})
	})
}

// SaveRestaurantPayments turns on additional payment methods. PromptPay needs
// a ready connected account, the same rule as first-time setup.
func (service *Service) SaveRestaurantPayments(ctx context.Context, user, org string, input RestaurantPaymentsInput) (SetupState, error) {
	if !input.any() || input.Revision < 1 {
		return SetupState{}, ErrInput
	}
	return service.completedWrite(ctx, user, org, input.Revision, "RESTAURANT_PAYMENTS_ADDED", func(authorization *organization.Authorization, state SetupState) error {
		tx := authorization.Tx
		current, _ := state.Payments.(map[string]any)
		on := func(name string) bool { value, _ := current[name].(bool); return value }
		if (!input.Cash || on("cash")) && (!input.BankTransfer || on("bank_transfer")) && (!input.PromptPay || on("promptpay")) {
			// Every requested method is already on: nothing to add or record.
			return ErrConflict
		}
		if input.PromptPay {
			account, err := readPaymentAccount(ctx, tx, org, service.paymentsLive())
			if err != nil {
				return err
			}
			if err = account.requirePromptPayReady(); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `UPDATE restaurant_profiles SET cash_enabled=cash_enabled OR $2,
		 bank_transfer_enabled=bank_transfer_enabled OR $3,promptpay_enabled=promptpay_enabled OR $4 WHERE organization_id=$1`,
			org, input.Cash, input.BankTransfer, input.PromptPay)
		return dbError(err)
	})
}

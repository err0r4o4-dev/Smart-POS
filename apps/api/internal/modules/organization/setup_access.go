package organization

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/identity"
)

// SessionOnly reports whether this authorization was granted to a live primary
// session without MFA assurance (pre-launch setup drafts only).
func (authorization *Authorization) SessionOnly() bool {
	return authorization == nil || authorization.access.SessionOnly()
}

// preLaunch reports whether the organization is a restaurant whose first-time
// setup has not been completed, with no bound Stripe account, sale or online
// order. Until then nothing is open to customers and no money has moved, so
// the Owner may draft setup with a primary session. The caller's transaction
// must be scoped to orgID (the checked tables use organization RLS).
func preLaunch(ctx context.Context, tx pgx.Tx, orgID string) (bool, error) {
	var draft bool
	err := tx.QueryRow(ctx, `SELECT o.business_type='RESTAURANT' AND o.status='ACTIVE'
	 AND NOT EXISTS(SELECT 1 FROM restaurant_profiles p WHERE p.organization_id=o.id AND p.completed_at IS NOT NULL)
	 AND NOT EXISTS(SELECT 1 FROM restaurant_setup_progress s WHERE s.organization_id=o.id AND s.status='COMPLETED')
	 AND NOT EXISTS(SELECT 1 FROM restaurant_payment_accounts a WHERE a.organization_id=o.id)
	 AND NOT EXISTS(SELECT 1 FROM sales s WHERE s.organization_id=o.id)
	 AND NOT EXISTS(SELECT 1 FROM online_orders s WHERE s.organization_id=o.id)
	 FROM organizations o WHERE o.id=$1`, orgID).Scan(&draft)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return draft, err
}

// ownedStoresAreDrafts fails with ErrMFARequired unless every active store the
// user owns is a pre-launch restaurant. Restaurant tables use organization RLS,
// so each store is checked under its own scope and the original scope restored.
func (service *Service) ownedStoresAreDrafts(ctx context.Context, tx pgx.Tx, userID, restoreOrg string) error {
	rows, err := tx.Query(ctx, `SELECT o.id::text FROM organizations o JOIN organization_memberships m ON m.organization_id=o.id
	 WHERE m.user_id=$1 AND m.role='OWNER' AND m.status='ACTIVE' AND o.status='ACTIVE' AND ($2::uuid IS NULL OR o.id=$2)`, userID, service.storeFilter())
	if err != nil {
		return err
	}
	owned := []string{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		owned = append(owned, id)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	for _, id := range owned {
		if _, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true)", id); err != nil {
			return err
		}
		draft, problem := preLaunch(ctx, tx, id)
		if problem != nil {
			return problem
		}
		if !draft {
			return identity.ErrMFARequired
		}
	}
	_, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true)", restoreOrg)
	return err
}

// draftOnlyAccess grants a primary session user-level access only while every
// owned store is still a pre-launch draft.
func (service *Service) draftOnlyAccess(ctx context.Context, tx pgx.Tx, userID string) (*identity.MFAAccess, error) {
	access, err := identity.RequireSession(ctx, tx, userID)
	if err != nil {
		return nil, err
	}
	if err = service.ownedStoresAreDrafts(ctx, tx, userID, ""); err != nil {
		return nil, err
	}
	return access, access.Recheck(ctx)
}

// AuthorizeSetup authorizes an Owner for first-time setup. A pre-launch
// restaurant accepts a live primary session; any launched organization still
// requires MFA. Completion, Stripe onboarding and every post-launch operation
// must use AuthorizeMFA instead.
func (service *Service) AuthorizeSetup(ctx context.Context, userID, orgID, permission string) (*Authorization, error) {
	tx, err := service.transaction(ctx, userID, orgID)
	if err != nil {
		return nil, err
	}
	fail := func(err error) (*Authorization, error) {
		tx.Rollback(ctx)
		return nil, err
	}
	draft, err := preLaunch(ctx, tx, orgID)
	if err != nil {
		return fail(err)
	}
	if !draft {
		tx.Rollback(ctx)
		return service.AuthorizeMFA(ctx, userID, orgID, permission)
	}
	access, err := identity.RequireSession(ctx, tx, userID)
	if err != nil {
		return fail(err)
	}
	actor, err := authorizeTransaction(ctx, tx, userID, orgID, permission)
	if err != nil {
		return fail(err)
	}
	// Completion locks the same organization row; recheck under that lock so a
	// concurrently launched store never accepts a primary-only session.
	if draft, err = preLaunch(ctx, tx, orgID); err != nil {
		return fail(err)
	}
	if !draft {
		return fail(identity.ErrMFARequired)
	}
	if err = access.Recheck(ctx); err != nil {
		return fail(err)
	}
	return &Authorization{Tx: tx, Actor: actor, access: access}, nil
}

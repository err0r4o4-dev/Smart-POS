package storefront

import (
	"context"
	"errors"

	"smartpos/api/internal/modules/restaurant"
)

// PublicTableQR identifies an enabled table without granting storefront or session access.
func (service *Service) PublicTableQR(ctx context.Context, org, token string) (restaurant.NativeTableQRContext, error) {
	if !service.resolvedOrganizationAllowed(&org) || !restaurant.ValidNativeTableQR(token) {
		return restaurant.NativeTableQRContext{}, ErrNotFound
	}
	tx, err := service.Organization.Pool.Begin(ctx)
	if err != nil {
		return restaurant.NativeTableQRContext{}, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true),set_config('app.user_id','',true)", org); err != nil {
		return restaurant.NativeTableQRContext{}, err
	}
	var id string
	if err = tx.QueryRow(ctx, "SELECT id::text FROM organizations WHERE id=$1 AND status='ACTIVE'", org).Scan(&id); err != nil {
		return restaurant.NativeTableQRContext{}, dbError(err)
	}
	table, err := restaurant.ResolveNativeTableQR(ctx, tx, id, token)
	if errors.Is(err, restaurant.ErrNotFound) {
		return restaurant.NativeTableQRContext{}, ErrNotFound
	}
	return table, err
}

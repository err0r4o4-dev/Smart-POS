package storefront

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/restaurant"
)

type publicTableQR struct {
	restaurant.NativeTableQRContext
	Restaurant *qrRestaurant `json:"restaurant,omitempty"`
}

type qrRestaurant struct {
	Slug          string       `json:"slug,omitempty"`
	Name          string       `json:"name"`
	Menu          []qrMenuItem `json:"menu"`
	CoverImageURL string       `json:"cover_image_url,omitempty"`
}

type qrMenuItem struct {
	VariantID string `json:"variant_id,omitempty"`
	Name      string `json:"name"`
	Variant   string `json:"variant"`
	Category  string `json:"category"`
	Price     string `json:"price"`
	ImageURL  string `json:"image_url,omitempty"`
	// Saleable choices let a guest build the same line the quote prices.
	ModifierGroups []restaurant.SaleableModifierGroup `json:"modifier_groups,omitempty"`
	unitType       string
}

var tableMenuImagePattern = regexp.MustCompile(`^/images/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*[.](webp|jpg|jpeg|png|avif|svg)$`)

func tableMenuImage(value string) string {
	if len(value) <= 300 && tableMenuImagePattern.MatchString(value) {
		return value
	}
	return ""
}

// PublicTableQR identifies a table and its guest menu without granting session access.
func (service *Service) PublicTableQR(ctx context.Context, org, token string) (publicTableQR, error) {
	if !service.resolvedOrganizationAllowed(&org) || !restaurant.ValidNativeTableQR(token) {
		return publicTableQR{}, ErrNotFound
	}
	tx, err := service.Organization.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return publicTableQR{}, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true),set_config('app.user_id','',true)", org); err != nil {
		return publicTableQR{}, err
	}
	var id, name string
	var showMenu bool
	if err = tx.QueryRow(ctx, `SELECT o.id::text,o.name,p.completed_at IS NOT NULL AND p.dine_in
		FROM organizations o JOIN restaurant_profiles p ON p.organization_id=o.id
		WHERE o.id=$1 AND o.status='ACTIVE'`, org).Scan(&id, &name, &showMenu); err != nil {
		return publicTableQR{}, dbError(err)
	}
	table, err := restaurant.ResolveNativeTableQR(ctx, tx, id, token)
	if errors.Is(err, restaurant.ErrNotFound) {
		return publicTableQR{}, ErrNotFound
	}
	if err != nil {
		return publicTableQR{}, err
	}
	result := publicTableQR{NativeTableQRContext: table}
	if showMenu {
		var slug, cover string
		err := tx.QueryRow(ctx, `SELECT CASE WHEN published THEN COALESCE(slug,'') ELSE '' END, COALESCE(cover_image_url,'') FROM storefronts WHERE organization_id=$1`, id).Scan(&slug, &cover)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return publicTableQR{}, err
		}
		if len(cover) > 300 || !coverImagePattern.MatchString(cover) {
			cover = ""
		}
		menu, err := readQRMenu(ctx, tx, id)
		if err != nil {
			return publicTableQR{}, err
		}
		result.Restaurant = &qrRestaurant{Slug: slug, Name: name, Menu: menu, CoverImageURL: cover}
	}
	return result, nil
}

func readQRMenu(ctx context.Context, tx pgx.Tx, org string) ([]qrMenuItem, error) {
	rows, err := tx.Query(ctx, `SELECT v.id::text,p.name,v.name,c.name,v.selling_price::text,COALESCE(v.attributes->>'storefront_image_url',''),u.unit_type
		FROM restaurant_menu_items m
		JOIN products p ON (p.organization_id,p.id)=(m.organization_id,m.product_id)
		JOIN product_variants v ON (v.organization_id,v.product_id,v.id)=(m.organization_id,m.product_id,m.variant_id)
		JOIN restaurant_menu_categories mc ON (mc.organization_id,mc.category_id)=(p.organization_id,p.category_id)
		JOIN categories c ON (c.organization_id,c.id)=(mc.organization_id,mc.category_id)
		JOIN units u ON (u.organization_id,u.id)=(v.organization_id,v.unit_id)
		WHERE m.organization_id=$1 AND p.status='ACTIVE' AND v.status='ACTIVE'
			AND c.status='ACTIVE' AND u.status='ACTIVE' AND v.currency='THB'
			AND NOT EXISTS (SELECT 1 FROM quality_recalls r WHERE r.organization_id=m.organization_id AND r.variant_id=m.variant_id AND r.batch_id IS NULL)
		ORDER BY c.name,p.name,v.name,v.id`, org)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	menu := []qrMenuItem{}
	for rows.Next() {
		var item qrMenuItem
		if err := rows.Scan(&item.VariantID, &item.Name, &item.Variant, &item.Category, &item.Price, &item.ImageURL, &item.unitType); err != nil {
			return nil, err
		}
		item.ImageURL = tableMenuImage(item.ImageURL)
		menu = append(menu, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for index := range menu {
		item := &menu[index]
		if item.unitType != "COUNT" && item.unitType != "PACKAGING" {
			continue
		}
		groups, err := restaurant.ReadSaleableModifierGroups(ctx, tx, org, item.VariantID)
		if err != nil && !errors.Is(err, restaurant.ErrNotFound) {
			return nil, err
		}
		item.ModifierGroups = groups
	}
	return menu, nil
}

package catalog

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/menurevision"
	"smartpos/api/internal/modules/organization"
)

const variantColumns = "id::text,organization_id::text,product_id::text,sku,name,attributes,unit_id::text,cost_price::text,selling_price::text,status,revision,currency"

func readVariant(row pgx.Row) (Variant, error) {
	item := Variant{Barcodes: []Barcode{}}
	err := row.Scan(&item.ID, &item.OrganizationID, &item.ProductID, &item.SKU, &item.Name, &item.Attributes, &item.UnitID, &item.CostPrice, &item.SellingPrice, &item.Status, &item.Revision, &item.Currency)
	return item, databaseError(err)
}
func variants(ctx context.Context, tx pgx.Tx, org, product string) ([]Variant, error) {
	items := []Variant{}
	rows, err := tx.Query(ctx, "SELECT "+variantColumns+" FROM product_variants WHERE organization_id=$1 AND product_id=$2 ORDER BY created_at,id", org, product)
	if err != nil {
		return items, err
	}
	for rows.Next() {
		item, err := readVariant(rows)
		if err != nil {
			rows.Close()
			return items, err
		}
		items = append(items, item)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return items, err
	}
	for index := range items {
		items[index].Barcodes, err = barcodes(ctx, tx, org, items[index].ID)
		if err != nil {
			return items, err
		}
	}
	return items, nil
}
func menuUnit(ctx context.Context, tx pgx.Tx, org string) (string, error) {
	const lookup = `SELECT id::text FROM units WHERE organization_id=$1 AND code IN ('EA','MENU_ITEM') AND unit_type='COUNT' AND status='ACTIVE' AND base_unit_id IS NULL ORDER BY code LIMIT 1`
	var id string
	err := tx.QueryRow(ctx, lookup, org).Scan(&id)
	if !errors.Is(err, pgx.ErrNoRows) {
		return id, databaseError(err)
	}
	// Existing unit codes and names may belong to legacy retail units.
	_, err = tx.Exec(ctx, `INSERT INTO units(organization_id,code,name,unit_type) VALUES($1,'MENU_ITEM','รายการเมนู','COUNT') ON CONFLICT DO NOTHING`, org)
	if err != nil {
		return "", databaseError(err)
	}
	err = tx.QueryRow(ctx, lookup, org).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrConflict
	}
	return id, databaseError(err)
}

func saveVariant(ctx context.Context, authorization *organization.Authorization, org, product, id string, input VariantInput) (Variant, error) {
	tx := authorization.Tx
	if err := input.validate(); err != nil {
		return Variant{}, err
	}
	if id == "" && input.UnitID == "" {
		if err := authorization.Recheck(ctx); err != nil {
			return Variant{}, err
		}
		unit, err := menuUnit(ctx, tx, org)
		if err != nil {
			return Variant{}, err
		}
		input.UnitID = unit
	}
	if err := reference(ctx, tx, org, "units", &input.UnitID); err != nil {
		return Variant{}, err
	}
	var productStatus string
	if err := tx.QueryRow(ctx, "SELECT status FROM products WHERE organization_id=$1 AND id=$2", org, product).Scan(&productStatus); err != nil {
		return Variant{}, databaseError(err)
	}
	if productStatus == "ARCHIVED" {
		return Variant{}, ErrConflict
	}
	attributes, _ := json.Marshal(input.Attributes)
	var row pgx.Row
	if id == "" {
		var count int
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM product_variants WHERE organization_id=$1 AND product_id=$2", org, product).Scan(&count); err != nil {
			return Variant{}, err
		}
		if count >= 100 {
			return Variant{}, ErrConflict
		}
		if err := authorization.Recheck(ctx); err != nil {
			return Variant{}, err
		}
		row = tx.QueryRow(ctx, "INSERT INTO product_variants(organization_id,product_id,sku,name,attributes,unit_id,cost_price,selling_price,status,currency) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,currency FROM organizations WHERE id=$1 RETURNING "+variantColumns, org, product, input.SKU, input.Name, attributes, input.UnitID, input.CostPrice, input.SellingPrice, input.Status)
	} else {
		current, err := readVariant(tx.QueryRow(ctx, "SELECT "+variantColumns+" FROM product_variants WHERE organization_id=$1 AND product_id=$2 AND id=$3", org, product, id))
		if err != nil {
			return Variant{}, err
		}
		if current.Revision != input.Revision || current.SKU != input.SKU {
			return Variant{}, ErrConflict
		}
		if productStatus == "ACTIVE" && current.Status == "ACTIVE" && input.Status != "ACTIVE" {
			var count int
			if err = tx.QueryRow(ctx, "SELECT count(*) FROM product_variants WHERE organization_id=$1 AND product_id=$2 AND status='ACTIVE'", org, product).Scan(&count); err != nil {
				return Variant{}, err
			}
			if count <= 1 {
				return Variant{}, ErrConflict
			}
		}
		if err := authorization.Recheck(ctx); err != nil {
			return Variant{}, err
		}
		row = tx.QueryRow(ctx, "UPDATE product_variants SET name=$4,attributes=$5,unit_id=$6,cost_price=$7,selling_price=$8,status=$9,revision=revision+1,updated_at=now() WHERE organization_id=$1 AND product_id=$2 AND id=$3 RETURNING "+variantColumns, org, product, id, input.Name, attributes, input.UnitID, input.CostPrice, input.SellingPrice, input.Status)
	}
	item, err := readVariant(row)
	if err != nil {
		return item, err
	}
	if id == "" {
		if err = syncRestaurantMenuItem(ctx, tx, org, product, item.ID); err != nil {
			return Variant{}, err
		}
	}
	if err = authorization.Recheck(ctx); err != nil {
		return Variant{}, err
	}
	item.Barcodes, err = barcodes(ctx, tx, org, item.ID)
	return item, err
}
func variantMenuState(ctx context.Context, tx pgx.Tx, item Variant) ([]byte, error) {
	var registered bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (
	  SELECT 1 FROM restaurant_menu_items m
	  JOIN products p ON p.organization_id=m.organization_id AND p.id=m.product_id
	  JOIN restaurant_menu_categories c ON c.organization_id=p.organization_id AND c.category_id=p.category_id
	  WHERE m.organization_id=$1 AND m.product_id=$2 AND m.variant_id=$3
	)`, item.OrganizationID, item.ProductID, item.ID).Scan(&registered); err != nil || !registered {
		return nil, err
	}
	return json.Marshal(struct {
		VariantID    string `json:"variant_id"`
		Name         string `json:"name"`
		UnitID       string `json:"unit_id"`
		SellingPrice string `json:"selling_price"`
		Status       string `json:"status"`
	}{item.ID, item.Name, item.UnitID, item.SellingPrice, item.Status})
}

func (service *Service) SaveVariant(ctx context.Context, user, org, product, id string, input VariantInput) (Variant, error) {
	permission := "catalog.update"
	if id == "" {
		permission = "catalog.create"
	}
	authorization, err := service.Organization.AuthorizeMFA(ctx, user, org, permission)
	if err != nil {
		return Variant{}, err
	}
	tx, actor := authorization.Tx, authorization.Actor
	defer tx.Rollback(ctx)
	if !uuidPattern.MatchString(product) || (id != "" && !uuidPattern.MatchString(id)) {
		return Variant{}, ErrNotFound
	}
	var before []byte
	if id != "" {
		current, err := readVariant(tx.QueryRow(ctx, "SELECT "+variantColumns+" FROM product_variants WHERE organization_id=$1 AND product_id=$2 AND id=$3", org, product, id))
		if err != nil {
			return privateReadResult(ctx, authorization, Variant{}, err)
		}
		if err = authorization.Recheck(ctx); err != nil {
			return Variant{}, err
		}
		if input.Status == "ARCHIVED" || current.Status == "ARCHIVED" {
			allowed := false
			for _, value := range actor.Permissions {
				if value == "catalog.archive" {
					allowed = true
				}
			}
			if !allowed {
				return Variant{}, organization.ErrDenied
			}
		}
		before, err = variantMenuState(ctx, tx, current)
		if err != nil {
			return privateReadResult(ctx, authorization, Variant{}, err)
		}
		if input.UnitID == "" {
			input.UnitID = current.UnitID
		}
	}
	item, err := saveVariant(ctx, authorization, org, product, id, input)
	if err != nil {
		return privateReadResult(ctx, authorization, Variant{}, err)
	}
	if before != nil {
		after, err := variantMenuState(ctx, tx, item)
		if err != nil {
			return privateReadResult(ctx, authorization, Variant{}, err)
		}
		if err = authorization.Recheck(ctx); err != nil {
			return Variant{}, err
		}
		if err = menurevision.AppendChange(ctx, tx, org, user, before, after); errors.Is(err, menurevision.ErrExhausted) {
			return Variant{}, ErrConflict
		} else if err != nil {
			return privateReadResult(ctx, authorization, Variant{}, err)
		}
	}
	if err = finish(ctx, authorization, org, user, "catalog.variant.saved", item.ID); err != nil {
		return Variant{}, err
	}
	return item, nil
}

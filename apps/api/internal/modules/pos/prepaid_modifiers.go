package pos

import (
	"context"

	"github.com/jackc/pgx/v5"
)

func addPrepaidModifierTotals(ctx context.Context, tx pgx.Tx, org string, cart *Cart) error {
	return addOnlineModifierTotals(ctx, tx, org, cart, `JOIN online_payment_attempts pay ON pay.organization_id=doc.organization_id AND pay.order_id=doc.id
	 WHERE doc.organization_id=$1 AND doc.cart_id=$2 AND doc.stock_policy='MENU_ONLY'
	 AND pay.state='PAID' AND NOT pay.stock_hold_released AND item.modifier_total>0`)
}

// addOrderModifierTotals applies the frozen option prices of the cash order
// linked to the cart; cash orders have no payment attempt.
func addOrderModifierTotals(ctx context.Context, tx pgx.Tx, org string, cart *Cart) error {
	return addOnlineModifierTotals(ctx, tx, org, cart, `WHERE doc.organization_id=$1 AND doc.cart_id=$2 AND doc.stock_policy='MENU_ONLY'
	 AND doc.payment_method='CASH' AND item.modifier_total>0`)
}

func addOnlineModifierTotals(ctx context.Context, tx pgx.Tx, org string, cart *Cart, filter string) error {
	rows, err := tx.Query(ctx, `SELECT item.variant_id::text,item.modifier_total::text FROM online_orders doc
	 JOIN online_order_items item ON item.organization_id=doc.organization_id AND item.order_id=doc.id
	 `+filter, org, cart.ID)
	if err != nil {
		return dbError(err)
	}
	defer rows.Close()
	extras := map[string]int64{}
	for rows.Next() {
		var id, amount string
		if err := rows.Scan(&id, &amount); err != nil {
			return dbError(err)
		}
		extra, err := scaled(amount, 2)
		if err != nil {
			return ErrPrice
		}
		extras[id] = extra
	}
	if err := rows.Err(); err != nil {
		return dbError(err)
	}
	return applyPrepaidModifiers(cart, extras)
}

func applyPrepaidModifiers(cart *Cart, extras map[string]int64) error {
	if len(extras) == 0 {
		return nil
	}
	if cart.Pricing.Discount != "0.00" {
		return ErrPrice
	}
	add := func(value string, extra int64) (string, error) {
		base, err := scaled(value, 2)
		if err != nil || extra < 0 || extra > maxDecimal-base {
			return "", ErrPrice
		}
		return money(base + extra), nil
	}
	var total int64
	cartItems, pricingItems := 0, 0
	for index := range cart.Items {
		item := &cart.Items[index]
		extra, ok := extras[item.VariantID]
		if !ok {
			continue
		}
		if extra <= 0 || extra > maxDecimal-total {
			return ErrPrice
		}
		gross, err := add(item.GrossTotal, extra)
		if err != nil {
			return err
		}
		item.GrossTotal, item.LineTotal, item.ModifierTotal = gross, gross, money(extra)
		total += extra
		cartItems++
	}
	for index := range cart.Pricing.Lines {
		line := &cart.Pricing.Lines[index]
		if extra, ok := extras[line.VariantID]; ok {
			gross, err := add(line.Gross, extra)
			if err != nil {
				return err
			}
			line.Gross, line.Net = gross, gross
			pricingItems++
		}
	}
	if cartItems != len(extras) || pricingItems != len(extras) {
		return ErrPrice
	}
	gross, err := add(cart.Pricing.Subtotal, total)
	if err != nil {
		return err
	}
	cart.Pricing.Subtotal, cart.Pricing.Total, cart.Total = gross, gross, gross
	return nil
}

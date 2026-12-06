package storefront

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/restaurant"
)

type nativeDineInOrder struct {
	ID, TableCode, TableName, Total string
	Items                           []dineInOrderLine
}

type dineInOrderLine struct {
	Line
	BasePrice string `json:"base_price"`
	UnitType  string `json:"unit_type"`
	Category  string `json:"category"`
}

var nativeDineInQuotePattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

// saveNativeDineInOrder requires the caller's scoped, organization-locked
// transaction and authenticated cart. It saves the confirmed order only;
// payment and kitchen admission are separate operations. The caller commits.
func saveNativeDineInOrder(ctx context.Context, tx pgx.Tx, org, proof, key, confirmed string, items []nativeMenuLineInput, canSell bool) (nativeDineInOrder, error) {
	proofDigest, ok := restaurant.TableSessionProofDigest(proof)
	if !ok {
		return nativeDineInOrder{}, ErrNotFound
	}
	if !uuidPattern.MatchString(key) || len(items) == 0 || len(items) > 100 {
		return nativeDineInOrder{}, ErrInput
	}
	if !nativeDineInQuotePattern.MatchString(confirmed) {
		return nativeDineInOrder{}, ErrQuote
	}
	fingerprint := digest(struct {
		Quote string
		Items []nativeMenuLineInput
	}{confirmed, items})

	// The session proof can recover an already-committed result, even after
	// the session ends. Inactive sessions cannot create new orders.
	var order nativeDineInOrder
	var previous string
	err := tx.QueryRow(ctx, `SELECT o.id::text,o.table_code,o.table_name,o.total::text,o.items,o.request_fingerprint
		FROM restaurant_dine_in_orders o
		JOIN restaurant_table_sessions s ON s.organization_id=o.organization_id AND s.id=o.session_id
		WHERE o.organization_id=$1 AND o.idempotency_key=$2 AND s.proof_digest=$3`,
		org, key, proofDigest).Scan(&order.ID, &order.TableCode, &order.TableName, &order.Total, &order.Items, &previous)
	switch {
	case err == nil:
		if previous != fingerprint {
			return nativeDineInOrder{}, ErrConflict
		}
		return order, nil
	case !errors.Is(err, pgx.ErrNoRows):
		return nativeDineInOrder{}, dbError(err)
	}

	quote, err := confirmNativeDineIn(ctx, tx, org, proof, items, confirmed, canSell)
	if err != nil {
		return nativeDineInOrder{}, err
	}
	lines := make([]dineInOrderLine, 0, len(quote.Checkout.Menu.Items))
	for _, item := range quote.Checkout.Menu.Items {
		line := item.Line
		line.SelectedOptions = item.Options
		lines = append(lines, dineInOrderLine{Line: line, BasePrice: item.BasePrice, UnitType: item.UnitType, Category: item.Category})
	}
	err = tx.QueryRow(ctx, `INSERT INTO restaurant_dine_in_orders
		(organization_id,session_id,table_id,table_code,table_name,idempotency_key,request_fingerprint,total,items)
		SELECT s.organization_id,s.id,s.table_id,$4,$5,$6,$7,$8,$9
		FROM restaurant_table_sessions s WHERE s.organization_id=$1 AND s.proof_digest=$2 AND s.table_id=$3
		RETURNING id::text,table_code,table_name,total::text,items`,
		org, proofDigest, quote.Table.TableID, quote.Table.Code, quote.Table.Name, key, fingerprint, quote.Checkout.Total, lines).
		Scan(&order.ID, &order.TableCode, &order.TableName, &order.Total, &order.Items)
	if err != nil {
		return nativeDineInOrder{}, dbError(err)
	}
	return order, nil
}

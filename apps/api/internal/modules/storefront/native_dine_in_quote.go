package storefront

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/restaurant"
)

type nativeDineInQuote struct {
	Table    restaurant.NativeTableQRContext
	Checkout nativeCheckoutQuote
}

// quoteNativeDineIn requires the scoped organization lock, an authenticated
// cart and server-checked selling eligibility. A static table QR cannot
// authorize checkout; only the current private session proof can.
func quoteNativeDineIn(ctx context.Context, tx pgx.Tx, org, proof string, items []nativeMenuLineInput, canSell bool) (nativeDineInQuote, error) {
	session, err := restaurant.AdmitLockedTableSession(ctx, tx, org, proof, canSell)
	switch {
	case errors.Is(err, restaurant.ErrNotFound):
		return nativeDineInQuote{}, ErrNotFound
	case errors.Is(err, restaurant.ErrClosed):
		return nativeDineInQuote{}, ErrClosed
	case err != nil:
		return nativeDineInQuote{}, err
	}
	menu, err := quoteNativeMenu(ctx, tx, org, items)
	if err != nil {
		return nativeDineInQuote{}, err
	}
	checkout, err := priceNativeCheckout(menu, "DINE_IN", "")
	if err != nil {
		return nativeDineInQuote{}, err
	}
	sessionDigest, _ := restaurant.TableSessionProofDigest(proof)
	checkout.ConfirmationID = digest(struct {
		Version, Organization, Table, Session, Quote string
	}{"native-dine-in-v1", org, session.Table.TableID, sessionDigest, checkout.ConfirmationID})
	return nativeDineInQuote{Table: session.Table, Checkout: checkout}, nil
}

// A caller creating an order must confirm and write in the same transaction.
// Committed replays use the frozen order snapshot instead of this gate.
func confirmNativeDineIn(ctx context.Context, tx pgx.Tx, org, proof string, items []nativeMenuLineInput, confirmed string, canSell bool) (nativeDineInQuote, error) {
	if confirmed == "" {
		return nativeDineInQuote{}, ErrQuote
	}
	quote, err := quoteNativeDineIn(ctx, tx, org, proof, items, canSell)
	if err != nil {
		return nativeDineInQuote{}, err
	}
	if quote.Checkout.ConfirmationID != confirmed {
		return nativeDineInQuote{}, ErrQuote
	}
	return quote, nil
}

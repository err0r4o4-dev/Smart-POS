package storefront

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

type tableLookupTx struct {
	pgx.Tx
	args []any
	row  pgx.Row
}

func (tx *tableLookupTx) QueryRow(_ context.Context, _ string, args ...any) pgx.Row {
	tx.args = args
	return tx.row
}

type tableLookupRow struct{ err error }

func (row tableLookupRow) Scan(destinations ...any) error {
	if row.err != nil {
		return row.err
	}
	*destinations[0].(*string) = "table-id"
	*destinations[1].(*string) = "T01"
	return nil
}

func TestDineInTableLookup(t *testing.T) {
	token := strings.Repeat("a", 64)
	tx := &tableLookupTx{row: tableLookupRow{}}
	id, code, err := dineInTable(context.Background(), tx, "org", "branch", token)
	if err != nil || id != "table-id" || code != "T01" {
		t.Fatalf("unexpected lookup: %s %s %v", id, code, err)
	}
	if len(tx.args) != 3 || tx.args[0] != "org" || tx.args[1] != "branch" || tx.args[2] != accessHash(token) {
		t.Fatal("table lookup must scope organization/branch and hash the token")
	}
	tx = &tableLookupTx{row: tableLookupRow{err: pgx.ErrNoRows}}
	if _, _, err = dineInTable(context.Background(), tx, "org", "branch", token); !errors.Is(err, ErrInput) {
		t.Fatalf("unknown table token: %v", err)
	}
	for _, invalid := range []string{"short", strings.Repeat("G", 64)} {
		tx = &tableLookupTx{}
		if _, _, err = dineInTable(context.Background(), tx, "org", "branch", invalid); !errors.Is(err, ErrInput) || tx.args != nil {
			t.Fatal("invalid token must fail before query")
		}
	}
	if id, code, err = dineInTable(context.Background(), nil, "org", "branch", ""); err != nil || id != "" || code != "" {
		t.Fatal("ordinary pickup must not require table lookup")
	}
}

func TestQuoteRejectsInvalidTableContextBeforeDatabase(t *testing.T) {
	service := &Service{}
	for _, input := range []QuoteInput{
		{TableToken: "invalid"},
		{TableToken: strings.Repeat("a", 64), Fulfillment: "DELIVERY"},
	} {
		if _, err := service.Quote(context.Background(), "test-shop", input); !errors.Is(err, ErrInput) {
			t.Fatalf("invalid table context accepted: %v", err)
		}
	}
}

func TestOrderTableContextValidation(t *testing.T) {
	input := OrderInput{Items: []ItemInput{{VariantID: "11111111-1111-4111-8111-111111111111", Quantity: "1.000"}}, QuoteID: strings.Repeat("a", 64), AccessToken: strings.Repeat("b", 64), CustomerName: "Guest", ContactPhone: "0800000000", TableToken: strings.Repeat("c", 64)}
	if err := input.validate(); err != nil {
		t.Fatal(err)
	}
	original := digest(input)
	input.TableToken = strings.Repeat("d", 64)
	if digest(input) == original {
		t.Fatal("table token must participate in order replay fingerprint")
	}
	input.Fulfillment = "DELIVERY"
	input.DeliveryAddress = "Synthetic test address"
	if err := input.validate(); !errors.Is(err, ErrInput) {
		t.Fatal("table order must not allow delivery")
	}
}

func TestTableOrderNeedsNoCustomerDetails(t *testing.T) {
	base := OrderInput{Items: []ItemInput{{VariantID: "11111111-1111-4111-8111-111111111111", Quantity: "1.000"}}, QuoteID: strings.Repeat("a", 64), AccessToken: strings.Repeat("b", 64), TableToken: strings.Repeat("c", 64)}
	for _, method := range []string{"", PaymentCash} {
		input := base
		input.PaymentMethod = method
		if err := input.validate(); err != nil {
			t.Fatalf("table order without name/phone (%q) rejected: %v", method, err)
		}
	}
	// A malformed phone is still refused; only an omitted one is allowed.
	bad := base
	bad.ContactPhone = "x"
	if err := bad.validate(); !errors.Is(err, ErrInput) {
		t.Fatal("table order accepted a malformed phone")
	}
	// Ordinary pickup still requires the customer to identify themselves.
	pickup := base
	pickup.TableToken = ""
	if err := pickup.validate(); !errors.Is(err, ErrInput) {
		t.Fatal("pickup order accepted without name/phone")
	}
	if got := tableCustomerName("T1"); got != "โต๊ะ T1" {
		t.Fatalf("table customer name = %q", got)
	}
}

type nativeFallbackTx struct {
	pgx.Tx
	calls int
}

func (tx *nativeFallbackTx) QueryRow(_ context.Context, _ string, _ ...any) pgx.Row {
	tx.calls++
	if tx.calls == 1 {
		return tableLookupRow{err: pgx.ErrNoRows}
	}
	return nativeTableLookupRow{}
}

type nativeTableLookupRow struct{}

func (nativeTableLookupRow) Scan(destinations ...any) error {
	*destinations[0].(*string) = "native-table-id"
	*destinations[1].(*string) = "TABLE_1"
	*destinations[2].(*string) = "Table 1"
	*destinations[3].(*string) = "hash"
	return nil
}

func TestDineInTableFallbackToNativeDiningTables(t *testing.T) {
	token := strings.Repeat("b", 64)
	tx := &nativeFallbackTx{}
	id, code, err := dineInTable(context.Background(), tx, "org", "branch", token)
	if err != nil || id != "" || code != "TABLE_1" || tx.calls != 2 {
		t.Fatalf("unexpected native fallback lookup: id=%q code=%q err=%v calls=%d", id, code, err, tx.calls)
	}
}

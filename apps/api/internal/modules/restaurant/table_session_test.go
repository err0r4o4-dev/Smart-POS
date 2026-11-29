package restaurant

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestTableSessionProofDigest(t *testing.T) {
	proof, digest, err := newTableSessionProof()
	if err != nil {
		t.Fatal(err)
	}
	if len(proof) != 43 || len(digest) != 64 {
		t.Fatalf("issued proof=%d chars digest=%d chars", len(proof), len(digest))
	}
	again, ok := tableSessionProofDigest(proof)
	if !ok || again != digest {
		t.Fatal("issued proof did not parse back to its digest")
	}
	other, _, err := newTableSessionProof()
	if err != nil || other == proof {
		t.Fatal("two issued proofs were equal")
	}
	// A 32-byte value whose final character carries non-zero padding bits.
	canonical := base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	for name, value := range map[string]string{
		"empty":         "",
		"short":         proof[:42],
		"long":          proof + "A",
		"standard b64":  strings.Repeat("+", 43),
		"padded":        proof[:42] + "=",
		"whitespace":    " " + proof[1:],
		"non-canonical": canonical[:42] + "B",
		"qr token":      strings.Repeat("a", 64),
	} {
		if _, ok := tableSessionProofDigest(value); ok {
			t.Errorf("%s proof accepted", name)
		}
	}
	if _, ok := tableSessionProofDigest(canonical); !ok {
		t.Fatal("canonical zero proof rejected")
	}
}

func TestStartLockedTableSessionRejectsDisabledQROrdering(t *testing.T) {
	const org = "74000000-0000-4000-8000-000000000007"
	tx := &disabledQRSessionTx{t: t, org: org}
	session, err := StartLockedTableSession(context.Background(), tx, org, strings.Repeat("a", 64), true)
	if !errors.Is(err, ErrClosed) || session != (StartedTableSession{}) || tx.inserted {
		t.Fatalf("QR ordering disabled: want a closed restaurant and no session, got err=%v session=%t inserted=%t", err, session != (StartedTableSession{}), tx.inserted)
	}
}

type disabledQRSessionTx struct {
	pgx.Tx
	t        *testing.T
	org      string
	inserted bool
}

type sessionTestRow func(...any) error

func (scan sessionTestRow) Scan(dest ...any) error { return scan(dest...) }

func (tx *disabledQRSessionTx) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	tx.t.Helper()
	if len(args) != 0 && args[0] != tx.org {
		tx.t.Fatal("table session query did not use the expected restaurant scope")
	}
	at := time.Date(2026, time.November, 29, 5, 0, 0, 0, time.UTC)
	return sessionTestRow(func(dest ...any) error {
		switch {
		case strings.Contains(sql, "FROM restaurant_dining_tables"):
			*dest[0].(*string), *dest[1].(*string), *dest[2].(*string), *dest[3].(*string) = "table-id", "T1", "Table 1", "qr-digest"
		case strings.Contains(sql, "qr_ordering_enabled"):
			*dest[0].(*time.Time), *dest[1].(*bool) = at, false
		case sql == "SELECT clock_timestamp()":
			*dest[0].(*time.Time) = at
		case strings.Contains(sql, "SELECT dine_in,takeaway,pickup,delivery"):
			*dest[0].(*bool) = true
		case strings.Contains(sql, "JOIN restaurant_availability"):
			*dest[0].(*string) = "UTC"
			*dest[1].(*[]AvailabilityWindow) = []AvailabilityWindow{{Weekday: 7, Start: "00:00", End: "24:00"}}
		case strings.Contains(sql, "INSERT INTO restaurant_table_sessions"):
			tx.inserted = true
			*dest[0].(*time.Time) = at.Add(2 * time.Hour)
		default:
			tx.t.Fatal("unexpected table session query")
		}
		return nil
	})
}

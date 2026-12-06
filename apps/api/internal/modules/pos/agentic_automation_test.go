package pos

import (
	"errors"
	"fmt"
	"testing"
)

// Pure domain tests: no database, HTTP listener, customer data or payment provider.
func TestAgenticPaymentBoundaries(t *testing.T) {
	tests := []struct {
		name, method, total, received, change string
		invalid                              bool
	}{
		{"MONEY-01_cash_cent_change", "CASH", "19.99", "20.00", "0.01", false},
		{"MONEY-02_exact_cash", "CASH", "0.30", "0.30", "0.00", false},
		{"MONEY-03_maximum_cash_change", "CASH", "0.01", "9999999999999999.99", "9999999999999999.98", false},
		{"MONEY-04_cash_underpayment", "CASH", "100.00", "99.99", "", true},
		{"MONEY-05_qr_exact", "QR_MANUAL", "100.00", "100.00", "0.00", false},
		{"MONEY-06_qr_overpayment", "QR_MANUAL", "100.00", "100.01", "", true},
		{"MONEY-07_bank_exact", "BANK_TRANSFER_MANUAL", "100.00", "100.00", "0.00", false},
		{"MONEY-08_bank_underpayment", "BANK_TRANSFER_MANUAL", "100.00", "99.99", "", true},
		{"MONEY-09_zero_net_no_funds", "NONE", "0.00", "0.00", "0.00", false},
		{"MONEY-10_zero_net_with_funds", "NONE", "0.00", "0.01", "", true},
		{"MONEY-11_none_positive_total", "NONE", "0.01", "0.01", "", true},
		{"MONEY-12_cash_zero_total", "CASH", "0.00", "0.00", "", true},
		{"MONEY-13_unknown_method", "CARD", "10.00", "10.00", "", true},
		{"MONEY-14_exponent_tender", "CASH", "10.00", "1e2", "", true},
		{"MONEY-15_subcent_total", "CASH", "10.001", "20.00", "", true},
		{"MONEY-16_overflow_tender", "CASH", "10.00", "10000000000000000.00", "", true},
		{"MONEY-17_negative_tender", "CASH", "10.00", "-10.00", "", true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			change, err := payment(test.method, test.total, test.received)
			if test.invalid {
				if !errors.Is(err, ErrInput) {
					t.Fatalf("expected ErrInput, got change=%q err=%v", change, err)
				}
				return
			}
			if err != nil || change != test.change {
				t.Fatalf("change=%q err=%v; want %q", change, err, test.change)
			}
		})
	}
}

func TestAgenticLineRoundingBoundaries(t *testing.T) {
	tests := []struct {
		name, price, quantity string
		cents                 int64
		invalid               bool
	}{
		{"ROUND-01_below_half_cent", "0.01", "0.499", 0, false},
		{"ROUND-02_half_cent_rounds_up", "0.01", "0.500", 1, false},
		{"ROUND-03_one_and_half_cents", "0.03", "0.500", 2, false},
		{"ROUND-04_weighted_item", "19.99", "1.125", 2249, false},
		{"ROUND-05_maximum_exact_value", "9999999999999999.99", "1", maxDecimal, false},
		{"ROUND-06_zero_quantity", "10.00", "0", 0, true},
		{"ROUND-07_negative_quantity", "10.00", "-1", 0, true},
		{"ROUND-08_excess_quantity_precision", "10.00", "1.0001", 0, true},
		{"ROUND-09_negative_price", "-0.01", "1", 0, true},
		{"ROUND-10_total_overflow", "9999999999999999.99", "2", 0, true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got, err := lineTotal(test.price, test.quantity)
			if test.invalid {
				if !errors.Is(err, ErrInput) {
					t.Fatalf("expected ErrInput, got %d, %v", got, err)
				}
				return
			}
			if err != nil || got != test.cents {
				t.Fatalf("got %d, %v; want %d cents", got, err, test.cents)
			}
		})
	}
}

func TestAgenticCartInputBoundaries(t *testing.T) {
	items := func(count int) []ItemInput {
		result := make([]ItemInput, count)
		for index := range result {
			result[index] = ItemInput{
				VariantID: fmt.Sprintf("00000000-0000-4000-8000-%012d", index+1),
				Quantity:  "1",
			}
		}
		return result
	}
	tests := []struct {
		name    string
		items   []ItemInput
		invalid bool
	}{
		{"INPUT-01_empty_editable_cart", nil, false},
		{"INPUT-02_one_hundred_unique_lines", items(100), false},
		{"INPUT-03_exceeds_line_limit", items(101), true},
		{"INPUT-04_duplicate_variant", append(items(1), items(1)...), true},
		{"INPUT-05_invalid_variant", []ItemInput{{VariantID: "not-a-uuid", Quantity: "1"}}, true},
		{"INPUT-06_fractional_weight", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: "0.001"}}, false},
		{"INPUT-07_zero", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: "0"}}, true},
		{"INPUT-08_negative", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: "-1"}}, true},
		{"INPUT-09_nan", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: "NaN"}}, true},
		{"INPUT-10_exponent", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: "1e2"}}, true},
		{"INPUT-11_excess_precision", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: "0.0001"}}, true},
		{"INPUT-12_whitespace", []ItemInput{{VariantID: items(1)[0].VariantID, Quantity: " 1"}}, true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateItems(test.items)
			if test.invalid && !errors.Is(err, ErrInput) {
				t.Fatalf("expected ErrInput, got %v", err)
			}
			if !test.invalid && err != nil {
				t.Fatal(err)
			}
		})
	}
}

package restaurant

import (
	"errors"
	"testing"
	"time"
)

func TestValidateDiningTableInput(t *testing.T) {
	now := time.Now().UTC()

	t.Run("allows omitted code when creating a new table", func(t *testing.T) {
		input := DiningTableInput{Name: "  Table 3 ", Seats: 4}
		if err := validateDiningTableInput(&input); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if input.Code != "" || input.Name != "Table 3" {
			t.Fatalf("unexpected normalized input: %+v", input)
		}
	})

	t.Run("normalizes explicit code when provided on create", func(t *testing.T) {
		input := DiningTableInput{Code: " vip_1 ", Name: "VIP", Seats: 6}
		if err := validateDiningTableInput(&input); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if input.Code != "VIP_1" {
			t.Fatalf("expected VIP_1, got %q", input.Code)
		}
	})

	t.Run("rejects invalid code", func(t *testing.T) {
		input := DiningTableInput{Code: "bad code!", Name: "Bad", Seats: 2}
		if err := validateDiningTableInput(&input); !errors.Is(err, ErrInput) {
			t.Fatalf("expected ErrInput, got %v", err)
		}
	})

	t.Run("rejects omitted code when editing an existing table", func(t *testing.T) {
		input := DiningTableInput{Name: "Edited", Seats: 2, Revision: &now}
		if err := validateDiningTableInput(&input); !errors.Is(err, ErrInput) {
			t.Fatalf("expected ErrInput, got %v", err)
		}
	})

	t.Run("allows editing when code and revision are present", func(t *testing.T) {
		input := DiningTableInput{Code: "table_1", Name: "Window", Seats: 2, Revision: &now}
		if err := validateDiningTableInput(&input); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if input.Code != "TABLE_1" {
			t.Fatalf("expected TABLE_1, got %q", input.Code)
		}
	})
}

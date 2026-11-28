package storefront

import (
	"testing"

	"smartpos/api/internal/modules/restaurant"
)

func TestSnapshotSeparatesChoicesAndChargesExactExtras(t *testing.T) {
	base := Line{VariantID: "dish", Quantity: "2", UnitPrice: "65.00", LineTotal: "130.00", baseUnitPrice: "65.00"}
	egg := Line{VariantID: "dish", Quantity: "1", UnitPrice: "75.25", LineTotal: "75.25", baseUnitPrice: "65.00", LineKey: "dish:egg",
		SelectedOptions: []restaurant.PricedMenuModifier{{OptionLabel: "Fried egg", ExtraPrice: "10.25"}}}
	rows, err := makeOrderItemSnapshots([]Line{base, egg})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Quantity != "3.000" || rows[0].UnitPrice != "65.00" ||
		rows[0].LineTotal != "205.25" || rows[0].modifierTotal != "10.25" {
		t.Fatalf("unexpected aggregate: %+v", rows)
	}
	if len(rows[0].configurations) != 2 || rows[0].configurations[0].Quantity != "2" ||
		rows[0].configurations[1].SelectedOptions[0].OptionLabel != "Fried egg" {
		t.Fatalf("missing snapshots: %+v", rows)
	}
}

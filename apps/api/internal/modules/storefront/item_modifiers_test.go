package storefront

import (
	"encoding/json"
	"testing"
)

func TestNormalizeItemsAllowsDifferentSelectionsForSameVariant(t *testing.T) {
	const variant = "11111111-1111-4111-8111-111111111111"
	items := []ItemInput{
		{VariantID: variant, Quantity: "2"},
		{VariantID: variant, Quantity: "1"},
	}
	// Use the public request shape here so the test also fails if choices are not decoded.
	if err := decodeTestModifierItem(&items[1]); err != nil {
		t.Fatal(err)
	}
	if err := normalizeItems(items); err != nil {
		t.Fatalf("distinct configurations were rejected: %v", err)
	}
	if err := normalizeItems([]ItemInput{items[1], items[1]}); err == nil {
		t.Fatal("the same configuration twice should be rejected")
	}
}

func decodeTestModifierItem(item *ItemInput) error {
	return json.Unmarshal([]byte(`{"choices":[{"group_id":"22222222-2222-4222-8222-222222222222","option_ids":["33333333-3333-4333-8333-333333333333"]}]}`), item)
}

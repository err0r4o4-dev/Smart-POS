package pos

import (
	"testing"

	"smartpos/api/internal/modules/catalog"
	"smartpos/api/internal/modules/pricing"
)

func TestPrepaidExtrasKeepBasePriceAndIncreaseGross(t *testing.T) {
	cart := Cart{Total: "195.00", Items: []CartItem{{
		SaleVariant: catalog.SaleVariant{VariantID: "dish", UnitPrice: "65.00"},
		GrossTotal:  "195.00", LineTotal: "195.00",
	}}, Pricing: pricing.Quote{Subtotal: "195.00", Discount: "0.00", Total: "195.00", Revision: "current",
		Lines: []pricing.Line{{VariantID: "dish", UnitPrice: "65.00", Gross: "195.00", Net: "195.00"}}}}
	if err := applyPrepaidModifiers(&cart, map[string]int64{"dish": 1025}); err != nil {
		t.Fatal(err)
	}
	if cart.Items[0].UnitPrice != "65.00" || cart.Items[0].ModifierTotal != "10.25" ||
		cart.Items[0].LineTotal != "205.25" || cart.Pricing.Lines[0].Gross != "205.25" ||
		cart.Pricing.Subtotal != "205.25" || cart.Total != "205.25" {
		t.Fatalf("unexpected prepaid adjustment: %+v", cart)
	}
}

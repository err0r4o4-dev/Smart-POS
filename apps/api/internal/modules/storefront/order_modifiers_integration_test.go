package storefront_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/pos"
	"smartpos/api/internal/modules/restaurant"
	"smartpos/api/internal/modules/returns"
	"smartpos/api/internal/modules/storefront"
)

func verifyStorefrontModifiers(t *testing.T, ctx, guestCtx context.Context, organizations *organization.Service, owner, guest, org, foreignOrg string, shop storefront.Settings) {
	t.Helper()
	menu := &restaurant.Service{Organization: organizations}
	_, err := menu.SaveProfile(ctx, owner, org, "60d49852-5a8c-4cba-8a91-9f046d0b4719", restaurant.SetupProfileInput{Name: "Modifier Kitchen", BusinessType: "RESTAURANT"})
	if err != nil {
		t.Fatal(err)
	}
	state, err := menu.SaveMenu(ctx, owner, org, "b2c2d575-ed2a-4202-9b6f-7a239b12c42f", restaurant.SetupMenuInput{
		Categories: []restaurant.SetupCategoryInput{{Name: "Meals"}},
		Items:      []restaurant.SetupMenuItemInput{{Name: "Fried rice", Category: "Meals", Price: "65.00"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	registered := state.Menu.(map[string]any)["items"].([]map[string]any)
	variant := registered[0]["variant_id"].(string)
	service := &storefront.Service{Organization: organizations}
	if _, err := service.Publish(ctx, owner, org, variant, storefront.PublishInput{Published: true, Revision: shop.Revision}); err != nil {
		t.Fatal(err)
	}
	read, err := menu.ReadMenuModifierRevision(ctx, owner, org, variant)
	if err != nil || len(read.Groups) != 0 {
		t.Fatalf("initial modifier settings: %+v %v", read, err)
	}
	groups := []restaurant.MenuModifierGroup{{Label: "Extras", MaxChoices: 1, Options: []restaurant.MenuModifierOption{
		{Label: "Fried egg", ExtraPrice: "10.25", Saleable: true},
		{Label: "Omelet", ExtraPrice: "15.00"},
	}}}
	if _, err := menu.SaveMenuModifierGroups(guestCtx, guest, org, variant, "caf97a6a-e34c-4379-a913-df4164002895", read.Revision, groups); err == nil {
		t.Fatal("nonmember saved modifiers")
	}
	if _, err := menu.ReadMenuModifierRevision(ctx, owner, foreignOrg, variant); err == nil {
		t.Fatal("foreign organization read modifiers")
	}
	saved, err := menu.SaveMenuModifierGroups(ctx, owner, org, variant, "caf97a6a-e34c-4379-a913-df4164002895", read.Revision, groups)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := menu.SaveMenuModifierGroups(ctx, owner, org, variant, "de7db735-4cd3-4756-9ad7-d609cebcacec", read.Revision, groups); !errors.Is(err, restaurant.ErrConflict) {
		t.Fatalf("stale editor write: %v", err)
	}
	options := saved.Groups[0]
	browse, err := service.BrowseProducts(ctx, shop.Slug, storefront.CatalogQuery{Page: 1})
	if err != nil || len(browse.Items) != 1 || len(browse.Items[0].ModifierGroups) != 1 || len(browse.Items[0].ModifierGroups[0].Options) != 1 {
		t.Fatalf("public browse leaked disabled choices or omitted enabled choices: %+v %v", browse, err)
	}
	egg := browse.Items[0].ModifierGroups[0].Options[0]
	items := []storefront.ItemInput{
		{VariantID: variant, Quantity: "2.000"},
		{VariantID: variant, Quantity: "1.000", Choices: []restaurant.MenuModifierChoice{{GroupID: options.ID, OptionIDs: []string{egg.ID}}}},
	}
	quote, err := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
	if err != nil || quote.Total != "205.25" || len(quote.Items) != 2 {
		t.Fatalf("modifier quote: %+v %v", quote, err)
	}
	orderInput := storefront.OrderInput{Items: items, QuoteID: quote.ID, CustomerName: "Synthetic buyer", ContactPhone: "0800000000", AccessToken: strings.Repeat("f", 64)}
	order, err := service.CreateOrder(ctx, shop.Slug, "3715e697-1de7-4368-aaef-693ba4a7aa4d", orderInput)
	if err != nil || len(order.Items) != 2 || len(order.Items[1].SelectedOptions) != 1 || order.Items[1].SelectedOptions[0].OptionLabel != "Fried egg" {
		t.Fatalf("modifier order snapshot: %+v %v", order, err)
	}
	if _, err := service.Transition(ctx, owner, org, order.ID, storefront.TransitionInput{Revision: order.Revision, Status: "PREPARING"}); !errors.Is(err, storefront.ErrConflict) {
		t.Fatalf("unpaid modifier order entered the kitchen: %v", err)
	}
	for i := range options.Options {
		if options.Options[i].ID == egg.ID {
			options.Options[i].ExtraPrice = "12.00"
		}
	}
	if _, err := menu.SaveMenuModifierGroups(ctx, owner, org, variant, "2715e697-1de7-4368-aaef-693ba4a7aa4d", saved.Revision, []restaurant.MenuModifierGroup{options}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.CreateOrder(ctx, shop.Slug, "4615e697-1de7-4368-aaef-693ba4a7aa4d", orderInput); !errors.Is(err, storefront.ErrQuote) {
		t.Fatalf("stale quote after edit: %v", err)
	}
	payReservationFixture(t, ctx, service, shop.Slug, orderInput.AccessToken, order)
	for _, status := range []string{"PREPARING", "READY"} {
		order, err = service.Transition(ctx, owner, org, order.ID, storefront.TransitionInput{Revision: order.Revision, Status: status})
		if err != nil {
			t.Fatal(err)
		}
	}
	point := &pos.Service{Organization: organizations}
	if _, err := point.OpenShift(ctx, owner, org, "fdad30d3-868a-4b49-9fee-f50c37fe1496", pos.ShiftInput{TerminalID: shop.TerminalID, OpeningCash: "0.00"}); err != nil {
		t.Fatal(err)
	}
	settled, err := point.SettlePrepaidOnlineOrder(ctx, owner, org, order.ID, pos.OnlineOrderInput{Revision: order.Revision})
	if err != nil || settled.Status != "COMPLETED" || settled.Total != "205.25" || settled.Items[0].ModifierTotal != "10.25" {
		t.Fatalf("configured prepaid settlement: %+v %v", settled, err)
	}
	tracked, err := service.Track(ctx, shop.Slug, storefront.TrackingInput{OrderID: order.ID, AccessToken: orderInput.AccessToken})
	if err != nil || len(tracked.Items) != 2 || tracked.Items[1].SelectedOptions[0].ExtraPrice != "10.25" {
		t.Fatalf("saved options changed after editing menu: %+v %v", tracked, err)
	}
	refunds := &returns.Service{Organization: organizations}
	if _, err := refunds.Get(ctx, owner, foreignOrg, "sale", settled.SaleID); err == nil {
		t.Fatal("foreign organization accessed configured sale for return")
	}
	raw, err := refunds.Get(ctx, owner, org, "sale", settled.SaleID)
	var returnable struct {
		Items []struct {
			ID        string                          `json:"id"`
			UnitPrice string                          `json:"unit_price"`
			Options   []restaurant.PricedMenuModifier `json:"selected_options"`
		} `json:"items"`
	}
	if err != nil || json.Unmarshal(raw, &returnable) != nil || len(returnable.Items) != 2 {
		t.Fatalf("expected two independently returnable sale lines; got %d (%v)", len(returnable.Items), err)
	}
	for _, line := range returnable.Items {
		want := "65.00"
		if len(line.Options) > 0 {
			want = "75.25"
			if line.Options[0].OptionLabel != "Fried egg" {
				t.Fatalf("missing original option label: %+v", line.Options)
			}
		}
		if line.UnitPrice != want {
			t.Fatalf("sale price %s, want %s", line.UnitPrice, want)
		}
		input := returns.CreateInput{SaleID: settled.SaleID, Reason: "Synthetic single dish return", Items: []returns.LineInput{{SaleItemID: line.ID, Quantity: "1.000", Disposition: "NO_STOCK_RETURN"}}}
		draft, err := refunds.Create(ctx, owner, org, line.ID, input)
		var amount struct {
			ID       string `json:"id"`
			Amount   string `json:"amount"`
			Revision int64  `json:"revision"`
			Status   string `json:"status"`
			RefundID string `json:"refund_id"`
		}
		if err != nil || json.Unmarshal(draft, &amount) != nil || amount.Amount != want {
			t.Fatalf("partial return amount %s, want %s (%v)", amount.Amount, want, err)
		}
		exchange, err := refunds.QuoteAdjustment(ctx, owner, org, "EXCHANGE", returns.AdjustmentInput{CreateInput: input, TerminalID: shop.TerminalID, Replacements: []pos.ItemInput{{VariantID: variant, Quantity: "1.000"}}})
		if err != nil || exchange.ReturnCredit != want {
			t.Fatalf("partial exchange credit %s, want %s (%v)", exchange.ReturnCredit, want, err)
		}
		for _, step := range []struct{ action, status string }{
			{"submit", "PENDING_APPROVAL"}, {"approve", "APPROVED"}, {"complete", "COMPLETED"},
		} {
			data, err := refunds.Transition(ctx, owner, org, amount.ID, step.action, line.ID, returns.ActionInput{Revision: amount.Revision})
			if err != nil || json.Unmarshal(data, &amount) != nil || amount.Status != step.status || amount.Amount != want {
				t.Fatalf("return %s: %+v, want status %s and amount %s (%v)", step.action, amount, step.status, want, err)
			}
		}
		if amount.RefundID == "" {
			t.Fatal("completed return has no refund record")
		}
		input.Items[0].Quantity = "2.000"
		if _, err := refunds.Create(ctx, owner, org, amount.ID, input); !errors.Is(err, returns.ErrConflict) {
			t.Fatalf("return exceeded remaining quantity: %v", err)
		}
	}
}

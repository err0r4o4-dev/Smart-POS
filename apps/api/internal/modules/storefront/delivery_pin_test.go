package storefront

import (
	"errors"
	"strings"
	"testing"
)

func pinnedOrderInput() OrderInput {
	lat, lon := 13.8, 100.6
	return OrderInput{
		Items:           []ItemInput{{VariantID: "11111111-1111-4111-8111-111111111111", Quantity: "1.000"}},
		QuoteID:         strings.Repeat("a", 64),
		AccessToken:     strings.Repeat("b", 64),
		CustomerName:    "Guest",
		ContactPhone:    "0800000000",
		Fulfillment:     "DELIVERY",
		DeliveryAddress: "Synthetic address 123",
		DeliveryLat:     &lat,
		DeliveryLon:     &lon,
	}
}

func TestDeliveryOrderRequiresValidPin(t *testing.T) {
	far, south := 181.0, -91.0
	for name, change := range map[string]func(*OrderInput){
		"missing pin":       func(input *OrderInput) { input.DeliveryLat, input.DeliveryLon = nil, nil },
		"missing latitude":  func(input *OrderInput) { input.DeliveryLat = nil },
		"missing longitude": func(input *OrderInput) { input.DeliveryLon = nil },
		"latitude range":    func(input *OrderInput) { input.DeliveryLat = &south },
		"longitude range":   func(input *OrderInput) { input.DeliveryLon = &far },
		"address too long":  func(input *OrderInput) { input.DeliveryAddress = strings.Repeat("ก", 1901) },
		"pickup with pin":   func(input *OrderInput) { input.Fulfillment, input.DeliveryAddress = "PICKUP", "" },
	} {
		t.Run(name, func(t *testing.T) {
			input := pinnedOrderInput()
			change(&input)
			if err := input.validate(); !errors.Is(err, ErrInput) {
				t.Fatalf("validate() = %v; want ErrInput", err)
			}
		})
	}
}

func TestDeliveryPinIsStoredAsMapLinkWithAddress(t *testing.T) {
	input := pinnedOrderInput()
	input.DeliveryAddress = strings.Repeat("ก", 1900)
	if err := input.validate(); err != nil {
		t.Fatal(err)
	}
	stored := input.storedDeliveryAddress()
	if !strings.HasSuffix(stored, " · https://www.google.com/maps?q=13.800000,100.600000") {
		t.Fatalf("stored address = %q", stored[len(stored)-60:])
	}
	if !text(stored, 2000, true) {
		t.Fatal("stored address must satisfy the 2000-character single-line column rule")
	}
	pickup := OrderInput{Fulfillment: "PICKUP"}
	if pickup.storedDeliveryAddress() != "" {
		t.Fatal("pickup must store an empty delivery address")
	}
}

func TestDeliveryPinParticipatesInReplayFingerprint(t *testing.T) {
	input := pinnedOrderInput()
	original := digest(input)
	moved := 13.9
	input.DeliveryLat = &moved
	if digest(input) == original {
		t.Fatal("pin must participate in order replay fingerprint")
	}
}

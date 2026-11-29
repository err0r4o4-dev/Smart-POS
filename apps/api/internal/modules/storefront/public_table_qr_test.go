package storefront

import (
	"context"
	"errors"
	"strings"
	"testing"

	"smartpos/api/internal/modules/organization"
)

func TestPublicTableQRRejectsUnscopedInputBeforeDatabaseAccess(t *testing.T) {
	const local = "11111111-1111-4111-8111-111111111111"
	service := Service{Organization: &organization.Service{SingleStoreOrganizationID: local}}
	for _, test := range []struct{ org, token string }{
		{"not-a-uuid", strings.Repeat("a", 64)},
		{local, "bad-token"},
		{"22222222-2222-4222-8222-222222222222", strings.Repeat("a", 64)},
	} {
		_, err := service.PublicTableQR(context.Background(), test.org, test.token)
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("want generic not found, got %v", err)
		}
	}
}

func TestTableMenuImagesAreLimitedToBundledAssets(t *testing.T) {
	for _, test := range []struct{ input, want string }{
		{"/images/menu/basil.jpg", "/images/menu/basil.jpg"},
		{"/images/products/fried-rice.svg", "/images/products/fried-rice.svg"},
		{"https://example.test/menu.jpg", ""},
		{"//example.test/menu.jpg", ""},
		{"/images/../api/private.jpg", ""},
		{"/images/menu.jpg?table=test", ""},
		{"/images/menu.jpg\n", ""},
	} {
		if got := tableMenuImage(test.input); got != test.want {
			t.Errorf("image %q = %q, want %q", test.input, got, test.want)
		}
	}
}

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

package storefront_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/storefront"
)

func TestUserDirectoryRequiresAuthentication(t *testing.T) {
	router := chi.NewRouter()
	handler := storefront.Handler{
		Service:        &storefront.Service{Organization: &organization.Service{}},
		Authentication: identity.Handler{},
	}
	handler.PublicRoutes(router)

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/storefronts/mine", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated /storefronts/mine, got %d", response.Code)
	}
}

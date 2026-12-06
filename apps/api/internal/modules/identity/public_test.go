package identity

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestGuestWritesRejectForeignAndMissingOriginBeforeDatabase(t *testing.T) {
	handler := Handler{Origins: []string{"http://localhost:8088"}}
	for _, origin := range []string{"", "null", "https://foreign.invalid"} {
		called := false
		next := http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true })
		request := httptest.NewRequest("POST", "/api/v1/storefronts/test/orders", nil)
		request.Header.Set("Origin", origin)
		writer := httptest.NewRecorder()
		handler.RequirePublicWrite("storefront.order", 20, time.Hour)(next).ServeHTTP(writer, request)
		if writer.Code != 403 || called {
			t.Fatalf("origin rejected too late: %q %d", origin, writer.Code)
		}
	}
}

func TestGuestCheckoutRateLimitReportsRemainingWindow(t *testing.T) {
	pool, queries := googleTestPool(t, "", false, false, false, "21", "37")
	defer pool.Close()
	handler := Handler{Service: &Service{Pool: pool}, Origins: []string{"http://localhost:8088"}}
	next := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("rate-limited request reached Checkout")
	})
	request := httptest.NewRequest(http.MethodPost, "/api/v1/storefronts/test/payment/checkout", nil)
	request.Header.Set("Origin", "http://localhost:8088")
	writer := httptest.NewRecorder()
	handler.RequirePublicWrite("storefront.payment.checkout", 20, time.Hour)(next).ServeHTTP(writer, request)
	if writer.Code != http.StatusTooManyRequests || writer.Header().Get("Retry-After") != "37" {
		t.Fatalf("status=%d Retry-After=%q", writer.Code, writer.Header().Get("Retry-After"))
	}
	if len(queries) != 1 {
		t.Fatalf("got %d limiter queries, want 1", len(queries))
	}
}

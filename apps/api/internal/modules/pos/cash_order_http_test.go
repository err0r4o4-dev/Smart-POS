package pos

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

type cashOrderHTTPFixture struct {
	org, order string
	input      CashOrderInput
	called     bool
}

func (fixture *cashOrderHTTPFixture) SettleCashOnlineOrder(_ context.Context, _, org, order string, input CashOrderInput) (Checkout, error) {
	fixture.org, fixture.order, fixture.input, fixture.called = org, order, input, true
	return Checkout{ID: "checkout", Status: "COMPLETED", Method: "CASH", Change: "20.00"}, nil
}

func TestSettleCashOrderValidatesBeforeService(test *testing.T) {
	fixture := &cashOrderHTTPFixture{}
	router := chi.NewRouter()
	router.Post("/online-orders/{orderId}/settle-cash", settleCashEndpoint(fixture))
	for _, body := range []string{
		`{}`,
		`{"revision":0,"received":"100.00"}`,
		`{"revision":3}`,
		`{"revision":3,"received":"-1.00"}`,
		`{"revision":3,"received":"1.001"}`,
		`{"revision":3,"received":"abc"}`,
		`{"revision":3,"received":"100.00","method":"QR_MANUAL"}`,
	} {
		fixture.called = false
		request := httptest.NewRequest(http.MethodPost, "/online-orders/order/settle-cash", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		writer := httptest.NewRecorder()
		router.ServeHTTP(writer, request)
		if writer.Code != 400 || fixture.called {
			test.Fatalf("body %s: status %d called %v", body, writer.Code, fixture.called)
		}
	}
	request := httptest.NewRequest(http.MethodPost, "/online-orders/order/settle-cash", strings.NewReader(`{"revision":7,"received":"120.00"}`))
	request.Header.Set("Content-Type", "application/json")
	writer := httptest.NewRecorder()
	router.ServeHTTP(writer, request)
	var envelope struct {
		Data Checkout `json:"data"`
	}
	if err := json.Unmarshal(writer.Body.Bytes(), &envelope); err != nil {
		test.Fatal(err)
	}
	if writer.Code != 200 || fixture.order != "order" || fixture.input.Revision != 7 || fixture.input.Received != "120.00" || envelope.Data.Method != "CASH" {
		test.Fatalf("status=%d fixture=%+v response=%+v", writer.Code, fixture, envelope)
	}
}

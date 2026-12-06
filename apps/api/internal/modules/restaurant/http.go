package restaurant

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/go-chi/chi/v5"
	"io"
	"mime"
	"net/http"
	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/inventory"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/platform/httpx"
	"smartpos/api/internal/platform/stripe"
	"time"
)

type Handler struct {
	Service *Service
}

func decode(request *http.Request, input any) error {
	media, _, err := mime.ParseMediaType(request.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		return ErrInput
	}
	request.Body = http.MaxBytesReader(nil, request.Body, 64<<10)
	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(&struct{}{}) != io.EOF {
		return ErrInput
	}
	return nil
}

func endpoint(run func(context.Context, string, string, *http.Request) (any, error)) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		ctx, cancel := context.WithTimeout(request.Context(), 15*time.Second)
		defer cancel()
		ctx = organization.WithRequestID(ctx, httpx.RequestID(ctx))
		writer.Header().Set("Cache-Control", "no-store")
		result, err := run(ctx, identity.SessionFromContext(ctx).User.ID, chi.URLParam(request, "id"), request)
		if err == nil {
			httpx.JSON(writer, 200, map[string]any{"data": result})
			return
		}
		status, code, message := 503, "DEPENDENCY_UNAVAILABLE", "ระบบร้านอาหารยังไม่พร้อม"
		switch {
		case errors.Is(err, identity.ErrInvalidToken):
			status, code, message = 401, "UNAUTHENTICATED", "Authentication required"
		case errors.Is(err, identity.ErrMFARequired):
			status, code, message = 403, "MFA_REQUIRED", "Verify MFA in account security before continuing"
		case errors.Is(err, ErrInput), errors.Is(err, inventory.ErrInput):
			status, code, message = 400, "INVALID_INPUT", "ตรวจสอบข้อมูลร้านอาหารอีกครั้ง"
		case errors.Is(err, ErrNotFound), errors.Is(err, organization.ErrNotFound), errors.Is(err, inventory.ErrNotFound):
			status, code, message = 404, "NOT_FOUND", "ไม่พบข้อมูลร้านอาหาร"
		case errors.Is(err, ErrConflict), errors.Is(err, organization.ErrConflict), errors.Is(err, inventory.ErrConflict):
			status, code, message = 409, "CONFLICT", "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดใหม่"
		case errors.Is(err, organization.ErrDenied):
			status, code, message = 403, "FORBIDDEN", "ไม่มีสิทธิ์จัดการร้านอาหาร"
		case errors.Is(err, ErrPaymentsUnavailable):
			status, code, message = 503, "PAYMENTS_UNAVAILABLE", "ระบบรับชำระเงินออนไลน์ยังไม่เปิดใช้งาน"
		}
		httpx.Error(writer, request, status, code, message)
	}
}

func (handler Handler) TenantRoutes(router chi.Router) {
	service := handler.Service
	router.Get("/restaurant/dining-tables", endpoint(func(ctx context.Context, user, org string, _ *http.Request) (any, error) {
		return service.DiningTables(ctx, user, org)
	}))
	router.Delete("/restaurant/dining-tables", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input DeleteDiningTableInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return nil, service.DeleteDiningTable(ctx, user, org, input)
	}))
	router.Put("/restaurant/dining-tables", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input DiningTableInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveDiningTable(ctx, user, org, input)
	}))
	router.Get("/restaurant/menu/{variantId}/modifiers", endpoint(service.readMenuModifiersHTTP))
	router.Put("/restaurant/menu/{variantId}/modifiers", endpoint(service.saveMenuModifiersHTTP))
	router.Get("/restaurant/availability", endpoint(func(ctx context.Context, user, org string, _ *http.Request) (any, error) {
		return service.AvailabilitySettings(ctx, user, org)
	}))
	router.Put("/restaurant/availability", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		input, err := decodeAvailabilitySettings(request)
		if err != nil {
			return nil, err
		}
		return service.SaveAvailabilitySettings(ctx, user, org, input)
	}))
	router.Get("/restaurant/setup", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		branch := request.URL.Query().Get("branch_id")
		return service.Setup(ctx, user, org, branch)
	}))
	router.Put("/restaurant/setup/profile", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupProfileInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveProfile(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Put("/restaurant/setup/services", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupServicesInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveServices(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Put("/restaurant/setup/tables", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupTablesInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveTables(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Put("/restaurant/setup/menu", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupMenuInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveMenu(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Put("/restaurant/setup/payments", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupPaymentsInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SavePayments(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Post("/restaurant/setup/payments/stripe/onboarding", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		// return_to is an allowlisted page key; absent means the setup wizard.
		target := stripe.ReturnToSetup
		if values, present := request.URL.Query()["return_to"]; present {
			if len(values) != 1 {
				return nil, ErrInput
			}
			target = stripe.OnboardingReturn(values[0])
		}
		if !target.Valid() {
			return nil, ErrInput
		}
		url, err := service.StartPaymentAccountOnboarding(ctx, user, org, target)
		if err != nil {
			return nil, err
		}
		return map[string]string{"url": url}, nil
	}))
	router.Post("/restaurant/setup/payments/stripe/refresh", endpoint(func(ctx context.Context, user, org string, _ *http.Request) (any, error) {
		return service.RefreshPaymentAccount(ctx, user, org)
	}))
	router.Put("/restaurant/setup/orders", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupOrdersInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveOrders(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Post("/restaurant/setup/complete", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SetupCompleteInput
		if request.Header.Get("Content-Type") != "" {
			if err := decode(request, &input); err != nil {
				return nil, err
			}
		} else {
			input.BranchID = request.URL.Query().Get("branch_id")
		}
		if err := input.Validate(); err != nil {
			return nil, err
		}
		return service.CompleteWithDetails(ctx, user, org, request.Header.Get("Idempotency-Key"), input)
	}))
	router.Put("/restaurant/profile", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input RestaurantProfileInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveRestaurantProfile(ctx, user, org, input)
	}))
	router.Put("/restaurant/services", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input RestaurantServicesInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveRestaurantServices(ctx, user, org, input)
	}))
	router.Put("/restaurant/payments", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input RestaurantPaymentsInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveRestaurantPayments(ctx, user, org, input)
	}))
	router.Get("/restaurant/settings", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		return service.Settings(ctx, user, org, request.URL.Query().Get("branch_id"))
	}))
	router.Patch("/restaurant/settings", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input SettingsInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveSettings(ctx, user, org, input)
	}))
	router.Get("/restaurant/tables", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		return service.Tables(ctx, user, org, request.URL.Query().Get("branch_id"))
	}))
	router.Post("/restaurant/tables", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input TableInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveTable(ctx, user, org, "", request.Header.Get("Idempotency-Key"), input)
	}))
	router.Put("/restaurant/tables/{tableId}", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		var input TableInput
		if err := decode(request, &input); err != nil {
			return nil, err
		}
		return service.SaveTable(ctx, user, org, chi.URLParam(request, "tableId"), "", input)
	}))
	router.Get("/restaurant/queue", endpoint(func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		return service.Queue(ctx, user, org, request.URL.Query().Get("branch_id"))
	}))
}

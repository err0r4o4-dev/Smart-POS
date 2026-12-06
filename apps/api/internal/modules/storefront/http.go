package storefront

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/go-chi/chi/v5"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"smartpos/api/internal/modules/identity"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/platform/httpx"
	"smartpos/api/internal/platform/stripe"
	"strconv"
	"time"
)

type Handler struct {
	Service         *Service
	Authentication  identity.Handler
	Sandbox         *stripe.Client
	Assistant       AssistantPlanner
	TrackingUpdates *TrackingUpdates
}
type operation func(context.Context, string, string, *http.Request) (any, error)

func respond(writer http.ResponseWriter, request *http.Request, result any, err error, status int) {
	if err == nil {
		httpx.JSON(writer, status, map[string]any{"data": result})
		return
	}
	code, message, status := "DEPENDENCY_UNAVAILABLE", "ระบบยังไม่พร้อม กรุณาลองใหม่", 503
	switch {
	case errors.Is(err, identity.ErrInvalidToken):
		code, message, status = "UNAUTHENTICATED", "Authentication required", 401
	case errors.Is(err, identity.ErrMFARequired):
		code, message, status = "MFA_REQUIRED", "Verify MFA in account security before continuing", 403
	case errors.Is(err, ErrInput):
		code, message, status = "INVALID_INPUT", "ตรวจสอบข้อมูล จำนวนสินค้า และเบอร์ติดต่อ", 400
	case errors.Is(err, ErrNotFound):
		code, message, status = "NOT_FOUND", "ไม่พบร้านหรือออเดอร์ที่เข้าถึงได้", 404
	case errors.Is(err, organization.ErrDenied):
		code, message, status = "FORBIDDEN", "ไม่มีสิทธิ์ดำเนินการกับร้านหรือสาขานี้", 403
	case errors.Is(err, ErrClosed):
		code, message, status = "STORE_CLOSED", "ร้านปิดอยู่หรือจุดรับสินค้าไม่พร้อม", 409
	case errors.Is(err, ErrQuote):
		code, message, status = "PRICE_CHANGED", "ข้อมูลหรือราคาเปลี่ยน กรุณาตรวจยอดใหม่ก่อนส่งออเดอร์", 409
	case errors.Is(err, ErrStock):
		code, message, status = "INSUFFICIENT_STOCK", "สินค้าบางรายการไม่พร้อมขายหรือสต็อกไม่พอ กรุณาตรวจตะกร้า", 409
	case errors.Is(err, ErrReviewNotReady):
		code, message, status = "REVIEW_NOT_READY", "ให้คะแนนได้หลังออเดอร์เสร็จสมบูรณ์", 409
	case errors.Is(err, ErrPaymentsUnavailable):
		code, message, status = "PAYMENTS_UNAVAILABLE", "ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์", 409
	case errors.Is(err, ErrRetryLater):
		code, message, status = "RETRY_LATER", "ระบบกำลังบันทึกการชำระเงิน กรุณาลองใหม่", 503
	case errors.Is(err, ErrConflict):
		code, message, status = "CONFLICT", "ข้อมูลเปลี่ยนหรือยังมีออเดอร์/ตะกร้าที่ดำเนินการอยู่ กรุณาโหลดใหม่", 409
	}
	httpx.Error(writer, request, status, code, message)
}
func endpoint(status int, run operation) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		ctx, cancel := context.WithTimeout(request.Context(), 15*time.Second)
		defer cancel()
		ctx = organization.WithRequestID(ctx, httpx.RequestID(ctx))
		result, err := run(ctx, identity.SessionFromContext(ctx).User.ID, chi.URLParam(request, "id"), request)
		respond(writer, request, result, err, status)
	}
}
func writeEndpoint[Input any](status int, run func(context.Context, string, string, *http.Request, Input) (any, error)) http.HandlerFunc {
	return endpoint(status, func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		media, _, err := mime.ParseMediaType(request.Header.Get("Content-Type"))
		if err != nil || media != "application/json" {
			return nil, ErrInput
		}
		request.Body = http.MaxBytesReader(nil, request.Body, 64<<10)
		decoder := json.NewDecoder(request.Body)
		decoder.DisallowUnknownFields()
		var input Input
		if decoder.Decode(&input) != nil || decoder.Decode(&struct{}{}) != io.EOF {
			return nil, ErrInput
		}
		return run(ctx, user, org, request, input)
	})
}
func page(request *http.Request) (int, error) {
	if request.URL.Query().Get("page") == "" {
		return 1, nil
	}
	value, err := strconv.Atoi(request.URL.Query().Get("page"))
	if err != nil || value < 1 || value > 10000 {
		return 0, ErrInput
	}
	return value, nil
}
func (handler Handler) PublicRoutes(router chi.Router) {
	service := handler.Service
	handler.customerPaymentRoutes(router)
	type tableQRInput struct {
		OrganizationID string `json:"organization_id"`
		Token          string `json:"table_token"`
	}
	// Share the budget for guest reads that require a private token.
	router.With(noStore, handler.Authentication.RequirePublicWrite("storefront.track", 120, time.Minute)).Post("/storefronts/table-qr/resolve", writeEndpoint(200, func(ctx context.Context, _, _ string, _ *http.Request, input tableQRInput) (any, error) {
		return service.PublicTableQR(ctx, input.OrganizationID, input.Token)
	}))
	router.Get("/storefronts", func(writer http.ResponseWriter, request *http.Request) {
		writer.Header().Set("X-SmartPOS-Store-Mode", service.Organization.StoreMode())
		endpoint(200, func(ctx context.Context, _, _ string, _ *http.Request) (any, error) { return service.Directory(ctx) })(writer, request)
	})
	router.With(noStore, handler.Authentication.RequireAuth).Get("/storefronts/mine", func(writer http.ResponseWriter, request *http.Request) {
		writer.Header().Set("X-SmartPOS-Store-Mode", service.Organization.StoreMode())
		endpoint(200, func(ctx context.Context, user, _ string, _ *http.Request) (any, error) {
			return service.UserDirectory(ctx, user)
		})(writer, request)
	})
	router.Route("/storefronts/{slug}", func(public chi.Router) {
		public.Get("/", endpoint(200, func(ctx context.Context, _, _ string, request *http.Request) (any, error) {
			settings, err := service.PublicSettings(ctx, chi.URLParam(request, "slug"))
			return struct {
				Settings
				AssistantEnabled bool `json:"assistant_enabled,omitempty"`
			}{settings, handler.Assistant != nil}, err
		}))
		if handler.Assistant != nil {
			type assistantInput struct {
				Questions     []string `json:"questions"`
				PreviousPrice string   `json:"previous_price"`
			}
			public.With(handler.requireAssistantPeer, handler.Authentication.RequirePublicWrite("storefront.assistant", 8, time.Minute)).Post("/assistant", writeEndpoint(200, func(ctx context.Context, _, _ string, request *http.Request, input assistantInput) (any, error) {
				slug := chi.URLParam(request, "slug")
				if _, err := service.PublicSettings(ctx, slug); err != nil {
					return nil, err
				}
				return answerAssistant(ctx, handler.Assistant, service.BrowseProducts, slug, input.Questions, input.PreviousPrice)
			}))
		}
		public.Get("/products", endpoint(200, func(ctx context.Context, _, _ string, request *http.Request) (any, error) {
			query, err := catalogQuery(request)
			if err != nil {
				return nil, err
			}
			return service.BrowseProducts(ctx, chi.URLParam(request, "slug"), query)
		}))
		public.Get("/products/{variantId}/image", handler.productImageHTTP)
		public.With(handler.Authentication.RequirePublicWrite("storefront.quote", 120, time.Minute)).Post("/quote", writeEndpoint(200, func(ctx context.Context, _, _ string, request *http.Request, input QuoteInput) (any, error) {
			return service.Quote(ctx, chi.URLParam(request, "slug"), input)
		}))
		public.With(handler.Authentication.RequirePublicWrite("storefront.order", 20, time.Hour)).Post("/orders", writeEndpoint(201, func(ctx context.Context, _, _ string, request *http.Request, input OrderInput) (any, error) {
			return service.CreateOrder(ctx, chi.URLParam(request, "slug"), request.Header.Get("Idempotency-Key"), input)
		}))
		public.With(noStore, handler.Authentication.RequirePublicWrite("storefront.track", 120, time.Minute)).Post("/track", writeEndpoint(200, func(ctx context.Context, _, _ string, request *http.Request, input TrackingInput) (any, error) {
			return service.Track(ctx, chi.URLParam(request, "slug"), input)
		}))
		public.With(noStore, handler.Authentication.RequirePublicWrite("storefront.track", 120, time.Minute)).Post("/track/watch", writeEndpoint(200, handler.watchTracking))
		public.With(noStore, handler.Authentication.RequirePublicWrite("storefront.review", 30, time.Minute)).Post("/review", writeEndpoint(200, func(ctx context.Context, _, _ string, request *http.Request, input ReviewInput) (any, error) {
			return service.ReviewOrder(ctx, chi.URLParam(request, "slug"), input)
		}))
	})
}

func (handler Handler) requireAssistantPeer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		host, _, err := net.SplitHostPort(request.RemoteAddr)
		peer, parseErr := netip.ParseAddr(host)
		peer = peer.Unmap()
		if err != nil || parseErr != nil || (!peer.IsLoopback() && peer != handler.Authentication.TrustedProxyIP) {
			httpx.Error(writer, request, http.StatusForbidden, "FORBIDDEN", "Assistant requires local development access")
			return
		}
		next.ServeHTTP(writer, request)
	})
}
func (handler Handler) TenantRoutes(router chi.Router) {
	SandboxHandler{Organization: handler.Service.Organization, Gateway: handler.Sandbox}.Routes(router)
	service := handler.Service
	router.Get("/storefront", endpoint(200, func(ctx context.Context, user, org string, _ *http.Request) (any, error) {
		return service.Settings(ctx, user, org)
	}))
	router.Put("/storefront", writeEndpoint(200, func(ctx context.Context, user, org string, _ *http.Request, input SettingsInput) (any, error) {
		return service.SaveSettings(ctx, user, org, input)
	}))
	router.Get("/storefront/products", endpoint(200, func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		number, err := page(request)
		if err != nil {
			return nil, err
		}
		return service.Products(ctx, user, org, "", request.URL.Query().Get("search"), number)
	}))
	router.Put("/storefront/products/{variantId}", writeEndpoint(200, func(ctx context.Context, user, org string, request *http.Request, input PublishInput) (any, error) {
		return service.Publish(ctx, user, org, chi.URLParam(request, "variantId"), input)
	}))
	router.Get("/online-orders", endpoint(200, func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		number, err := page(request)
		if err != nil {
			return nil, err
		}
		return service.Orders(ctx, user, org, request.URL.Query().Get("branch_id"), request.URL.Query().Get("status"), number)
	}))
	router.Get("/online-orders/{orderId}", endpoint(200, func(ctx context.Context, user, org string, request *http.Request) (any, error) {
		return service.Order(ctx, user, org, chi.URLParam(request, "orderId"))
	}))
	router.Post("/online-orders/{orderId}/status", writeEndpoint(200, func(ctx context.Context, user, org string, request *http.Request, input TransitionInput) (any, error) {
		return service.Transition(ctx, user, org, chi.URLParam(request, "orderId"), input)
	}))
}

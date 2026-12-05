package storefront

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"
)

func (handler Handler) productImageHTTP(writer http.ResponseWriter, request *http.Request) {
	payload, err := handler.Service.productImage(request.Context(), chi.URLParam(request, "slug"), chi.URLParam(request, "variantId"))
	writer.Header().Set("Cache-Control", "no-store")
	if err != nil {
		respond(writer, request, nil, err, 200)
		return
	}
	writer.Header().Set("Content-Type", "image/jpeg")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = writer.Write(payload)
}

func (service *Service) productImage(ctx context.Context, slug, variant string) ([]byte, error) {
	if !uuidPattern.MatchString(variant) {
		return nil, ErrNotFound
	}
	tx, org, err := service.public(ctx, slug, false)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var payload []byte
	err = tx.QueryRow(ctx, `SELECT p.menu_image_jpeg
		FROM storefronts s
		JOIN storefront_products l ON l.organization_id=s.organization_id AND l.published
		JOIN product_variants v ON v.organization_id=l.organization_id AND v.id=l.variant_id
		JOIN products p ON p.organization_id=v.organization_id AND p.id=v.product_id
		WHERE s.organization_id=$1 AND s.published AND v.id=$2
		AND v.status='ACTIVE' AND p.status='ACTIVE' AND p.menu_image_jpeg IS NOT NULL`, org, variant).Scan(&payload)
	return payload, dbError(err)
}

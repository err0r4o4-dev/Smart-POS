package catalog

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	_ "image/png"
	"net/http"

	"github.com/go-chi/chi/v5"
	"smartpos/api/internal/modules/identity"
)

const maxMenuImageBytes = 1 << 20
const maxMenuImageDimension = 2048
const maxMenuImageRequestBytes = (256 << 10) + ((maxMenuImageBytes+2)/3)*4

func normalizeMenuImage(input []byte) ([]byte, error) {
	if len(input) == 0 || len(input) > maxMenuImageBytes {
		return nil, ErrInput
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(input))
	if err != nil || (format != "jpeg" && format != "png") ||
		config.Width < 1 || config.Height < 1 ||
		config.Width > maxMenuImageDimension || config.Height > maxMenuImageDimension {
		return nil, ErrInput
	}
	source, _, err := image.Decode(bytes.NewReader(input))
	if err != nil || source.Bounds().Dx() != config.Width || source.Bounds().Dy() != config.Height {
		return nil, ErrInput
	}
	canvas := image.NewRGBA(image.Rect(0, 0, config.Width, config.Height))
	draw.Draw(canvas, canvas.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(canvas, canvas.Bounds(), source, source.Bounds().Min, draw.Over)
	var output bytes.Buffer
	if err := jpeg.Encode(&output, canvas, &jpeg.Options{Quality: 82}); err != nil || output.Len() > maxMenuImageBytes {
		return nil, ErrInput
	}
	return output.Bytes(), nil
}

func (handler Handler) menuImageHTTP(writer http.ResponseWriter, request *http.Request) {
	identity := identity.SessionFromContext(request.Context()).User.ID
	payload, err := handler.Service.menuImage(request.Context(), identity, chi.URLParam(request, "id"), chi.URLParam(request, "productId"))
	writer.Header().Set("Cache-Control", "no-store")
	if err != nil {
		respond(writer, request, nil, err, 200)
		return
	}
	writer.Header().Set("Content-Type", "image/jpeg")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = writer.Write(payload)
}

func (service *Service) menuImage(ctx context.Context, user, org, product string) ([]byte, error) {
	if !uuidPattern.MatchString(product) {
		return nil, ErrNotFound
	}
	auth, err := service.Organization.AuthorizeMFA(ctx, user, org, "catalog.read")
	if err != nil {
		return nil, err
	}
	defer auth.Tx.Rollback(ctx)
	var payload []byte
	err = auth.Tx.QueryRow(ctx, "SELECT menu_image_jpeg FROM products WHERE organization_id=$1 AND id=$2 AND menu_image_jpeg IS NOT NULL", org, product).Scan(&payload)
	return privateReadResult(ctx, auth, payload, databaseError(err))
}

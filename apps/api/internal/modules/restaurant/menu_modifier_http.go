package restaurant

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"
)

type modifierOptionHTTP struct {
	ID         string `json:"id,omitempty"`
	Label      string `json:"label"`
	ExtraPrice string `json:"extra_price"`
	Saleable   bool   `json:"saleable"`
}

type modifierGroupHTTP struct {
	ID         string               `json:"id,omitempty"`
	Label      string               `json:"label"`
	MinChoices int                  `json:"min_choices"`
	MaxChoices int                  `json:"max_choices"`
	Options    []modifierOptionHTTP `json:"options"`
}

type modifierRevisionHTTP struct {
	Revision  int64               `json:"revision"`
	VariantID string              `json:"variant_id"`
	Groups    []modifierGroupHTTP `json:"groups"`
}

func projectModifierRevisionHTTP(result MenuModifierRevision) modifierRevisionHTTP {
	groups := make([]modifierGroupHTTP, 0, len(result.Groups))
	for _, group := range result.Groups {
		options := make([]modifierOptionHTTP, 0, len(group.Options))
		for _, option := range group.Options {
			options = append(options, modifierOptionHTTP(option))
		}
		groups = append(groups, modifierGroupHTTP{group.ID, group.Label, group.MinChoices, group.MaxChoices, options})
	}
	return modifierRevisionHTTP{result.Revision, result.VariantID, groups}
}

func (service *Service) readMenuModifiersHTTP(ctx context.Context, user, org string, request *http.Request) (any, error) {
	result, err := service.ReadMenuModifierRevision(ctx, user, org, chi.URLParam(request, "variantId"))
	return projectModifierRevisionHTTP(result), err
}

func (service *Service) saveMenuModifiersHTTP(ctx context.Context, user, org string, request *http.Request) (any, error) {
	var input struct {
		Revision *int64              `json:"revision"`
		Groups   []modifierGroupHTTP `json:"groups"`
	}
	if err := decode(request, &input); err != nil || input.Revision == nil || len(input.Groups) == 0 || len(input.Groups) > 20 {
		return nil, ErrInput
	}
	groups := make([]MenuModifierGroup, 0, len(input.Groups))
	for _, group := range input.Groups {
		if len(group.Options) > 30 || group.MaxChoices > 30 {
			return nil, ErrInput
		}
		options := make([]MenuModifierOption, 0, len(group.Options))
		for _, option := range group.Options {
			options = append(options, MenuModifierOption(option))
		}
		groups = append(groups, MenuModifierGroup{group.ID, group.Label, group.MinChoices, group.MaxChoices, options})
	}
	result, err := service.SaveMenuModifierGroups(ctx, user, org, chi.URLParam(request, "variantId"), request.Header.Get("Idempotency-Key"), *input.Revision, groups)
	return projectModifierRevisionHTTP(result), err
}

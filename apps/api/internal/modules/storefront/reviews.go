package storefront

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var ErrReviewNotReady = errors.New("storefront order is not completed")

type ReviewInput struct {
	TrackingInput
	Rating  int    `json:"rating"`
	Comment string `json:"comment,omitempty"`
}

type CustomerReview struct {
	Rating    int        `json:"rating"`
	Comment   string     `json:"comment,omitempty"`
	CreatedAt *time.Time `json:"created_at,omitempty"`
}

type PublicStoreReview struct {
	Rating    int       `json:"rating"`
	Comment   string    `json:"comment"`
	CreatedAt time.Time `json:"created_at"`
}

func normalizeReviewComment(raw string) (string, error) {
	if utf8.RuneCountInString(raw) > 1000 {
		return "", ErrInput
	}
	comment := strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", "\n"), "\r", "\n")
	for _, character := range comment {
		if unicode.IsControl(character) && character != '\n' && character != '\t' {
			return "", ErrInput
		}
	}
	return strings.TrimSpace(comment), nil
}

func (service *Service) ReviewOrder(ctx context.Context, slug string, input ReviewInput) (CustomerReview, error) {
	if input.Rating < 1 || input.Rating > 5 {
		return CustomerReview{}, ErrInput
	}
	comment, err := normalizeReviewComment(input.Comment)
	if err != nil {
		return CustomerReview{}, err
	}
	tx, org, err := service.openTrackingTx(ctx, slug, input.TrackingInput)
	if err != nil {
		return CustomerReview{}, err
	}
	defer tx.Rollback(ctx)

	// Recheck the proof in the write statement; the first successfully stored review wins.
	const orderScope = `
		FROM public.online_orders doc
		WHERE doc.organization_id=$1 AND doc.id=$2
		  AND storefront_tracking_resolve($3,$2,$4)=doc.organization_id`
	hash := accessHash(input.AccessToken)
	var review CustomerReview
	err = tx.QueryRow(ctx, `INSERT INTO storefront_ratings (organization_id,order_id,rating,comment)
		SELECT doc.organization_id,doc.id,$5,$6`+orderScope+` AND doc.status='COMPLETED'
		ON CONFLICT (organization_id,order_id) DO NOTHING RETURNING rating,comment,created_at`, org, input.OrderID, slug, hash, input.Rating, comment).Scan(&review.Rating, &review.Comment, &review.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		// A new statement sees a review committed by a concurrent request that won the insert.
		var status string
		var existing *int
		err = tx.QueryRow(ctx, `SELECT doc.status,saved.rating,COALESCE(saved.comment,''),saved.created_at
   FROM public.online_orders doc
   LEFT JOIN storefront_ratings saved ON saved.organization_id=doc.organization_id AND saved.order_id=doc.id
   WHERE doc.organization_id=$1 AND doc.id=$2
     AND storefront_tracking_resolve($3,$2,$4)=doc.organization_id`,
			org, input.OrderID, slug, hash).Scan(&status, &existing, &review.Comment, &review.CreatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return CustomerReview{}, ErrNotFound
		}
		if err == nil {
			if status != "COMPLETED" || existing == nil {
				return CustomerReview{}, ErrReviewNotReady
			}
			review.Rating = *existing
		}
	}
	if err != nil {
		return CustomerReview{}, dbError(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return CustomerReview{}, dbError(err)
	}
	return review, nil
}

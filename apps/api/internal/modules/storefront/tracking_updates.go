package storefront

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TrackingUpdates fans out commit signals without retaining order data or proof.
type TrackingUpdates struct {
	mu       sync.Mutex
	ready    bool
	active   int
	watchers map[string]map[chan struct{}]struct{}
}

func NewTrackingUpdates() *TrackingUpdates {
	return &TrackingUpdates{watchers: make(map[string]map[chan struct{}]struct{})}
}

func (updates *TrackingUpdates) setReady(ready bool) {
	updates.mu.Lock()
	defer updates.mu.Unlock()
	updates.ready = ready
	if !ready {
		for _, group := range updates.watchers {
			for signal := range group {
				close(signal)
			}
		}
		clear(updates.watchers)
		updates.active = 0
	}
}

func (updates *TrackingUpdates) subscribe(key string) (<-chan struct{}, func(), bool) {
	updates.mu.Lock()
	defer updates.mu.Unlock()
	if !updates.ready || updates.active >= 256 {
		return nil, nil, false
	}
	signal := make(chan struct{}, 1)
	if updates.watchers[key] == nil {
		updates.watchers[key] = make(map[chan struct{}]struct{})
	}
	updates.watchers[key][signal] = struct{}{}
	updates.active++
	return signal, func() {
		updates.mu.Lock()
		defer updates.mu.Unlock()
		group := updates.watchers[key]
		if _, ok := group[signal]; ok {
			delete(group, signal)
			updates.active--
			if len(group) == 0 {
				delete(updates.watchers, key)
			}
		}
	}, true
}

func (updates *TrackingUpdates) publish(key string) {
	updates.mu.Lock()
	defer updates.mu.Unlock()
	for signal := range updates.watchers[key] {
		select {
		case signal <- struct{}{}:
		default:
		}
	}
}

func (updates *TrackingUpdates) Run(ctx context.Context, pool *pgxpool.Pool) {
	for ctx.Err() == nil {
		updates.listen(ctx, pool)
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func (updates *TrackingUpdates) listen(ctx context.Context, pool *pgxpool.Pool) {
	setup, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	acquired, err := pool.Acquire(setup)
	if err != nil {
		return
	}
	// LISTEN is session-scoped; never return a listening session to the pool.
	conn := acquired.Hijack()
	defer func() {
		closeCtx, stop := context.WithTimeout(context.Background(), time.Second)
		defer stop()
		_ = conn.Close(closeCtx)
	}()
	if _, err := conn.Exec(setup, "LISTEN storefront_tracking_updates"); err != nil {
		return
	}
	updates.setReady(true)
	defer updates.setReady(false)
	for {
		notification, err := conn.WaitForNotification(ctx)
		if err != nil {
			return
		}
		updates.publish(notification.Payload)
	}
}

type trackingWatchInput struct {
	TrackingInput
	Revision      int64  `json:"revision"`
	Status        string `json:"status"`
	PaymentStatus string `json:"payment_status"`
}

type trackingWatchResult struct {
	Changed bool `json:"changed"`
}

func (handler Handler) watchTracking(ctx context.Context, _, _ string, request *http.Request, input trackingWatchInput) (any, error) {
	slug := chi.URLParam(request, "slug")
	service := handler.Service
	tx, org, err := service.openTrackingTx(ctx, slug, input.TrackingInput)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if handler.TrackingUpdates == nil {
		return nil, ErrRetryLater
	}
	signal, release, ok := handler.TrackingUpdates.subscribe(org + "/" + strings.ToLower(input.OrderID))
	if !ok {
		return nil, ErrRetryLater
	}
	defer release()
	// Read after subscribing so a commit between the last snapshot and this
	// request is picked up even when its notification was already delivered.
	order, err := readOrder(ctx, tx, org, input.OrderID, true)
	rollbackErr := tx.Rollback(ctx)
	if err != nil {
		return nil, err
	}
	if rollbackErr != nil {
		return nil, rollbackErr
	}
	if order.Revision != input.Revision || order.Status != input.Status || order.PaymentStatus != input.PaymentStatus {
		return trackingWatchResult{Changed: true}, nil
	}
	timer := time.NewTimer(12 * time.Second)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-timer.C:
		return trackingWatchResult{}, nil
	case _, open := <-signal:
		if !open {
			return nil, ErrRetryLater
		}
		return trackingWatchResult{Changed: true}, nil
	}
}

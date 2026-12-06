package storefront

import (
	"context"
	"testing"
	"time"
)

func TestTrackingUpdatesOnlyWakesMatchingOrder(t *testing.T) {
	updates := NewTrackingUpdates()
	updates.setReady(true)
	wanted, release, ok := updates.subscribe("org-a/order-a")
	if !ok {
		t.Fatal("subscription unavailable")
	}
	defer release()
	other, releaseOther, ok := updates.subscribe("org-b/order-a")
	if !ok {
		t.Fatal("subscription unavailable")
	}
	defer releaseOther()
	updates.publish("org-a/order-a")
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	select {
	case <-wanted:
	case <-ctx.Done():
		t.Fatal("order update was not delivered")
	}
	select {
	case <-other:
		t.Fatal("update reached an unrelated organization")
	default:
	}
}

func TestTrackingUpdatesDisconnectWakesWaiters(t *testing.T) {
	updates := NewTrackingUpdates()
	updates.setReady(true)
	signal, release, ok := updates.subscribe("org/order")
	if !ok {
		t.Fatal("subscription unavailable")
	}
	defer release()
	updates.setReady(false)
	if _, open := <-signal; open {
		t.Fatal("disconnect should close the subscription")
	}
	if _, _, ok := updates.subscribe("org/order"); ok {
		t.Fatal("subscription succeeded while the database listener was offline")
	}
}

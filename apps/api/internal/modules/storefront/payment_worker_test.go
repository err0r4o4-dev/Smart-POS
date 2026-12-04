package storefront

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestNextPaymentStateWithChecking(test *testing.T) {
	for _, item := range []struct{ current, observed, expected string }{
		{"OPEN", "CHECKING", "CHECKING"},
		{"PROCESSING", "CHECKING", "CHECKING"},
		{"CHECKING", "PAID", "PAID"},
		{"CHECKING", "EXPIRED", "EXPIRED"},
		{"CHECKING", "OPEN", "CHECKING"},
		{"CHECKING", "PROCESSING", "CHECKING"},
		{"PAID", "CHECKING", "PAID"},
		{"EXPIRED", "CHECKING", "EXPIRED"},
	} {
		test.Run(item.current+"/"+item.observed, func(test *testing.T) {
			state, err := nextPaymentState(item.current, item.observed)
			if err != nil || state != item.expected {
				test.Fatalf("expected %s, got %s: %v", item.expected, state, err)
			}
		})
	}
}

// reconcileOutcome decides the next attempt state from one provider read.
func TestReconcileOutcomeFollowsB03(test *testing.T) {
	created := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	payBy := created.Add(15 * time.Minute)
	expires := created.Add(31 * time.Minute)
	for _, item := range []struct {
		name             string
		now              time.Time
		status, paid     string
		providerErr      error
		state            string
		expire, terminal bool
	}{
		{"open before pay_by stays open", created.Add(5 * time.Minute), "open", "unpaid", nil, "OPEN", false, false},
		{"open after pay_by asks Stripe to expire", payBy, "open", "unpaid", nil, "CHECKING", true, false},
		{"paid is terminal", payBy, "complete", "paid", nil, "PAID", false, true},
		{"expired unpaid before provider expiry still checks", payBy.Add(time.Minute), "expired", "unpaid", nil, "CHECKING", false, false},
		{"expired unpaid at provider expiry is terminal", expires, "expired", "unpaid", nil, "EXPIRED", false, true},
		{"complete unpaid is not terminal", payBy, "complete", "unpaid", nil, "CHECKING", false, false},
		{"provider unknown keeps checking", payBy, "", "", errors.New("timeout"), "CHECKING", false, false},
		{"provider unknown before pay_by keeps state", created.Add(2 * time.Minute), "", "", errors.New("timeout"), "OPEN", false, false},
	} {
		test.Run(item.name, func(test *testing.T) {
			decision := reconcileOutcome(reconcileInput{State: "OPEN", Now: item.now, PayBy: payBy, ProviderExpires: expires,
				Status: item.status, PaymentStatus: item.paid, ProviderErr: item.providerErr})
			if decision.State != item.state || decision.RequestExpire != item.expire || decision.Terminal != item.terminal {
				test.Fatalf("decision %+v", decision)
			}
		})
	}
}

func TestPaymentWorkerStopsOnCancel(test *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	worker := &PaymentWorker{Service: &Service{}, Interval: time.Hour}
	done := make(chan struct{})
	go func() {
		worker.Run(ctx)
		close(done)
	}()
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		test.Fatal("worker did not stop after cancellation")
	}
}

func TestPaymentWorkerDefaults(test *testing.T) {
	worker := (&PaymentWorker{}).withDefaults()
	if worker.Interval != 15*time.Second || worker.Batch != 20 || worker.CallTimeout != 10*time.Second || worker.Now == nil {
		test.Fatalf("defaults %+v", worker)
	}
}

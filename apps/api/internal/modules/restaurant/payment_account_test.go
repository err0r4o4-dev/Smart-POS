package restaurant

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"smartpos/api/internal/platform/stripe"
)

func TestPaymentAccountReadyRequiresEveryProviderSignal(test *testing.T) {
	ready := paymentAccountRow{AccountID: "acct_shop", ChargesEnabled: true, PayoutsEnabled: true, DetailsSubmitted: true, PromptPay: "active"}
	if err := ready.requirePromptPayReady(); err != nil {
		test.Fatalf("ready account rejected: %v", err)
	}
	for name, change := range map[string]func(*paymentAccountRow){
		"missing account":      func(row *paymentAccountRow) { *row = paymentAccountRow{} },
		"charges disabled":     func(row *paymentAccountRow) { row.ChargesEnabled = false },
		"payouts disabled":     func(row *paymentAccountRow) { row.PayoutsEnabled = false },
		"details missing":      func(row *paymentAccountRow) { row.DetailsSubmitted = false },
		"promptpay pending":    func(row *paymentAccountRow) { row.PromptPay = "pending" },
		"promptpay inactive":   func(row *paymentAccountRow) { row.PromptPay = "inactive" },
		"account disconnected": func(row *paymentAccountRow) { row.Disconnected = true },
	} {
		test.Run(name, func(test *testing.T) {
			row := ready
			change(&row)
			if err := row.requirePromptPayReady(); !errors.Is(err, ErrConflict) {
				test.Fatalf("expected conflict, got %v", err)
			}
		})
	}
}

func TestPaymentAccountStatusOmitsAccountID(test *testing.T) {
	status := paymentAccountRow{AccountID: "acct_secretshop", ChargesEnabled: true, PayoutsEnabled: true, DetailsSubmitted: true,
		PromptPay: "active", BankLast4: "1234", BankName: "KASIKORNBANK"}.status()
	encoded, err := json.Marshal(status)
	if err != nil {
		test.Fatal(err)
	}
	if strings.Contains(string(encoded), "acct_") {
		test.Fatalf("status exposed the connected account id: %s", encoded)
	}
	var decoded map[string]any
	if err = json.Unmarshal(encoded, &decoded); err != nil {
		test.Fatal(err)
	}
	for _, field := range []string{"connected", "ready", "details_submitted", "disconnected", "bank_last4", "bank_name"} {
		if _, present := decoded[field]; !present {
			test.Fatalf("status missing %s: %s", field, encoded)
		}
	}
	if decoded["connected"] != true || decoded["ready"] != true || decoded["bank_last4"] != "1234" {
		test.Fatalf("unexpected status %s", encoded)
	}
	empty, _ := json.Marshal(paymentAccountRow{}.status())
	if string(empty) != `{"connected":false,"ready":false,"details_submitted":false,"disconnected":false}` {
		test.Fatalf("empty status = %s", empty)
	}
}

func TestPaymentAccountRowFromProviderKeepsOnlyMaskedFields(test *testing.T) {
	row := paymentAccountRowFrom(stripe.ConnectedAccount{ID: "acct_shop", ChargesEnabled: true, PayoutsEnabled: true, DetailsSubmitted: true,
		PromptPay: "active", PayoutBankLast4: "1234", PayoutBankName: "KASIKORNBANK"})
	if row.AccountID != "acct_shop" || row.BankLast4 != "1234" || row.BankName != "KASIKORNBANK" || row.requirePromptPayReady() != nil {
		test.Fatalf("unexpected row %+v", row)
	}
}

func TestSetupPaymentsValidateStaysPure(test *testing.T) {
	// PromptPay readiness is checked against the stored account in the save
	// transaction, not by the input validator.
	if err := (SetupPaymentsInput{Cash: true, PromptPay: true}).Validate(); err != nil {
		test.Fatalf("organization PromptPay with cash must pass input validation: %v", err)
	}
	if err := (SetupPaymentsInput{PromptPay: true}).Validate(); !errors.Is(err, ErrInput) {
		test.Fatalf("PromptPay alone cannot satisfy the completion constraint: %v", err)
	}
	branch := "11111111-1111-4111-8111-111111111111"
	if err := (SetupPaymentsInput{BranchID: branch, PromptPay: true}).Validate(); !errors.Is(err, ErrInput) {
		test.Fatalf("retained branch setup must still reject automatic PromptPay: %v", err)
	}
	if err := (SetupPaymentsInput{}).Validate(); !errors.Is(err, ErrInput) {
		test.Fatalf("no payment method accepted: %v", err)
	}
	if err := (SetupPaymentsInput{Cash: true, Card: true}).Validate(); !errors.Is(err, ErrInput) {
		test.Fatalf("card accepted: %v", err)
	}
}

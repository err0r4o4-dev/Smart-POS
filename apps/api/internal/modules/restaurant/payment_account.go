package restaurant

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/platform/stripe"
)

// ErrPaymentsUnavailable means the deployment has no Stripe platform configured.
var ErrPaymentsUnavailable = errors.New("restaurant online payments are not configured")

// PaymentAccountGateway is the Stripe Connect platform as seen by setup.
type PaymentAccountGateway interface {
	Enabled() bool
	Live() bool
	CreateConnectedAccount(ctx context.Context, org string) (stripe.ConnectedAccount, error)
	AccountOnboardingLink(ctx context.Context, account, org string, target stripe.OnboardingReturn) (string, error)
	RetrieveConnectedAccount(ctx context.Context, account string) (stripe.ConnectedAccount, error)
}

// PaymentAccountStatus is what the owner sees. It never contains the acct_ ID.
type PaymentAccountStatus struct {
	Connected        bool   `json:"connected"`
	Ready            bool   `json:"ready"`
	DetailsSubmitted bool   `json:"details_submitted"`
	Disconnected     bool   `json:"disconnected"`
	BankLast4        string `json:"bank_last4,omitempty"`
	BankName         string `json:"bank_name,omitempty"`
}

type paymentAccountRow struct {
	AccountID        string
	ChargesEnabled   bool
	PayoutsEnabled   bool
	DetailsSubmitted bool
	PromptPay        string
	BankLast4        string
	BankName         string
	Disconnected     bool
}

func paymentAccountRowFrom(account stripe.ConnectedAccount) paymentAccountRow {
	return paymentAccountRow{AccountID: account.ID, ChargesEnabled: account.ChargesEnabled, PayoutsEnabled: account.PayoutsEnabled,
		DetailsSubmitted: account.DetailsSubmitted, PromptPay: account.PromptPay, BankLast4: account.PayoutBankLast4, BankName: account.PayoutBankName}
}

func (row paymentAccountRow) ready() bool {
	return row.AccountID != "" && !row.Disconnected && row.ChargesEnabled && row.PayoutsEnabled && row.DetailsSubmitted && row.PromptPay == "active"
}

func (row paymentAccountRow) requirePromptPayReady() error {
	if !row.ready() {
		return ErrConflict
	}
	return nil
}

func (row paymentAccountRow) status() PaymentAccountStatus {
	return PaymentAccountStatus{Connected: row.AccountID != "" && !row.Disconnected, Ready: row.ready(), DetailsSubmitted: row.DetailsSubmitted,
		Disconnected: row.Disconnected, BankLast4: row.BankLast4, BankName: row.BankName}
}

// readPaymentAccount loads the account for the current mode inside an
// organization-scoped transaction; a missing row is an empty account.
func readPaymentAccount(ctx context.Context, tx pgx.Tx, org string, live bool) (paymentAccountRow, error) {
	var row paymentAccountRow
	var promptPay, last4, bank *string
	var disconnected *time.Time
	err := tx.QueryRow(ctx, `SELECT account_id,charges_enabled,payouts_enabled,details_submitted,promptpay_status,payout_bank_last4,payout_bank_name,disconnected_at
	 FROM restaurant_payment_accounts WHERE organization_id=$1 AND livemode=$2`, org, live).Scan(&row.AccountID, &row.ChargesEnabled, &row.PayoutsEnabled,
		&row.DetailsSubmitted, &promptPay, &last4, &bank, &disconnected)
	if errors.Is(err, pgx.ErrNoRows) {
		return paymentAccountRow{}, nil
	}
	if err != nil {
		return paymentAccountRow{}, dbError(err)
	}
	row.PromptPay, row.BankLast4, row.BankName, row.Disconnected = deref(promptPay), deref(last4), deref(bank), disconnected != nil
	return row, nil
}

func deref(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func nullable(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func storePaymentAccountObservation(ctx context.Context, tx pgx.Tx, org string, live bool, row paymentAccountRow) error {
	tag, err := tx.Exec(ctx, `UPDATE restaurant_payment_accounts SET charges_enabled=$4,payouts_enabled=$5,details_submitted=$6,promptpay_status=$7,
	 payout_bank_last4=$8,payout_bank_name=$9,status_observed_at=now()
	 WHERE organization_id=$1 AND livemode=$2 AND account_id=$3 AND disconnected_at IS NULL`,
		org, live, row.AccountID, row.ChargesEnabled, row.PayoutsEnabled, row.DetailsSubmitted, nullable(row.PromptPay), nullable(row.BankLast4), nullable(row.BankName))
	if err != nil {
		return dbError(err)
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}

func (service *Service) paymentsGateway() (PaymentAccountGateway, error) {
	if service.Payments == nil || !service.Payments.Enabled() {
		return nil, ErrPaymentsUnavailable
	}
	return service.Payments, nil
}

// currentPaymentAccount authorizes the owner (MFA, organization.update), reads
// the bound account and closes the transaction before any provider call.
func (service *Service) currentPaymentAccount(ctx context.Context, user, org string, live bool) (paymentAccountRow, error) {
	authorization, err := service.beginOrganizationSetup(ctx, user, org)
	if err != nil {
		return paymentAccountRow{}, err
	}
	defer authorization.Tx.Rollback(ctx)
	row, err := readPaymentAccount(ctx, authorization.Tx, org, live)
	if err != nil {
		return paymentAccountRow{}, err
	}
	return row, authorization.Recheck(ctx)
}

// StartPaymentAccountOnboarding returns a single-use Stripe-hosted onboarding
// link. A new account is created only when none is bound; Stripe's
// organization-scoped idempotency key makes a retried create return the same
// account, and the binding is persisted only after the owner is rechecked.
// target picks the allowlisted page Stripe returns to (setup or settings).
func (service *Service) StartPaymentAccountOnboarding(ctx context.Context, user, org string, target stripe.OnboardingReturn) (string, error) {
	if !target.Valid() {
		return "", ErrInput
	}
	gateway, err := service.paymentsGateway()
	if err != nil {
		return "", err
	}
	live := gateway.Live()
	row, err := service.currentPaymentAccount(ctx, user, org, live)
	if err != nil {
		return "", err
	}
	if row.Disconnected {
		return "", ErrConflict
	}
	if row.AccountID == "" {
		created, problem := gateway.CreateConnectedAccount(ctx, org)
		if problem != nil {
			return "", problem
		}
		if row, problem = service.bindPaymentAccount(ctx, user, org, live, created); problem != nil {
			return "", problem
		}
	}
	return gateway.AccountOnboardingLink(ctx, row.AccountID, org, target)
}

func (service *Service) bindPaymentAccount(ctx context.Context, user, org string, live bool, created stripe.ConnectedAccount) (paymentAccountRow, error) {
	authorization, err := service.beginOrganizationSetup(ctx, user, org)
	if err != nil {
		return paymentAccountRow{}, err
	}
	tx := authorization.Tx
	defer tx.Rollback(ctx)
	existing, err := readPaymentAccount(ctx, tx, org, live)
	if err != nil {
		return paymentAccountRow{}, err
	}
	if existing.AccountID != "" {
		// A concurrent request bound first; Stripe idempotency returned the same account.
		if existing.AccountID != created.ID || existing.Disconnected {
			return paymentAccountRow{}, ErrConflict
		}
		return existing, authorization.Recheck(ctx)
	}
	row := paymentAccountRowFrom(created)
	if _, err = tx.Exec(ctx, `INSERT INTO restaurant_payment_accounts(organization_id,livemode,account_id,charges_enabled,payouts_enabled,details_submitted,promptpay_status,payout_bank_last4,payout_bank_name,status_observed_at)
	 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now())`, org, live, row.AccountID, row.ChargesEnabled, row.PayoutsEnabled, row.DetailsSubmitted,
		nullable(row.PromptPay), nullable(row.BankLast4), nullable(row.BankName)); err != nil {
		return paymentAccountRow{}, dbError(err)
	}
	if err = authorization.Recheck(ctx); err != nil {
		return paymentAccountRow{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return paymentAccountRow{}, dbError(err)
	}
	return row, nil
}

// RefreshPaymentAccount retrieves readiness from Stripe for the owner's own
// bound account. Returning from onboarding never enables payment by itself.
func (service *Service) RefreshPaymentAccount(ctx context.Context, user, org string) (PaymentAccountStatus, error) {
	gateway, err := service.paymentsGateway()
	if err != nil {
		return PaymentAccountStatus{}, err
	}
	live := gateway.Live()
	row, err := service.currentPaymentAccount(ctx, user, org, live)
	if err != nil || row.AccountID == "" || row.Disconnected {
		return row.status(), err
	}
	retrieved, err := gateway.RetrieveConnectedAccount(ctx, row.AccountID)
	if err != nil {
		return PaymentAccountStatus{}, err
	}
	if retrieved.ID != row.AccountID {
		return PaymentAccountStatus{}, ErrConflict
	}
	authorization, err := service.beginOrganizationSetup(ctx, user, org)
	if err != nil {
		return PaymentAccountStatus{}, err
	}
	tx := authorization.Tx
	defer tx.Rollback(ctx)
	current, err := readPaymentAccount(ctx, tx, org, live)
	if err != nil {
		return PaymentAccountStatus{}, err
	}
	if current.AccountID != row.AccountID || current.Disconnected {
		// The binding changed while Stripe was being read; report the stored state.
		return current.status(), authorization.Recheck(ctx)
	}
	observed := paymentAccountRowFrom(retrieved)
	if err = storePaymentAccountObservation(ctx, tx, org, live, observed); err != nil {
		return PaymentAccountStatus{}, err
	}
	if err = authorization.Recheck(ctx); err != nil {
		return PaymentAccountStatus{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return PaymentAccountStatus{}, dbError(err)
	}
	return observed.status(), nil
}

// systemAccountTx opens a transaction scoped to the organization that owns a
// connected account, for verified Stripe webhook events (no user actor).
func (service *Service) systemAccountTx(ctx context.Context, account string, live bool) (pgx.Tx, string, error) {
	if service.Organization == nil || service.Organization.Pool == nil {
		return nil, "", ErrSetupUnavailable
	}
	tx, err := service.Organization.Pool.Begin(ctx)
	if err != nil {
		return nil, "", err
	}
	var org *string
	if err = tx.QueryRow(ctx, "SELECT restaurant_payment_account_resolve($1,$2)::text", account, live).Scan(&org); err != nil || org == nil {
		tx.Rollback(ctx)
		if err != nil {
			return nil, "", dbError(err)
		}
		return nil, "", ErrNotFound
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('app.organization_id',$1,true),set_config('app.user_id','',true)", *org); err != nil {
		tx.Rollback(ctx)
		return nil, "", dbError(err)
	}
	return tx, *org, nil
}

// ApplyPaymentAccountObservation re-reads the account from Stripe (events can
// arrive out of order) and stores the result for the owning restaurant.
func (service *Service) ApplyPaymentAccountObservation(ctx context.Context, account stripe.ConnectedAccount) error {
	gateway, err := service.paymentsGateway()
	if err != nil {
		return err
	}
	live := gateway.Live()
	tx, org, err := service.systemAccountTx(ctx, account.ID, live)
	if err != nil {
		return err
	}
	tx.Rollback(ctx)
	retrieved, err := gateway.RetrieveConnectedAccount(ctx, account.ID)
	if err != nil {
		return err
	}
	if retrieved.ID != account.ID {
		return ErrConflict
	}
	tx, resolved, err := service.systemAccountTx(ctx, account.ID, live)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if resolved != org {
		return ErrConflict
	}
	if err = storePaymentAccountObservation(ctx, tx, org, live, paymentAccountRowFrom(retrieved)); err != nil {
		if errors.Is(err, ErrConflict) {
			// Disconnected accounts keep their final state.
			return nil
		}
		return err
	}
	return dbError(tx.Commit(ctx))
}

// DisconnectPaymentAccount records that the restaurant revoked SmartPOS.
// It is idempotent; existing attempts keep their own frozen binding.
func (service *Service) DisconnectPaymentAccount(ctx context.Context, account string) error {
	gateway, err := service.paymentsGateway()
	if err != nil {
		return err
	}
	tx, org, err := service.systemAccountTx(ctx, account, gateway.Live())
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `UPDATE restaurant_payment_accounts SET disconnected_at=now()
	 WHERE organization_id=$1 AND account_id=$2 AND disconnected_at IS NULL`, org, account); err != nil {
		return dbError(err)
	}
	if _, err = tx.Exec(ctx, "UPDATE restaurant_profiles SET promptpay_enabled=false WHERE organization_id=$1", org); err != nil {
		return dbError(err)
	}
	return dbError(tx.Commit(ctx))
}

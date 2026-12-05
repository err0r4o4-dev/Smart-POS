# Stripe Connect PromptPay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers pay real PromptPay to the restaurant's own Stripe account (Connect direct charges), and SmartPOS confirms payment automatically from Stripe evidence only.

**Architecture:** The platform key creates Standard-equivalent connected accounts and sends every food-payment call with `Stripe-Account: acct_…`. Each payment attempt is frozen to the account and mode it was created with. A Connect webhook and an in-process reconciliation worker feed the existing evidence → attempt state machine (migrations 000017–000021), extended with `CHECKING`, `pay_by`, live IDs and provider paid time.

**Tech Stack:** Go 1.26 (chi, pgx v5, slog), PostgreSQL with RLS and guard triggers, React + TypeScript (TanStack Query, Vitest), OpenAPI in `packages/contracts/openapi.yaml`.

**Spec:** [docs/superpowers/specs/2026-12-03-stripe-connect-promptpay-design.md](../specs/2026-12-03-stripe-connect-promptpay-design.md)

## Global Constraints

- Food money settles only on the restaurant's connected account; no `application_fee_amount`, no destination charges, no `transfer_data`, no `on_behalf_of`.
- SmartPOS stores only `acct_…`, readiness flags and masked payout bank (last 4 + bank name). Never a restaurant secret key or KYC data.
- `PAID` only from a verified Connect webhook or a reconciliation retrieve authenticated as the attempt's own connected account. No staff, customer, redirect or slip path may set it.
- B03 values are fixed: QR window 15 min (`paymentQRLifetime`), reconcile every 1 min for 30 min then every 15 min (`NextReconciliationQuery`), late = more than 24 h after expiry (`PaymentConfirmedLate`). Unknown → `CHECKING`, hold kept.
- Stripe Checkout `expires_at` targets `created + 31 min` per spec. The existing strict `>31 min` dispatch guard cannot admit that value: keep it unchanged for legacy attempts and use a separate connected-attempt guard that checks the actual Stripe 30-minute minimum at dispatch. If elapsed time leaves insufficient margin, do not send a request; do not change a frozen expiry after an uncertain dispatch.
- Scope is one feature delivered in stages. Keep connected customer checkout dark until setup, verification, reconciliation, refunds, and UI are all present. Spec discrepancies or unknown provider guarantees below are acceptance gates, not license to change approved rules.
- Before execution load mandatory repo skills for the affected boundary (project context, Go backend/testing/database, frontend, and API contract/Swagger as applicable). Every route change updates both `packages/contracts/openapi.yaml` and `packages/contracts/routes.json` in the same task.
- No external calls, installation, account setup, deployment, or real transactions are implied by plan approval. Never use a retained database for acceptance. Obtain separate authorization for external validation and an independent reviewer for payment, authorization, credentials, migrations and isolation.
- `STRIPE_PAYMENTS_MODE` ∈ `off` (default) | `test` | `live`; key prefix must match (`sk_test_` for test, `sk_live_` for live); `live` refused when `APP_ENV=development` and requires an `https` `PUBLIC_ORIGIN`. Startup errors never echo values.
- Stripe API version stays pinned at `2024-06-20`; Connect accounts use v1 `/v1/accounts` with no controller properties (Standard-equivalent defaults), `country=TH`.
- Every migration is reversible (`.up.sql` + `.down.sql`), keeps `FORCE ROW LEVEL SECURITY` and `app.organization_id` scoping, and keeps guard triggers append-only/immutable.
- User-facing text: Thai first with English in the same change (`apps/web/src/i18n/*.ts`).
- Platform keys and webhook secrets are read only from the API environment; never logged, never in error bodies, never sent to the browser.
- The existing sandbox diagnostic (`STRIPE_TEST_SECRET_KEY`, `/storefront/payments/sandbox…`) is untouched.
- Commits only when the user asks (project rule); each task ends at "ready to commit" with the listed files.

## Review Focus

1. **Event from another restaurant's account** (valid signature, `account` ≠ attempt's `account_id`) → rejected, no state change. Test in Task 5.
2. **Restaurant disconnects mid-payment** → existing attempt stays bound to its original `account_id`; provider access failure is unresolved, and new checkouts refuse with `PAYMENTS_UNAVAILABLE`. Tests in Tasks 4–6.
3. **Webhook arrives before the session ID is stored** (create response still in flight) → retryable 503, then reconciliation or redelivery applies it once. Test in Task 5.
4. **Customer pays between `pay_by` and the expire call** → retrieve after expire shows `paid`; attempt becomes `PAID`, hold not released. Test in Task 6.
5. **Mode mismatch** (live event or `cs_live_` session reaching a `test` deployment, or the reverse) → rejected before any DB write. Tests in Tasks 2 and 5.

## Readiness and acceptance gates

This is a sequenced plan, not clearance to build against unverified provider semantics. Before the database/payment tasks proceed, resolve the QR lifetime, paid timestamp, and merchant capabilities below. Before Tasks 3–7 start, record the exact retry lineage, worker claim schema, and refund authority in the existing T3.3 design; those choices affect money, retained history, and kitchen eligibility and require independent review. Tasks 1–2 can be reviewed separately for offline preparation. If evidence requires changing the approved design, get approval for that change first.

- **QR lifetime:** prove with Stripe documentation/authorized sandbox evidence that closing a Checkout Session also makes an already displayed QR unpayable at the 15-minute deadline. A local countdown, worker schedule, elapsed clock, or `expired` Session alone is not that proof. If the guarantee cannot be established, keep rollout blocked and return for a decision on the payment flow or B03; do not silently extend the window.
- **Paid time:** verify a provider-authoritative successful-payment timestamp usable on both webhook and retrieval paths. Neither `latest_charge.created` nor event arrival is assumed to mean successful payment time. Until evidenced, keep affected orders out of the ready-to-fulfill queue, reconcile, and escalate under the approved exception rules.
- **Merchant capability:** verify the restaurant can onboard as a Thai individual, has PromptPay enabled, and can receive payouts on its own account; confirm Stripe visibility of masked bank data and approved merchant-owned refund handling. If bank metadata is unavailable, show a Stripe Dashboard link, not an unverified bank name. Approval of this plan is not provider acceptance for B02.

---

### Task 1: Configuration for platform key, Connect webhook secret and payment mode

**Files:**

- Modify: `apps/api/internal/platform/stripe/sandbox.go` (add platform client constructor beside `NewSandbox`)
- Create: `apps/api/internal/platform/stripe/platform.go`
- Test: `apps/api/internal/platform/stripe/platform_test.go`
- Modify: `apps/api/internal/platform/config/config.go:128-146`
- Test: `apps/api/internal/platform/config/config_test.go`
- Modify: `docker-compose.yml:50-52`, `.env.example:43-45`, `scripts/check-contracts.mjs:545-548`, `scripts/dev-stack.test.mjs:73-76`

**Interfaces:**

- Produces:
  - `type PaymentsMode string` with consts `ModeOff = "off"`, `ModeTest = "test"`, `ModeLive = "live"` (package `stripe`)
  - `func NewPlatform(secret, webhookSecret string, mode PaymentsMode, origin string) (*Platform, error)`
  - `type Platform struct { client *Client; webhookSecret string; mode PaymentsMode }`
  - `func (p *Platform) Enabled() bool` (mode ≠ off and both secrets set)
  - `func (p *Platform) Live() bool`
  - `config.Config.Platform *stripe.Platform`
- `Client` gains unexported `live bool`; `NewSandbox` behavior unchanged.

- [ ] **Step 1: Write failing tests** in `platform_test.go`: `TestNewPlatformModeKeyAgreement` table — `("", "", "off")` → enabled false, no error; `("sk_test_x", "whsec_" + 16 chars, "test")` → enabled, `Live()==false`; `("sk_live_x", whsec, "live")` with origin `https://shop.example` → enabled, `Live()==true`; `("sk_live_x", whsec, "test")` → error; `("sk_test_x", whsec, "live")` → error; `("sk_test_x", "", "test")` → error; `("pk_test_x", whsec, "test")` → error; mode `"prod"` → error; live with origin `http://localhost:8088` → error. Assert no error message contains `sk_` or `whsec_`.
- [ ] **Step 2: Run** `cd apps/api && go test ./internal/platform/stripe/ -run TestNewPlatform` — expect compile failure (`NewPlatform` undefined).
- [ ] **Step 3: Implement** `platform.go` with the Interfaces above. Key pattern `^sk_(test|live)_[A-Za-z0-9]{1,200}$`; reuse the origin checks from `NewSandbox` and add "live requires https". Reuse `webhookKeyPattern`.
- [ ] **Step 4: Run** the same test — expect PASS.
- [ ] **Step 5: Write failing tests** in `config_test.go`: `TestLoadPlatformPayments` — `STRIPE_PAYMENTS_MODE=live` with `APP_ENV=development` → error; `live` with `APP_ENV=production`, `PUBLIC_ORIGIN=https://…`, live key and secret → `Platform.Live()`; mode unset → `Platform.Enabled()==false`; invalid mode → error whose text names only the variable.
- [ ] **Step 6: Implement** in `config.go`: read `STRIPE_PLATFORM_SECRET_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_PAYMENTS_MODE`; `test` only allowed when `APP_ENV=development`; set `Config.Platform`. Keep the existing sandbox/customer blocks unchanged.
- [ ] **Step 7: Add** the three variables to `docker-compose.yml` api environment as `${NAME:-}` (`STRIPE_PAYMENTS_MODE: ${STRIPE_PAYMENTS_MODE:-off}`), to `.env.example` (empty values), and matching assertions in `scripts/check-contracts.mjs` and `scripts/dev-stack.test.mjs`.
- [ ] **Step 8: Verify** `cd apps/api && go test ./internal/platform/... && go vet ./internal/platform/...` and from repo root `npm run contracts:check && npm run test:dev-stack` — all pass.
- [ ] **Step 9: Ready to commit** the files above: `feat(payments): add Stripe platform mode configuration`.

### Task 2: Stripe Connect client — accounts, links, account-scoped requests and ID patterns

**Files:**

- Modify: `apps/api/internal/platform/stripe/checkout.go:21-23,79-125` (`requestWithStatus` gains account header; ID patterns gain mode)
- Create: `apps/api/internal/platform/stripe/connect.go`
- Test: `apps/api/internal/platform/stripe/connect_test.go`
- Modify: `apps/api/internal/platform/stripe/customer.go:132-160` (URL rule)
- Modify: `apps/api/internal/platform/stripe/customer_test.go`

**Interfaces:**

- Consumes: `Platform` (Task 1).
- Produces:
  - `accountPattern` is a compiled `^acct_[A-Za-z0-9]{1,250}$` expression.
  - `func (c *Client) requestAs(ctx context.Context, account, method, path, key string, form url.Values, result any) (int, error)` — sets `Stripe-Account` when `account != ""`; `requestWithStatus` delegates with `""`.
  - `func sessionIDValid(id string, live bool) bool` (`^cs_(test|live)_[A-Za-z0-9]{1,220}$`, prefix must match `live`); same for events (`evt_` unchanged) and intents (`pi_` unchanged).
  - `type ConnectedAccount struct { ID string; LiveMode bool; ChargesEnabled, DetailsSubmitted bool; PayoutBankLast4, PayoutBankName string }`
  - `func (p *Platform) CreateConnectedAccount(ctx context.Context, org string) (ConnectedAccount, error)` — `POST /v1/accounts`, form `country=TH`, `metadata[organization_id]=org`, `metadata[smartpos_purpose]=restaurant_payments`, idempotency key `connect-account-` + sha256(org).
  - `func (p *Platform) AccountOnboardingLink(ctx context.Context, account, org string) (string, error)` — `POST /v1/account_links`, `type=account_onboarding`, `return_url=origin+/setup?stripe=return`, `refresh_url=origin+/setup?stripe=refresh`, no idempotency key. Returned URL must be https on host `connect.stripe.com`.
  - `func (p *Platform) RetrieveConnectedAccount(ctx context.Context, account string) (ConnectedAccount, error)` — `GET /v1/accounts/{id}`; use only a provider-identified THB payout destination, when the configuration exposes it. Keep `PayoutsEnabled` and validated PromptPay capability/readiness as distinct fields; never treat the first bank object as the default. Pin field names and availability against the API version before implementing the provider fixture.
  - `func customerCheckoutURLRejection(raw, sessionID string) string` — keep reasons; accept path `^/[a-z]{1,2}/pay/<sessionID>$` or `/pay/c/<sessionID>`; mismatched ID under an accepted shape → `session_url_session_mismatch`.

- [ ] **Step 1: Write failing tests** in `connect_test.go` using the existing `roundTripFunc`/`stripeResponse` helpers: `TestRequestAsSetsStripeAccountHeader` (header equals `acct_123`; absent when empty); `TestCreateConnectedAccountForm` (form has `country=TH`, metadata, no `type`, no `controller[...]`, idempotency key stable per org and not containing the org UUID); `TestCreateConnectedAccountRejectsLiveMismatch` (test platform receiving `"livemode":true` → `ErrConflict`); `TestAccountOnboardingLinkURLChecks` (`https://connect.stripe.com/setup/s/abc` accepted; `http://…`, other host, credentials → `ErrUnavailable`); `TestRetrieveConnectedAccountMasksBank` (response with `last4:"1234"`, `bank_name:"KASIKORNBANK"` → those values; full account number field ignored).
- [ ] **Step 2: Write failing tests** in `customer_test.go`: extend `TestCustomerCheckoutAcceptsProviderURLFragment` paths with `"/x/pay/"`; add rejection cases `"https://checkout.stripe.com/abc/pay/"+testSessionID` → `session_url_checkout_path` and `"https://checkout.stripe.com/x/pay/cs_test_other"` → `session_url_session_mismatch`. Add `TestSessionIDValidMode`: `cs_live_a` valid only when live; `cs_test_a` only when not live.
- [ ] **Step 3: Run** `cd apps/api && go test ./internal/platform/stripe/` — expect failures/compile errors on the new names.
- [ ] **Step 4: Implement** `connect.go`, `requestAs`, `sessionIDValid`, and the new URL rule. Existing sandbox/customer callers keep test-only behavior by passing `live=false`.
- [ ] **Step 5: Run** the package tests — expect PASS, including all previous tests unchanged.
- [ ] **Step 6: Ready to commit**: `feat(payments): add Stripe Connect account client`.

### Task 3: Database — connected accounts table and attempt columns

**Files:**

- Create: `database/migrations/000059_restaurant_payment_accounts.up.sql`, `.down.sql`
- Create: `database/migrations/000060_connect_payment_attempts.up.sql`, `.down.sql`
- Test: `apps/api/internal/modules/storefront/connect_schema_integration_test.go`
- Modify: `scripts/check-single-store.mjs`, `scripts/single-store-test-output.mjs` (run and require named integration cases)

**Interfaces:**

- Produces (schema):
  - `restaurant_payment_accounts(organization_id uuid PK REFERENCES organizations, provider text CHECK(provider='stripe'), account_id text NOT NULL UNIQUE CHECK(account_id ~ '^acct_[A-Za-z0-9]{1,250}$'), livemode boolean NOT NULL, charges_enabled boolean NOT NULL DEFAULT false, details_submitted boolean NOT NULL DEFAULT false, payout_bank_last4 text CHECK(payout_bank_last4 ~ '^[0-9]{4}$'), payout_bank_name text CHECK(length(payout_bank_name)<=100), status_observed_at timestamptz, disconnected_at timestamptz, created_at, updated_at)`; RLS forced, `restaurant_scope`-style policy, `GRANT SELECT,INSERT,UPDATE` to `smartpos_runtime`; trigger freezes `organization_id`, `account_id`, `livemode` after insert and forbids clearing `disconnected_at`.
  - `online_payment_attempts` adds `account_id text NULL`, `livemode boolean NOT NULL DEFAULT false`, nullable `pay_by`, `provider_paid_at`, `next_check_at`, and `last_checked_at` (`timestamptz`). Add `CHECKING`. Use `^cs_(test|live)_[A-Za-z0-9]{1,220}$` and require the prefix to agree with mode for non-null sessions. Extend inbox types for both async Checkout events and bind observations and terminal evidence to the immutable attempt identity.
  - Replace `online_payment_attempt_guard()` starting from the latest effective definition: `account_id`, `livemode`, `pay_by` immutable from insert; require a bound session to enter `CHECKING` (an unresolved create remains `REQUESTED` internally, exposed as checking); `CHECKING` may move only to `PAID`, `EXPIRED` or stay. No terminal transition without durable provider evidence. Require authoritative `provider_paid_at` for connected `PAID`, immutable once recorded; never backfill legacy rows with invented paid times.
  - `online_payment_dispatch_guard()` keeps `>31 minutes` for legacy; connected attempts require margin above the provider's 30-minute minimum. Freeze account/mode/deadline from insert; never retrofit a legacy attempt. Use a literal prefix check, not SQL `LIKE 'cs_live_%'` (underscores are wildcards). Keep the `pi_` format unchanged.
  - Persist tenant/account/mode-bound evidence, and update all affected constraints (including observation and refund references). Index due work, including `REQUESTED` with a durable dispatch and unknown outcome. Add an append-only attempt lineage for same-order retries: existing `(organization_id, order_id)` is not sufficient for multiple attempts. Preserve historical FKs and idempotency; keep one active attempt per order, and preserve one PAID fulfillment decision per order. Land retry as a separate tested migration checkpoint before enabling checkout.
  - A down migration may restore the old schema only when no connected history or binding would be lost. Test populated legacy up/down/up and refusal with connected history; after rollout, rollback disables new attempts while retaining records and reconciliation.

- [ ] **Step 1: Write failing integration test** `TestConnectPaymentSchema` (skips unless `SMARTPOS_SINGLE_STORE_TEST_DSN` set, same pattern as `single_store_integration_test.go:45-48`): asserts table and columns exist via `to_regclass`/`information_schema`; inserting an account row with `account_id='bad'` fails `23514`; updating `account_id` after insert fails; attempt update `OPEN→CHECKING` succeeds, `CHECKING→OPEN` fails, `CHECKING→PAID` without inbox/observation evidence fails; a `cs_live_` session on a `livemode=false` attempt fails.
- [ ] **Step 2: Run** against a disposable database only: `cd apps/api && SMARTPOS_SINGLE_STORE_TEST_DSN=<ephemeral dsn> go test ./internal/modules/storefront/ -run TestConnectPaymentSchema` — expect FAIL (relation missing). If no disposable DB is available, record that and stop at "migration written, unverified" rather than pointing at the dev database.
- [ ] **Step 3: Write** the four migration files per Interfaces.
- [ ] **Step 4: Run green and verify reversibility.** Use the task-owned fixture lifecycle in `scripts/check-single-store.mjs` (`npm run verify:single-store` from root). Add the named schema cases to its explicit test selection and non-skip check (an overall `go test` exit 0 is insufficient). Verify populated legacy up/down/up retains the same records and evidence; verify down refuses after any connected history has been written. Inspect the script's Docker targets and ownership checks before execution.
- [ ] **Step 5: Ready to commit**: `feat(db): add connected payment accounts and attempt binding`.

### Task 4: Setup — connect Stripe, readiness, and PromptPay option

**Files:**

- Create: `apps/api/internal/modules/restaurant/payment_account.go`
- Test: `apps/api/internal/modules/restaurant/payment_account_test.go`, `payment_account_integration_test.go`
- Modify: `apps/api/internal/modules/restaurant/http.go:122-128` (new routes), `setup.go:54-56,187-193,349,1304`, `organization_setup.go:130,142,256`, `service.go:17`
- Modify: `apps/api/internal/transport/router.go:28-33,72`, `apps/api/cmd/server/main.go:54`
- Modify: `packages/contracts/openapi.yaml`, `packages/contracts/routes.json` (two new paths; `SetupCapabilities.promptPay` and `payment_account` schema in OpenAPI)
- Modify: `apps/web/src/features/organization/setup-api.ts`, `OrganizationPages.tsx:549-570`, `apps/web/src/i18n/organization.ts`
- Test: `apps/web/src/features/organization/OrganizationPages.test.tsx`

**Interfaces:**

- Consumes: `Platform.CreateConnectedAccount`, `AccountOnboardingLink`, `RetrieveConnectedAccount` (Task 2); table from Task 3.
- Produces:
  - `PaymentAccountGateway` in `restaurant` uses the exact `Platform` method signatures from Tasks 1–2; `restaurant.Service` gains `Payments PaymentAccountGateway`. Use Stripe's authenticated mode for Account reads/creates and validate any mode field present; do not require a field the pinned Account schema does not provide.
  - `PaymentAccountStatus` exposes JSON booleans `connected`, `ready`, `details_submitted`, `disconnected` and optional masked strings `bank_last4`, `bank_name`; it never includes `acct_…`.
  - `func (s *Service) StartPaymentAccountOnboarding(ctx context.Context, user, org string) (string, error)` — require owner, `organization.update`, and MFA. Persist a mode-scoped dispatch before the provider call; use its stable key, do not keep an authorization/DB transaction open across provider I/O, and reauthorize and recheck the binding before persisting the account or issuing a link. On ambiguous creation, recover the saved request; do not create a second account after idempotency retention lapses. MVP supports new hosted onboarding, not importing an existing Stripe ID or changing the linked account in setup.
  - `func (s *Service) RefreshPaymentAccount(ctx context.Context, user, org string) (PaymentAccountStatus, error)` — same owner and MFA requirement, with a server-side retrieve and stale-result check. Bind return/refresh to the authenticated owner and the organization that initiated onboarding; never infer the target from a query flag or current workspace alone. An onboarding return alone does not enable payment. Check PromptPay capability, charge and payout readiness, and disconnect state.
  - `func (s *Service) ApplyPaymentAccountObservation(ctx context.Context, account stripe.ConnectedAccount) error` — used by the webhook (Task 5); looks up org by `account_id` through a new SECURITY DEFINER function `restaurant_payment_account_resolve(text) RETURNS uuid` (add to migration 000059), then sets context and updates flags.
  - `func (s *Service) DisconnectPaymentAccount(ctx context.Context, account string) error` — sets `disconnected_at`.
  - Routes: `POST /organizations/{id}/restaurant/setup/payments/stripe/onboarding` → `{data:{url}}`; `POST /organizations/{id}/restaurant/setup/payments/stripe/refresh` → `{data: PaymentAccountStatus}`.
  - `SetupCapabilities` gains `PromptPay bool` serialized as `promptPay`; setup state gains `payment_account` of type `PaymentAccountStatus`.
  - Keep `SetupPaymentsInput.Validate()` pure. Validate the server-side account in the authorized save transaction (`ErrConflict` when unavailable). Persist the automatic PromptPay switch on `restaurant_profiles.promptpay_enabled` (add in 000059). Do not map automatic payments to `QR_MANUAL`; keep the existing branch-level/manual behavior separate. If a ready PromptPay account is the sole configured method, verify organization setup readiness against the Go predicates and the database completion constraint together.
  - Web: `startStripeOnboarding(context, csrf): Promise<string>`, `refreshStripeAccount(context, csrf): Promise<PaymentAccountStatus>` in `setup-api.ts`.

- [ ] **Step 1: Write failing unit tests** `payment_account_test.go`: `TestPaymentsValidateRejectsPromptPayWithoutReadyAccount` (fake gateway; account missing → `ErrConflict`; `charges_enabled=false` → `ErrConflict`; disconnected → `ErrConflict`; ready → nil). `TestPaymentAccountStatusOmitsAccountID` (JSON of status contains no `acct_`).
- [ ] **Step 2: Write failing integration test** `TestPaymentAccountOnboardingLifecycle` (DSN-gated): non-owner → `organization.ErrDenied`; owner start twice → one row, same `acct_` (fake gateway counts creates = 1 because second call reuses row); refresh with ready account → setup state `capabilities.promptPay=true` and masked bank; save payments with `promptpay=true` → persisted; `DisconnectPaymentAccount` → capability false and saving `promptpay=true` → conflict; other org cannot read the row (RLS).
- [ ] **Step 3: Run** `go test ./internal/modules/restaurant/ -run 'PaymentAccount|PromptPay'` — expect FAIL.
- [ ] **Step 4: Implement** the Interfaces; wire `Payments: options.Platform` in `router.go` (add `Platform *stripe.Platform` to `transport.Options`) and `main.go`.
- [ ] **Step 5: Run** unit + integration tests — expect PASS. Run `go vet ./...`.
- [ ] **Step 6: Update** OpenAPI for both routes and new fields; run `npm run contracts:check` — expect PASS.
- [ ] **Step 7: Write failing web tests** in `OrganizationPages.test.tsx`: payments step shows button "เชื่อมบัญชี Stripe" when not connected; clicking calls `startStripeOnboarding` and `window.location.assign` with the returned URL; with `payment_account.ready=true, bank_name:'KASIKORNBANK', bank_last4:'1234'` the PromptPay checkbox is enabled and the text "KASIKORNBANK ••••1234" is shown; with `details_submitted=true, ready=false` it shows "Stripe กำลังตรวจสอบข้อมูล"; returning with `?stripe=return` triggers `refreshStripeAccount` once.
- [ ] **Step 8: Implement** web changes. Strings (th / en): `setupStripeConnect` "เชื่อมบัญชี Stripe" / "Connect Stripe account"; `setupStripeReview` "Stripe กำลังตรวจสอบข้อมูล" / "Stripe is reviewing your details"; `setupStripeReady` "พร้อมรับเงินเข้า {bank} ••••{last4}" / "Ready to receive into {bank} ••••{last4}"; `setupStripeDisconnected` "บัญชี Stripe ถูกยกเลิกการเชื่อมต่อ" / "Stripe account disconnected"; `setupStripeFee` "Stripe หักค่าธรรมเนียมต่อรายการจากยอดที่ร้านได้รับ" / "Stripe deducts a per-payment fee from what the restaurant receives". Remove the hard-coded "Unavailable" tag when ready.
- [ ] **Step 9: Verify** `cd apps/web && npx vitest run src/features/organization/ && npm run typecheck && npx eslint src/features/organization src/i18n` — all pass.
- [ ] **Step 10: Ready to commit**: `feat(setup): connect restaurant Stripe account for PromptPay`.

### Task 5: Connected checkout and Connect webhook

**Files:**

- Modify: `apps/api/internal/platform/stripe/customer.go` (charge carries account + live; form adds nothing else), `webhook.go` (Connect verification)
- Test: `apps/api/internal/platform/stripe/customer_test.go`, `webhook_test.go`
- Modify: `apps/api/internal/modules/storefront/service.go:18-30`, `payments.go`, `payment_checkout.go`, `customer_payment_http.go:75-89`, `http.go:34-56`
- Create: `apps/api/internal/modules/storefront/connect_webhook.go`
- Test: `apps/api/internal/modules/storefront/connect_payments_integration_test.go`, `customer_payment_http_test.go`
- Modify: `packages/contracts/openapi.yaml`, `packages/contracts/routes.json` (new webhook path; `PAYMENTS_UNAVAILABLE` and retryable response in OpenAPI)

**Interfaces:**

- Consumes: Tasks 1–4.
- Produces:
  - `CustomerCharge` gains `Account string` and `Live bool`; `Validate` requires `accountPattern` when `Account != ""`; fingerprint includes both (legacy attempts with empty account keep old fingerprint).
  - `func (p *Platform) CreateConnectedCheckout(ctx context.Context, charge CustomerCharge) (CustomerSession, error)`, `RetrieveConnectedCheckout(ctx context.Context, charge CustomerCharge, id string) (CustomerSession, error)`, `ExpireConnectedCheckout(ctx context.Context, charge CustomerCharge, id string) (CustomerSession, error)` (`POST /v1/checkout/sessions/{id}/expire`). Require a non-empty valid account and matching client/charge mode before sending any of these calls. Validate session identity and mode with `sessionIDValid(id, charge.Live)` and `LiveMode == charge.Live`.
  - `type ConnectEvent struct { ID, Type, Account string; LiveMode bool; Created int64; Session CustomerSession; AccountObject *ConnectedAccount }`
  - `func (p *Platform) VerifyConnectEvent(body []byte, signature string, now time.Time) (ConnectEvent, error)` — same signature algorithm as `VerifyCustomerEvent`, using `webhookSecret`; requires `account` matching `accountPattern`; requires `livemode == p.Live()`; accepted types: `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `account.updated`, `account.application.deauthorized`; other authenticated event types → ignore with 200, distinct from a binding mismatch.
  - `storefront.ConnectGateway` interface with the Platform methods above + `Enabled()`, `Live()`, `CustomerRequestFingerprint`; `storefront.Service` gains `Connect ConnectGateway` and `Accounts PaymentAccountObserver` (`ApplyPaymentAccountObservation`, `DisconnectPaymentAccount` from Task 4).
  - `var ErrPaymentsUnavailable = errors.New("restaurant cannot take online payment")` → HTTP 409 `PAYMENTS_UNAVAILABLE`, message "ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์".
  - `BeginCustomerPayment`: once connected checkout is explicitly enabled, read and lock server-side eligibility in the existing order transaction. Deny new attempts unless the store's matching-mode account is ready, connected, and PromptPay is enabled. Freeze `account_id`, `livemode`, exact satang, `pay_by = created + 15 min`, `expires_at = created + 31 min` (truncate to provider precision; deny if incompatible with the order hold). Schedule the first check at `created + 1 min`.
  - `CreateCustomerCheckout`/`RecoverCustomerCheckout` select the adapter by persisted attempt binding, not the current setup. Once connected rollout replaces legacy creation, no new order falls back to the platform account. A revoked connection gates off new attempts; old attempts remain bound, and failed provider access stays unresolved and escalates. Keep the old signature/endpoint for legacy test attempts.
  - `func (s *Service) AcceptConnectWebhook(ctx context.Context, body []byte, signature string, now time.Time) (PaymentAcceptance, error)`: only after signature verification and mode check, resolve the tenant via the persisted account binding (honor single-store scope), then require metadata, attempt, session, expected amount, currency and provider expiry to agree. A valid early event before session binding yields retryable 503; webhook retry/reconciliation can converge without duplicate effects. Treat completed-but-unpaid as nonterminal. Support both approved async events; verify terminal results through the same evidence path as reconciliation. Missing proof of paid time is `CHECKING`, not fulfillment eligibility.
  - Route: `POST /storefront-payments/stripe/connect-webhook` (public, signature authenticated, bounded raw body; use the existing handler's 64 KiB limit unless provider evidence requires an explicitly reviewed change).

- [ ] **Step 1: Write failing stripe tests**: `TestVerifyConnectEventRequiresAccountAndMode` (missing `account` → `ErrInput`; `livemode:true` on test platform → `ErrInput`; bad signature → `ErrInput`; `payment_intent.created` → `ErrNotFound`; valid `checkout.session.completed` → event with `Account`); `TestConnectedCheckoutSendsAccountHeader` (create/retrieve/expire all carry `Stripe-Account: acct_shop`, expire path `/v1/checkout/sessions/cs_test_x/expire`); `TestConnectedCheckoutRejectsLiveMismatch`.
- [ ] **Step 2: Write failing integration tests** `TestConnectCheckoutAndWebhook` (DSN-gated, fake `ConnectGateway`): (a) restaurant without ready account → `ErrPaymentsUnavailable`; (b) ready account → attempt row has `account_id='acct_shop'`, `pay_by = created+15m`, `expires_at - created` = 31 min (at provider precision; insufficient hold or dispatch margin → no Stripe call); (c) completed+paid event with `account:'acct_shop'` → `PAID`, `provider_paid_at` set, kitchen query admits it; (d) same event replayed → `Duplicate: true`, no second state change; (e) **Review Focus 1** event with `account:'acct_other'` and otherwise valid → `ErrNotFound`, attempt unchanged; (f) **Review Focus 3** event before session ID stored → `ErrRetryLater`; (g) **Review Focus 2** owner disconnects after attempt opened → recover still uses `acct_shop`, new order checkout → `ErrPaymentsUnavailable`; (h) **Review Focus 5** `cs_live_` session on test attempt → rejected, no inbox row; (i) `account.updated` event with `charges_enabled:false` → setup capability false.
- [ ] **Step 3: Write failing HTTP test** in `customer_payment_http_test.go`: `PAYMENTS_UNAVAILABLE` maps to 409 with the Thai message; `ErrRetryLater` maps to 503 `RETRY_LATER`; webhook route returns 200 for ignored event types.
- [ ] **Step 4: Run** `go test ./internal/platform/stripe/ ./internal/modules/storefront/ -run 'Connect|Payments|RetryLater'` — expect FAIL.
- [ ] **Step 5: Implement** the Interfaces. Keep `AcceptCustomerWebhook` and its route for legacy attempts.
- [ ] **Step 6: Run** the tests — expect PASS; then full `go test ./internal/... && go vet ./...`.
- [ ] **Step 7: Update** OpenAPI (route, error code); `npm run contracts:check` — PASS.
- [ ] **Step 8: Ready to commit**: `feat(payments): take PromptPay on connected restaurant accounts`.

### Task 6: Reconciliation worker and 15-minute window

**Files:**

- Create: `apps/api/internal/modules/storefront/payment_worker.go`
- Test: `apps/api/internal/modules/storefront/payment_worker_test.go`, `payment_worker_integration_test.go`
- Modify: `apps/api/cmd/server/main.go:54-77` (start/stop worker)
- Modify: `apps/api/internal/modules/storefront/payments.go:39-50` (`nextPaymentState` ranks add `CHECKING`)

**Interfaces:**

- Consumes: `ConnectGateway.RetrieveConnectedCheckout`, `ExpireConnectedCheckout` (Task 5); `NextReconciliationQuery`, `PaymentQRExpiresAt`, `PaymentConfirmedLate` (existing `payment_policy.go`).
- Produces:
  - `type PaymentWorker struct { Service *Service; Logger *slog.Logger; Interval time.Duration; Batch int; CallTimeout time.Duration; Now func() time.Time }` — defaults `Interval=15s`, `Batch=20`, `CallTimeout=10s`.
  - `func (w *PaymentWorker) Run(ctx context.Context)` — ticks until `ctx` done.
  - `func (w *PaymentWorker) RunOnce(ctx context.Context) (int, error)` — returns attempts processed.
  - `func (s *Service) duePaymentAttempts(ctx context.Context, limit int, now time.Time) ([]PaymentAttempt, error)` — discover only due references, scoped by mode and any single-store restriction. In a short tenant-scoped transaction, claim each still-due attempt by ID with a bounded lease and fencing token; commit before network I/O. Recheck due time, lease and revision before applying results. No org/attempt lock across provider I/O. A crashed claimant can be recovered after lease expiry; a stale worker cannot overwrite newer evidence.
  - `func (s *Service) reconcileAttempt(ctx context.Context, org, attemptID string, now time.Time) error`: use the claimed attempt ID throughout. For an unresolved create, recover only by verified matching evidence or replay of the exact durable request within the safe provider window; never issue a fresh dispatch while unknown. Where lookup cannot prove the result, retain the hold and escalate.
  - At or after `pay_by`, query Stripe. If the bound Stripe Session is still open, request expiry and query again even if expiry failed. This applies also to local `CHECKING`. Do not offer the old URL after the deadline. Persist due times so the deadline is serviced separately from polling backoff. Expired plus terminal unpaid verified at the provider releases the hold; unknown/processing retains it. Apply verified paid evidence, review disposition, and reservation effects atomically.
  - Paid after release, paid more than 24 hours late, or a second successful payment for the same order goes to durable fulfillment/refund review without reopening the kitchen or restoring stock. Confirmed in-window payments recover the same order. Test eligibility in the kitchen query and in `PREPARING`/`READY` transitions; verify B04 ordering with authoritative paid time, tie breaks, and started tickets preserved. Logs are not review records.
  - Implement same-order retry only after confirmed terminal unpaid, revalidate price/availability/quota and acquire a new hold atomically. Test concurrent retry, replay of the old event, ambiguous create across restart, revoked access and expiry timeout followed by a second check. Until this checkpoint passes, connected checkout stays dark.

- [ ] **Step 1: Write failing unit test** `TestNextPaymentStateWithChecking`: `OPEN→CHECKING`, `PROCESSING→CHECKING` allowed; `CHECKING→PAID`, `CHECKING→EXPIRED` allowed; `CHECKING→OPEN` keeps `CHECKING`; `PAID` stays `PAID`.
- [ ] **Step 2: Write failing integration tests** `TestPaymentWorker` (DSN-gated, fake gateway, controllable `Now`): (a) `OPEN` before `pay_by` + provider `open` → stays `OPEN`, `next_check_at = created+1m`; (b) at `pay_by` → expire called once, retrieve `expired/unpaid` → `EXPIRED`, hold released; (c) **Review Focus 4** at `pay_by` expire returns error but retrieve shows `complete/paid` → `PAID`, hold not released, `provider_paid_at` set; (d) provider timeout → `CHECKING`, hold kept, `next_check_at` follows B03 (minute steps until created+30m, then +15m); (e) two workers `RunOnce` concurrently on the same due attempt → exactly one expire call and one state transition; (f) legacy attempt (`account_id IS NULL`) is never selected; (g) worker stops promptly when `ctx` is cancelled.
- [ ] **Step 3: Run** `go test ./internal/modules/storefront/ -run 'PaymentWorker|NextPaymentState'` — expect FAIL.
- [ ] **Step 4: Implement** the Interfaces; start in `main.go` only when `settings.Platform.Enabled()`, run in a goroutine tied to the signal context, and wait for it to return before `server.Shutdown` completes.
- [ ] **Step 5: Run green.** Run Step 3 with the verified disposable DSN; require the named integration tests to run. From the root, use `docker compose -p smartpos-connect-check --profile checks run --build --no-deps --rm api-check` for the check image's race suite only after inspecting build dependencies and authorizing any downloads. The race suite does not replace the DSN-backed checks.
- [ ] **Step 6: Ready to commit**: `feat(payments): reconcile connected PromptPay attempts on the B03 schedule`.

### Task 7: Refunds on the connected account

**Files:**

- Modify: `apps/api/internal/platform/stripe/customer_refund.go`
- Test: `apps/api/internal/platform/stripe/customer_refund_test.go`
- Modify: `apps/api/internal/modules/storefront/payment_refunds.go:19-36,136-190`
- Test: `apps/api/internal/modules/storefront/connect_refunds_integration_test.go`

**Interfaces:**

- Consumes: `requestAs` (Task 2), attempt `account_id`/`livemode` (Task 3).
- Produces: `CustomerRefundCharge` gains `Account string; Live bool`; frozen attempt selects account and mode for create and retrieve. Keep the refund actor/permission and the approved merchant-owned funding policy (VLP-064); do not authorize automatic refunds or platform funding. If the approved merchant workflow and Stripe's asynchronous refund procedure conflict, block rollout and resolve it with the owner. Add Connect `refund.updated`/`refund.failed` observations and authenticated retrieval fallback; apply terminal transitions only once after matching stored account, mode, refund, intent, amount, and currency.

- [ ] **Step 1: Write failing tests**: `TestCustomerRefundUsesConnectedAccount` (header `acct_shop`, stable scoped idempotency); integration `TestConnectRefundUsesAttemptAccount` (refund selects the attempt's `acct_shop`; legacy test refund sends no account header); `TestConnectRefundEvidence` (pending → succeeded once, replay, failed refund, wrong account, and uncertain retrieve keeps pending).
- [ ] **Step 2: Run red.** From `apps/api`, run `go test -count=1 ./internal/platform/stripe ./internal/modules/storefront -run 'Test(CustomerRefundUsesConnectedAccount|ConnectRefundUsesAttemptAccount|ConnectRefundEvidence)' -v` with the approved ephemeral DSN. Expect the new header/evidence assertions to fail, not skip.
- [ ] **Step 3: Implement** the account-scoped refund adapter and the terminal evidence rules above. Inability to access the original account must never retry against a different account.
- [ ] **Step 4: Run green.** Repeat Step 2; require each named test to run and pass, then run `go test ./internal/... && go vet ./...`.
- [ ] **Step 5: Ready to commit**: `feat(payments): refund connected PromptPay payments on the restaurant account`.

### Task 8: Storefront web — live wording, countdown, checking state, unavailable error

**Files:**

- Modify: `apps/web/src/features/storefront/shop-payment.ts:3,72-74,85-102`
- Modify: `apps/web/src/features/storefront/ShopTrackingPage.tsx:129-300`, `ShopCartPage.tsx:439,477-478,1062-1064`
- Modify: `apps/web/src/lib/storefront-api.ts:9`, `apps/web/src/i18n/storefront.ts`
- Modify: `apps/api/internal/modules/storefront/domain.go:78`, `service.go:235`, `customer_payment_http.go:20-33`
- Modify: `packages/contracts/openapi.yaml`
- Test: `apps/web/src/features/storefront/ShopTrackingPage.test.tsx`, `ShopCartPage.test.tsx`, `apps/api/internal/modules/storefront/customer_payment_http_test.go`

**Interfaces:**

- Consumes: attempt fields from Tasks 5–6.
- Produces:
  - Public settings: `payment_mode: 'off' | 'test' | 'live'` (replaces the boolean for new UI; keep `customer_checkout_enabled` populated for one release).
  - `publicPaymentAttempt` gains `pay_by` (RFC 3339 UTC string, omitted for legacy) — no account ID, no session ID.
  - Web `PaymentState` adds `'CHECKING'`; `checkoutUrl` mirrors the Task 2 path rule: `/^\/(?:[a-z]{1,2}\/pay|pay\/c)\/cs_(?:test|live)_[A-Za-z0-9]{1,220}$/`, with `cs_live_` accepted only when settings `payment_mode==='live'`.

- [ ] **Step 1: Write failing web tests**: tracking page with `OPEN` + `pay_by` 10 min ahead shows a live countdown "เหลือเวลา 10:00" (fake timers advance → "09:59"); `CHECKING` shows "กำลังตรวจสอบการชำระเงิน" and no new-payment button, plus the support text; `payment_mode:'live'` cart does not render `storefront.customer.confirmTestOrder` text and shows the real-payment consent; `payment_mode:'test'` keeps the test wording; checkout error `PAYMENTS_UNAVAILABLE` shows "ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์"; `cs_live_` URL rejected when mode is `test`; `/x/pay/` URL accepted.
- [ ] **Step 2: Write failing Go test**: public attempt JSON contains `pay_by` and never `account_id`/`session_id`; settings JSON contains `payment_mode`.
- [ ] **Step 3: Run** `cd apps/web && npx vitest run src/features/storefront/` and `cd apps/api && go test ./internal/modules/storefront/ -run 'Public|HTTP'` — FAIL.
- [ ] **Step 4: Implement.** Strings (th / en): `paymentStates.CHECKING` "กำลังตรวจสอบการชำระเงิน" / "Checking payment"; `paymentCountdown` "เหลือเวลา {time}" / "{time} left"; `paymentMoneyTakenHelp` "ถ้าถูกตัดเงินแล้วแต่สถานะยังไม่ยืนยัน กรุณาติดต่อร้านพร้อมเลขออเดอร์" / "If money was taken but the order is not confirmed, contact the restaurant with your order number"; `paymentsUnavailable` "ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์" / "This restaurant cannot take online payment yet"; `confirmRealOrder` "ฉันยืนยันคำสั่งซื้อและจะชำระด้วยพร้อมเพย์" / "I confirm this order and will pay by PromptPay".
- [ ] **Step 5: Run** both test sets — PASS; then `cd apps/web && npx prettier --check src && npm run typecheck && npm run lint && npm run build`; root `npm run contracts:check`.
- [ ] **Step 6: Ready to commit**: `feat(storefront): live PromptPay status, countdown and checking state`.

### Task 9: End-to-end test-mode acceptance and docs

**Files:**

- Modify: `docs/architecture/payment-sandbox.md` (new "Connected PromptPay" section), `README.md` env table, `specs/velopos-migration/tasks.md` T3.3 progress line (append only, preserve existing text)
- No production code.

**Interfaces:** Consumes everything above.

- [ ] **Step 1: Prerequisite check** (stop and report if missing): platform Stripe test account has Connect enabled; owner authorized running `stripe listen` (Stripe CLI login is an external account action).
- [ ] **Step 2: Configure** the disposable test stack's private environment (owner does this; agent does not read or edit `.env`): set `STRIPE_PAYMENTS_MODE=test`, the platform test key, and the Connect signing secret from `stripe listen --forward-connect-to localhost:<isolated-port>/api/v1/storefront-payments/stripe/connect-webhook`. Keep sandbox and live secrets separate. If the earlier signing secret exposed in tool output is still active, rotate it before relying on that endpoint.
- [ ] **Step 3: Set up an isolated acceptance stack** with a separate Compose project, ports, database and volumes; inspect scripts and confirm the target and side effects before running migrations or rebuilding services. Do not use or reset the retained dev database. Stage current rollback and restore evidence on disposable data only.
- [ ] **Step 4: Walk the flow** on desktop and mobile: setup → Stripe test onboarding → verified readiness and masked payout details where available → enable PromptPay → order → connected Checkout → Simulate scan → tracking shows PAID and the kitchen lists the order once. Repeat with a QR already displayed before the deadline. After 15 min verify both that the expired QR cannot be paid and that the hold releases only on verified terminal unpaid; simulate provider unavailability and confirm the hold stays. A synthetic clock or simulated scan alone does not establish live behavior. Record sanitized outcomes; do not capture checkout URLs, QR contents, credentials or identity details.
- [ ] **Step 5: Run** full checks: `cd apps/api && gofmt -l . && go vet ./... && go test ./...`; check image `go test -race ./...`; root `npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] **Step 6: Update docs**: env variables, Connect setup steps for the platform owner, live go-live checklist (HTTPS origin, live Connect approval, independent review sign-off, one real small payment + refund).
- [ ] **Step 7: Obtain independent review** of the redacted diff and evidence (credentials, authorization, tenant isolation, migrations, payment/queue concurrency). Ask for explicit scoped reviewer authorization if missing; do not treat self-review as approval. Keep live mode off. A live pilot requires separate approval of the destination, amount, refund authority and rollback; never run it as a side effect of test acceptance.
- [ ] **Step 8: Ready to commit**: `docs(payments): connected PromptPay setup and acceptance`.

# Real PromptPay through each restaurant's own Stripe account

Status: draft for owner approval, 2026-12-03.
Scope: the T3.3 provider decision (B02) for food payments, chosen as Stripe
Connect direct charges. Platform Pro/ads billing stays out of scope.

## Intent

A customer scans a PromptPay QR in their own banking app. Real money moves from
the customer to the restaurant. SmartPOS learns of the payment automatically,
with no staff button and no slip, and only then admits the order to the kitchen.
The restaurant connects its receiving account once during setup.

The first live restaurant is an individual (not a company) with a KBank
account. KBank's direct QR API only accepts companies, so the restaurant
receives through its own Stripe account, which pays out to its KBank account.

Approved rules this design implements, not reopens:

- VLP-004: a provider creates the QR and confirms payment. Food money settles
  directly to the restaurant; the platform never holds it. Slips, customer
  redirects and staff buttons never establish Paid.
- B03 (`storefront/payment_policy.go`): QR admits payment for 15 minutes.
  Query the provider before any expiry or release. Unknown stays CHECKING and
  keeps the stock hold. Reconcile every minute for 30 minutes, then every 15
  minutes. Paid more than 24 hours after expiry goes to manual refund review.
- AGENTS.md: the kitchen admits only `PAID` attempts, and existing refund and
  `FULFILLMENT_REVIEW` exclusions still apply.

## Goals

1. An owner can connect a Stripe account from setup and see whether it can
   accept payments, plus the masked payout bank Stripe verified.
2. Checkout for a restaurant with a ready connected account creates a
   PromptPay-only Stripe Checkout Session on that account (direct charge).
3. Paid is set only from Stripe evidence: a verified Connect webhook, or a
   reconciliation query authenticated as the connected account.
4. The existing test-mode flow keeps working in development, against
   connected test accounts.

## Non-goals

- No platform application fee in this change (`application_fee_amount` is
  not sent). Platform fees are VLP-035..043 and need their own decision.
- No card payments, no other providers, no multi-provider failover.
- No platform-held balances, destination charges, separate transfers, or
  Express/Custom accounts.
- No change to the platform Pro/ads billing path.

## Anti-goals (failure even if it "works")

- Any path where food money lands in the platform's Stripe balance.
- A restaurant's payment confirmed by an event or query from a different
  connected account, or a different restaurant's order.
- Storing a restaurant's Stripe secret key, or any KYC data, in SmartPOS.
- Live mode reachable without explicit configuration plus independent review.
- A staff, customer or slip action that can set `PAID`.

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| Connect direct charges on Standard-equivalent accounts (owner picked) | Money settles on the restaurant's account; we store only `acct_…`; one Connect webhook for all restaurants. Needs Connect enabled and approved on the platform account. | **Chosen** |
| Each restaurant pastes its own secret key into setup | No Connect approval needed, but SmartPOS must store every restaurant's live secret key, and each restaurant configures its own webhook. | Rejected: key-custody risk. |
| Destination charges / Express accounts | Simpler fee collection, but charges and balances live on the platform account first. | Rejected: violates VLP-004 custody rule. |

Earlier rejected providers: KBank direct QR API (companies only), Omise
(new adapter from scratch), static PromptPay QR from a phone number (no
automatic confirmation).

## Stripe facts this design depends on

Verified from Stripe documentation on 2026-12-03:

- PromptPay: Thai accounts, Connect supported, THB only, 10.00 to
  999,999.99 THB, automatic capture, full and partial refunds, no disputes.
  Checkout Sessions supported.
- Checkout `expires_at` must be 30 minutes to 24 hours after creation.
- Direct charges: send `Stripe-Account: acct_…`; the payment, refunds and
  events live on the connected account.
- Connect webhook endpoint (`connect=true`) receives connected-account events
  with a top-level `account` field; one signing secret covers all accounts.
- Standard-equivalent controller values: `losses.payments=stripe`,
  `fees.payer=account`, `requirement_collection=stripe`,
  `stripe_dashboard.type=full`. These are the defaults when creating
  `POST /v1/accounts` with no controller properties.
- Onboarding uses Account Links (`type=account_onboarding`), which are
  single-use and short-lived. Readiness is `charges_enabled` and
  `details_submitted`, reported via `account.updated` or a retrieve.

## Design

### 1. Connecting the restaurant (setup)

New table `restaurant_payment_accounts`, one row per organization:
`organization_id` (PK, RLS-scoped like other payment tables),
`provider='stripe'`, `account_id` matching `^acct_[A-Za-z0-9]{1,250}$`,
`livemode`, `charges_enabled`, `details_submitted`, `payout_bank_last4`,
`payout_bank_name`, `status_observed_at`, `created_at`, `updated_at`,
`disconnected_at`. Reversible migration. The account ID is not a secret, but
it is only returned to authorized owners.

Setup flow (owner only, MFA rules as for other sensitive owner actions):

1. Owner clicks "Connect Stripe account". The API creates the account once
   (`POST /v1/accounts`, country `TH`, Standard-equivalent defaults,
   idempotency key scoped to the organization) and stores `acct_…` before
   returning.
2. The API creates an Account Link and returns its URL. The browser
   navigates to it. The link is never stored or logged.
3. Stripe returns the owner to `/organization/setup/payments?stripe=return`
   (or `…=refresh`, which simply requests a new link).
4. On return, and on every `account.updated` event, the API retrieves the
   account as the platform and records `charges_enabled`,
   `details_submitted` and the masked default payout bank.
5. The setup PromptPay option becomes available only when
   `charges_enabled` is true. `restaurant_payment_settings` keeps the
   method switch; the existing `QR_MANUAL`/`promptpay` placeholder stays
   unreported until this row exists and is ready.
6. `account.application.deauthorized` marks the row disconnected and closes
   new payments for that restaurant. Existing attempts continue to reconcile.

### 2. Taking payment (checkout)

Reuse the existing customer checkout, attempt, observation and inbox model
(`payments.go`, `payment_checkout.go`, migrations 000017–000021), with these
changes:

- **Account binding.** Each attempt stores the connected `account_id` it was
  created against. Every Stripe call for that attempt (create, retrieve,
  expire, refund) sends that exact `Stripe-Account` header. A changed or
  disconnected restaurant account never redirects an existing attempt.
- **Eligibility.** Checkout requires a ready, connected row for the order's
  organization. Otherwise the API returns a clear "payments not available"
  error (not the generic 409).
- **Session form.** Same as today (PromptPay only, metadata, success/cancel
  URLs, idempotency key), plus the `Stripe-Account` header. No application
  fee.
- **15-minute window inside a 30-minute Stripe minimum.** Stripe sessions
  must live at least 30 minutes. The attempt keeps two times:
  `pay_by` = created + 15 min (B03 QR lifetime), and the Stripe
  `expires_at` = created + 31 min (provider floor plus margin). At `pay_by`
  the reconciler calls `POST /v1/checkout/sessions/{id}/expire` on the
  connected account, then retrieves the session. The outcome follows B03:
  paid → PAID; expired and unpaid → EXPIRED and release; error or unknown →
  CHECKING, keep hold, retry on the B03 cadence.
- **ID formats.** Session, intent and event ID patterns accept both
  `cs_test_`/`cs_live_` (and the matching intent/event forms) only when the
  attempt's `livemode` matches the configured mode. The checkout URL check
  keeps https, exact `checkout.stripe.com` host, no credentials or port, and
  the path ending in the attempt's own session ID. It accepts any single
  short path prefix before `/pay/`, which removes the `/c/` vs `/g/` breakage
  seen on 2026-12-03. Web and API apply the same rule.

### 3. Confirming payment (automatic)

- **Webhook.** A new Connect endpoint `POST /storefront-payments/stripe/connect-webhook`
  verifies the signature with `STRIPE_CONNECT_WEBHOOK_SECRET`, then requires:
  event `account` equals the attempt's stored `account_id`; metadata
  organization and order match; `livemode` matches configuration; and the
  amount, currency, expiry and session ID match the frozen attempt. Any
  mismatch is rejected and logged with IDs only. Handled events:
  `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `checkout.session.expired`,
  `account.updated`, `account.application.deauthorized`.
- **Paid time.** Persist the provider's payment time (from the
  PaymentIntent's latest charge `created`) separately from the local
  received time, for B04 queue ordering. The existing inbox, dedupe and
  immutability triggers stay, extended for the new columns.
- **Reconciliation worker.** A background loop in the API process selects
  attempts that are OPEN, PROCESSING or CHECKING and due per
  `NextReconciliationQuery`. It retrieves each session as its connected
  account and applies the same validated observation path as the webhook.
  Bounded batch size, per-call timeout, cancellation on shutdown, and a
  database row lock so two API replicas cannot double-apply. This covers
  missing webhooks and the B03 expiry query.
- **Late payment.** If Paid is confirmed after `pay_by`, and the hold is
  still held, the order proceeds. If the hold was released, the order goes
  to the existing `FULFILLMENT_REVIEW` path. More than 24 hours late goes to
  manual refund review (`PaymentConfirmedLate`).
- **Kitchen.** No change to the gate: kitchen admission still requires a
  `PAID` attempt, with existing refund and review exclusions.

### 4. Refunds

The existing refund intent flow (`payment_refunds.go`) sends refunds with
the attempt's `Stripe-Account`. Money returns from the restaurant's Stripe
balance. PromptPay refunds are asynchronous and Stripe emails the customer
for their bank account, so the refund stays pending until `refund.updated`
or reconciliation confirms it.

### 5. Configuration and modes

| Variable | Purpose |
| --- | --- |
| `STRIPE_PLATFORM_SECRET_KEY` | Platform key (`sk_test_` or `sk_live_`). Replaces `STRIPE_TEST_SECRET_KEY` for this flow. |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Signing secret of the `connect=true` endpoint. |
| `STRIPE_PAYMENTS_MODE` | `off` (default), `test`, or `live`. Must agree with the key prefix. |

- `test` is allowed in `development`. `live` is refused in `development` and
  requires an HTTPS `PUBLIC_ORIGIN`. Startup fails, without echoing values,
  on any mismatch.
- The existing sandbox diagnostic page and its `STRIPE_TEST_SECRET_KEY` stay
  as they are, test-only.
- Platform keys are read only from the API process environment and are never
  sent to the browser, logged, or put in error messages.

### 6. User-facing text (Thai first, English in the same change)

- Setup: connect button, status (not connected / needs info / ready /
  disconnected), and the masked payout bank. Note that Stripe takes a
  per-payment fee from the restaurant.
- Storefront: remove "test payment, no money is charged" when mode is
  `live`. Show live status, a 15-minute countdown, "checking payment", and
  a support path for "money was taken but the order is not confirmed".
- A dedicated error for "this restaurant cannot take online payment yet",
  replacing the generic 409 for that case.

### 7. Rollout

1. Build and verify everything in `test` mode with a connected test account,
   `stripe listen --forward-connect-to`, and the Simulate scan button.
2. Independent review (required: payment, credentials, tenant isolation).
3. Owner enables Connect on the live platform account, sets live variables
   on a deployed HTTPS environment, and connects the first restaurant.
4. One small real payment and one refund, observed end to end, before
   opening to customers.

## Decided by the owner

- Real money, automatic confirmation, no staff or slip confirmation.
- Stripe, using each restaurant's own account, through Connect direct
  charges (not pasted keys).
- The receiving account is connected during restaurant setup.

## Builder's calls (marked so the owner can check them)

- One connected Stripe account per organization (restaurant), shared by all
  its branches, matching the per-restaurant financial boundary (VLP-010).
- The platform Stripe account is the one whose key is configured today. It is
  Thai (PromptPay sessions already succeed on it), so it can act as the
  Connect platform for Thai Standard-equivalent accounts once Connect is
  enabled.

- 15-minute `pay_by` enforced by an active expire call inside a 31-minute
  Stripe session, rather than changing B03.
- No application fee in this change.
- Relaxed checkout-path rule (any prefix before `/pay/`, exact host and
  session ID) on both API and web.
- Reconciliation as an in-process worker with DB locking, rather than a new
  service.
- New env names and `STRIPE_PAYMENTS_MODE`, keeping the sandbox page's
  variable untouched.
- `CHECKING` becomes a real attempt state (between `PROCESSING`/`OPEN` and a
  terminal state), added to the state rank, the DB check constraint and the
  history trigger. Only provider evidence moves it to `PAID` or `EXPIRED`.
- Migrations relax `cs_test_`-only checks on attempts and inbox to
  `cs_(test|live)_` and add `account_id`, `livemode`, `pay_by`,
  `provider_paid_at` and `CHECKING`. The history trigger additionally
  freezes `account_id` and `livemode` after insert.
- Attempts created before this change have no `account_id`. They keep
  reconciling on the platform test account until terminal. New attempts
  always require a connected account; the platform-account checkout path is
  not used for new orders.
- The old `STRIPE_CUSTOMER_CHECKOUT_ENABLED` / `STRIPE_CUSTOMER_WEBHOOK_SECRET`
  path is retired once the new mode is on; the old webhook route stays only
  to finish legacy attempts, then is removed in a later change.
- Webhook events that arrive before the attempt row has its session ID are
  rejected with a retryable status, so Stripe redelivers. Reconciliation
  also covers that window.

## Left to the builder

File layout inside `platform/stripe` and `modules/storefront`; exact
migration split; worker batch size and per-call timeout values within B03;
test fixture shapes; OpenAPI wording, provided the public contract stays in
sync.

## Gate evidence and implementation decisions (2026-12-04)

The owner authorized Stripe test-mode checks and the recommended designs below.
Evidence comes from the platform's Stripe test account only; no live objects or money.

- **QR lifetime.** A PromptPay QR encodes a Stripe URL that is bound to one
  payment attempt. After the PaymentIntent is canceled, which is what expiring a
  Checkout Session does, clicking pay on a QR page that is already open does not
  create a charge. The server-side PaymentIntent stays `canceled` with
  `amount_received=0`, even though the page shows a client-side "succeeded"
  redirect. Expire at `pay_by` therefore makes the QR unpayable at the provider.
  The live banking-app path is checked in the live pilot.
- **Paid time.** Stripe has no `paid_at` field. The provider paid time is the
  `created` time of the PaymentIntent's succeeded `latest_charge`, which is
  immediate for PromptPay, and its amount and currency must match. The time a
  webhook arrives is never used.
- **Merchant capability.** Thai connected accounts are created as Standard
  (full dashboard, the account pays its own fees, Stripe carries losses). Stripe
  accepts `promptpay_payments` only when `card_payments` and `transfers` are
  requested with it, so all three are requested. Food stays a direct charge, and
  SmartPOS never creates transfers. Readiness is
  `promptpay_payments=active` together with charges and payouts enabled and
  details submitted. Onboarding a Thai individual through the hosted form is an
  owner-run acceptance step.
- **No same-order retry in this release (owner decision after independent
  review).** The existing guards freeze `session_id`, forbid leaving
  `EXPIRED`, make hold release irreversible, and key dispatches and evidence
  by `(org, order[, session])`, so an expired order cannot take a second
  attempt safely. It stays closed and keeps accepting late provider evidence
  (`EXPIRED→PAID` is already allowed and the kitchen gate excludes released
  holds). The customer reorders from the same cart. The same-order retry in
  VLP-082 is deferred to a separate reviewed change.
- **Hold release.** `pay_by` (15 min) stops new payment: expire is called and
  the URL is no longer offered. The stock hold is released only after Stripe's
  own `expires_at` (created + 31 min) and a final retrieve that shows expired
  and unpaid. Connect `payment_intent.succeeded` events are also handled, and
  any money confirmed after release goes to review.
- **Session never created.** A `REQUESTED` attempt whose create was never sent,
  or whose replay with the same idempotency key proves no session exists, moves
  to terminal `NOT_CREATED` with evidence. Its hold is then released.
- **Reviews written by the system.** An append-only, system-written payment
  review table records paid-after-release, paid more than 24 hours after
  `pay_by`, paid with no provider paid time, and disconnected-account
  escalations. None of these ever sets `PAID` without provider evidence.
- **Worker discovery and claim.** A SECURITY DEFINER function returns only
  `(org, order)` for due rows that match the mode and are allowed in
  single-store mode. There is no role that bypasses RLS. Each row is claimed in
  its own short tenant-scoped transaction (`FOR UPDATE SKIP LOCKED`,
  `claim_token`, `claim_until`), and the result is applied only if the token and
  revision still match.
- **Custody guard.** Connected Stripe methods refuse an empty account, and a
  database guard requires `account_id` on every new attempt. Tests assert that
  requests never contain `transfer_data`, `on_behalf_of` or
  `application_fee_amount`, and that `payment_method_types` is exactly
  `[promptpay]`.
- **Account rows** are keyed by `(organization_id, livemode)`, so a deployment
  that ran in test mode can still connect a live account. `account.updated`
  always triggers a fresh retrieve and is never applied in event order.
- **Refund authority.** No change: the owner, with MFA, creates the refund on
  the connected account, and the money comes from the restaurant's Stripe
  balance. There are no automatic or platform-funded refunds.

## Open items outside engineering

- Platform owner must apply for and enable Stripe Connect (Thailand) on the
  platform account, and accept Stripe's platform terms.
- Live use needs a deployed HTTPS environment; there is none in this repo
  today.
- Stripe's Thai PromptPay fee for connected accounts is not verified here.
- B07 retention for payment evidence remains a legal decision.

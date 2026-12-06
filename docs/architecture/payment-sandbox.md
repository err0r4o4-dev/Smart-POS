# Stripe sandbox connection — first implementation slice

Date: 2026-10-12. This is a development-only connection diagnostic, not the completed single-store online sales flow and not production readiness.

## Historical online-flow status (2026-10-12)

**PARTIAL / PAUSED by the user.** This documentation refresh does not resume implementation. Go readiness requires clean schema23; the primary database/runtime has not been upgraded or enabled by this task. The slice-specific sections below retain historical acceptance boundaries and counts; their earlier schema requirements and remaining-work lists are not the current cumulative status.

| Schema | Implemented capability                                                                                  | Exposure / limit                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 14     | Guest pickup orders, private tracking and POS handoff                                                   | Existing pickup UI/public API                                                               |
| 15–16  | Atomic source-specific reservations and optional same-branch warehouse terminal                         | Existing pickup/source configuration; legacy orders stay unreserved                         |
| 17–19  | Frozen payment attempts, signed webhook inbox, protected holds and durable create/retrieve observations | Internal services only; no customer payment/webhook HTTP registration                       |
| 20     | Exactly-once prepaid pickup settlement                                                                  | Internal POS service; no second payment or shift cash effect                                |
| 21     | Verified discovered-Session recovery and paid-unfulfillable review                                      | Internal staff service; review blocks settlement                                            |
| 22     | Flat-fee delivery settings, quote subtotals and immutable address/charge snapshots                      | Backend DTO/service support; matching delivery UI/public contract integration is unfinished |
| 23     | Durable full-charge pre-shipment cancellation refunds and verified Refund recovery                      | Internal service only; no refund HTTP/UI, shipment or post-shipment return integration      |

### Confirmed business policy

- Store management sets one flat shipping fee; the order freezes its charge and address rather than using later settings.
- Staff manually enters carrier and tracking number. This is approved behavior to implement, not a completed shipment capability.
- Before shipment, cancellation refunds the full frozen charge including shipping. Schema23 records intent before the bounded provider call; pending, unknown, mismatched, failed or canceled provider results do not cancel the order or release holds. Only successful provider evidence atomically cancels/releases the order.
- After shipment, cancellation is not the path: use goods returns and refund merchandise only, excluding the original shipping fee. Online return/stock/refund integration remains unimplemented; existing POS full/partial return rules are not silently replaced by a full-order-only policy or automatic sellable restock.

### Runtime boundary and remaining gates

Configuration parses default-off `STRIPE_CUSTOMER_CHECKOUT_ENABLED` and server-only `STRIPE_CUSTOMER_WEBHOOK_SECRET`, but `cmd/server`/transport do not forward `CustomerPayments` into the storefront service. Compose forwards the sandbox test-key and explicit single-store settings, not the customer Checkout flag/webhook secret. Setting a flag does not expose customer Checkout, refund or webhook routes; the diagnostic still reports `customer_checkout_enabled=false`.

Remaining work is atomic shipment/return inventory posting, post-shipment merchandise-only refund orchestration, operational resolution for unavailable Session/refund evidence and failed refunds, matching customer/staff HTTP contracts/runtime wiring/UI, channel reports, retained-data upgrade and full isolated end-to-end/browser/real-provider acceptance. An unknown refund is not replaced with another identity: unchanged create replay stops after23 hours; a supplied known Refund ID must be verified by GET against the frozen intent. An unfound provider object is not proof of absence or authority to release stock.

The latest recorded implementation checks are the [schema22/23 refund checkpoint](../development/verification.md#delivery-snapshots-and-internal-pre-shipment-refunds-2026-10-12-asiabangkok): fresh owned-tmpfs acceptance, Go tests/vet/build, contracts17/114, frontend37 files/245 tests, typecheck/lint/build. They were not rerun by this documentation update; real provider, browser, primary/retained-data rollout and race-detector acceptance are not claimed. The unfinished [root checklist](../../TODO.md) remains intact.

## What exists

- Management page `/manage/settings/storefront/payments`, linked from storefront settings. Owner/Manager must still have active membership and `storefront.manage` on every API request. Writes retain existing allowed-Origin and CSRF middleware.
- Server-only `STRIPE_TEST_SECRET_KEY`, optional and disabled by default. Only `sk_test_` keys are accepted; live/publishable keys fail startup with a sanitized message. Configured sandbox is rejected when `APP_ENV` is not `development`.
- Stripe-hosted Checkout for one synthetic THB 20.00 item. Card and PromptPay are requested; actual availability depends on the Stripe test account. No customer/order data is copied into the test payment. Scope metadata contains organization/user identifiers and the explicit sandbox purpose.
- Create/retry uses a user+organization-scoped hashed idempotency key. Browser session storage retains the pending command key and current test Session ID per user/organization. Same-key retries must be prompt: Stripe's retention is not a permanent local idempotency ledger.
- Retrieve checks test mode, object, payment mode, exact amount/currency, organization, creator, sandbox purpose and Session ID. Only an HTTPS `checkout.stripe.com/c/pay/{id}` redirect is allowed. A success URL is never proof of payment.
- Full test refunds derive the PaymentIntent and amount from the verified paid Session. Refunds use a deterministic session-scoped idempotency key and return an existing scoped refund when present. Pending, requires-action, failed and canceled refunds are not displayed as successful refunds.
- No order changes, accounting entries, cash movements, sales, stock reservations, stock posting or fulfillment happen in these diagnostic routes. Stripe sandbox objects remain their test record; these routes do not write the separate customer payment persistence described below.

## Local storefront PromptPay Checkout

Current storefront flow: with `STRIPE_CUSTOMER_CHECKOUT_ENABLED=true` in the
development API process, the public storefront settings advertise test Checkout.
After saving the order, the browser opens a Stripe-hosted PromptPay test Checkout.
On return it retrieves the existing Session through the API and shows tracking
after Stripe payment is verified. Cancelled customers can resume the same open
Session. Existing card-only dispatches retain their original request fingerprint
and method on retry. Rollback: disable new customer Checkout and keep the test
credentials configured to recover existing attempts; do not redispatch an
unresolved payment with different provider parameters.

To enable this on an approved local development stack, set
`STRIPE_CUSTOMER_CHECKOUT_ENABLED=true`, `STRIPE_TEST_SECRET_KEY`, and
`STRIPE_CUSTOMER_WEBHOOK_SECRET` in the ignored local `.env`. Use the signing
secret for test events delivered to `/api/v1/storefront-payments/stripe/webhook`.
Compose passes these settings only to `api`; new Checkout defaults to off.
Apply the configuration by recreating the API service on the same development
stack. A restart alone keeps the old container environment. Check that
`GET /api/v1/storefronts/{slug}` reports `customer_checkout_enabled: true` before
placing a test order. For a browser opened on the same machine, `PUBLIC_ORIGIN`
should match the storefront origin so the payment return reaches it.

## Historical customer Checkout adapter foundation (2026-10-12)

This adapter is **internal and unrouted**, not a working customer payment flow. `config.Config.CustomerPayments` is constructed but is not passed to the router. The existing diagnostic still reports `customer_checkout_enabled=false`. There is no customer Checkout endpoint, HTTP webhook receiver, public prepaid POS action or customer payment button. The adapter-only checkpoint had no persistence; subsequent schema17–20 slices below add internal persistence, recovery and prepaid settlement without enabling customer routes.

- `STRIPE_CUSTOMER_CHECKOUT_ENABLED` defaults to false and accepts only the literal values `true`, `false` or an absent value. Enabling the adapter requires both the existing test key and `STRIPE_CUSTOMER_WEBHOOK_SECRET`. Customer test configuration is rejected outside development; error messages do not contain the credentials. These new variables are not forwarded by Compose yet. Setting them in an API process does not create a customer route.
- `CustomerCharge` accepts a validated organization/order/slug, integer THB minor units and a positive Unix expiry. Its local input range is THB 10.00–999,999.99. It does not calculate order totals, freight, discounts or an eligible creation expiry; the future orchestration must freeze those server-side and check the supported creation window before requesting Checkout. Retrieval can validate an expired attempt without changing its original expiry.
- The separate customer adapter requests card only, keeps the existing API pin, and uses order/organization-scoped hashed idempotency. Metadata distinguishes `online_order_test_payment` from the management diagnostic. Session validation checks exact frozen amount, currency, expiry, scope and expected Session ID, explicit test mode, payment state and PaymentIntent. Invalid responses return no usable Session object. HTTPS redirects must match the exact provider host and Session path; provider-owned fragments are allowed.
- Both return URLs contain only the public shop/order locator and neutral `payment_return=1`. No tracking access token or customer contact is sent to Stripe. The future browser flow must preserve private tracking access locally before redirect; a return flag never marks an order paid.
- Raw webhook verification uses HMAC-SHA256, constant-time signature comparison, a five-minute delivery timestamp tolerance and multiple `v1` signatures. Duplicate timestamps, oversized bodies/headers, malformed JSON, missing/test-mode flags and unusable Session envelopes are rejected. Only `checkout.session.completed` and `checkout.session.expired` are returned; unrelated authenticated event types are distinguished from invalid signatures. Signature verification alone is not frozen-order validation, settlement, event deduplication or durable acknowledgement.
- Turning off new Checkout does not turn off configured signature verification or provider retrieval for existing attempts. The shared transport makes no automatic retries, sanitizes upstream failures and now enforces the full 1 MiB response limit, including oversized trailing bytes.

### Integration gate still outstanding

1. Internal create/retry and known-session retrieval recovery are implemented in the schema19 slice below. Unknown Session outcomes beyond the safe replay window still require authoritative reconciliation; do not release stock or create a new identity. Provider idempotency alone is not durable exactly-once protection.
2. The schema18 hold foundation below now centralizes reservation liveness and blocks unsafe cancellation/legacy settlement. Complete authoritative recovery and prepaid fulfillment before enabling Checkout. Do not mutate immutable order deadlines to hide payment uncertainty. Keep provider network calls outside business transactions.
3. The internal signed event consumer and separate retrieval journal now share durable state projection. Wire HTTP only after prepaid settlement and the remaining recovery/operational gates are verified. Keep acknowledgement after successful database commit and retain configured known-session recovery when new Checkout is disabled.
4. Import prepaid pickup only through server-owned evidence and an exact total match. Do not permit manual confirmation of Stripe evidence, duplicate customer collection, arbitrary browser tender selection, silent repricing, or cash-shift changes for provider tender.
5. Add private tracking-token return recovery, customer/POS UI, public contracts and explicit configuration forwarding only with the durable flow. Verify payment races/retries/holds and once-only settlement on the isolated runtime-role database; keep shipping/refunds/channel reports as separately unfinished work.

## Durable payment persistence foundation (2026-10-12)

Forward migration `000017_online_payment_persistence.up.sql` adds `online_payment_attempts` and `online_payment_inbox`. That checkpoint required clean schema17; the subsequent hold slice below requires schema18. Earlier applied migrations are unchanged. The migration was exercised only on newly provisioned script-owned tmpfs PostgreSQL; primary migration/restart/deployment and retained-data schema16 upgrade acceptance were not performed. Deploying matching API source against an older schema will fail readiness until an explicitly approved migration rollout.

- `BeginCustomerPayment` checks the private tracking credential and configured single-store scope, then commits one attempt per organization/order from the immutable order total. Only reserved, unlinked, active-status orders in a published accepting store are eligible. The separate Checkout deadline is the earlier of one hour from creation and the original order deadline, rounded to exact Unix seconds; the database bounds it to 30 minutes–24 hours. Neither retries nor these tables change the order's original expiry, prices or stock source.
- The attempt freezes its organization/order/slug/THB amount/expiry and can bind only one globally unique test Session. `BindCustomerPayment` is a trusted internal provider-response seam, not a browser DTO or staff confirmation endpoint. It validates the full frozen charge and expected Session, but only records `OPEN`/`PROCESSING`; response binding alone never grants a terminal `PAID`/`EXPIRED` state. Do not call it with client-supplied provider data.
- `AcceptCustomerWebhook` authenticates the original body before tenant resolution, validates purpose/order/scope/session/amount/currency/expiry and event-state consistency, then locks organization before attempt. A canonical fingerprint of minimal payment evidence distinguishes exact replays from altered event identities; formatting and delivery-signature changes do not produce new evidence. Raw customer payloads, private access tokens, provider URLs and signing secrets are not persisted in the inbox.
- Event insertion, first Session binding and state projection share one transaction; success returns only after commit. An event can arrive before the create response because the frozen attempt already exists. Failed validation or state application is rolled back rather than acknowledged. The inbox is an append-only accepted evidence journal, not a running background queue or HTTP receiver.
- State precedence is `REQUESTED < OPEN < PROCESSING < EXPIRED < PAID`. Replayed/concurrent stale events cannot downgrade `PAID` or change its PaymentIntent. Same-Session paid evidence wins even if expiry arrived first, but **payment evidence alone never authorizes fulfillment** of an expired/cancelled/unfulfillable order. Such funds need later stock/reconciliation/refund handling, not automatic shipment or POS posting.
- Both tables have ENABLE/FORCE RLS and transaction-local tenant context. Composite/deferred foreign keys bind inbox rows to the final attempt Session; frozen-field/history guards prohibit charge/session drift and require inbox evidence for terminal transitions. Runtime grants do not permit inbox update/delete or attempt deletion. Database constraints enforce bookkeeping relationships; cryptographic/provider authentication remains the Go boundary's responsibility.

The persistence checkpoint performs **no provider create/retrieve calls**, stock posting, sale/cash accounting, customer-route wiring, UI/contract changes or Compose configuration forwarding. Paid evidence is not yet projected into tracking/POS. Payment-aware reservation guards are added below; external request/retrieval recovery and prepaid POS remain prerequisites before any customer payment capability is enabled.

### Persistence verification

- RED: schema16 lacked both tables; monotonic state tests exposed missing transitions; a later exact-second test demonstrated that fractional expiry was accepted. GREEN: fresh official schema17 passed all 15 new grouped payment acceptance scenarios plus existing scope, reservation, front/back-source and catalog acceptance using `smartpos_runtime`.
- Coverage includes stable frozen attempts/private ownership, early webhook Session binding, changed/exact/whitespace replays, signed snapshot mismatches, post-insert rollback, eight concurrent deliveries, both paid/expiry arrival orders, immutable bindings, terminal evidence guards, default-off recovery, unscoped/foreign FORCE RLS, append-only grants and absence of sale/stock side effects. All task-owned tmpfs/network resources were cleaned up.
- One expanded run failed because the new query referenced `stock_held`; corrected service/new migration to the existing `stock_reserved` column without editing migration15 or weakening tests. Focused state/boundary unit tests, full `go test -count=1 ./...`, `go vet ./...` and `go build ./...` passed. Contract inventory (17 modules/114 routes), scoped Go/Markdown formatting and `git diff --check` passed. The ordinary Go run had no database target; the dedicated tmpfs run supplies database evidence.
- Not run: real Stripe, HTTP/customer browser acceptance, payment-aware holds or prepaid POS acceptance, retained-data upgrade and production rollout. Race detection was not run because the current host reports `CGO_ENABLED=0`; no toolchain/configuration was changed. These database passes do not complete those capabilities or validate concurrent storefront UI work.

## Payment-aware stock holds (2026-10-12)

Forward migration `000018_online_payment_holds.up.sql` adds an irreversible, server-derived `stock_hold_released` marker. That checkpoint required clean schema18; the subsequent orchestration slice below requires schema19. No primary migration, service restart or deployment was performed.

Changed paths for this continuation: `database/migrations/000018_online_payment_holds.up.sql`; `apps/api/internal/platform/database/database.go`; `apps/api/internal/modules/storefront/{orders,catalog,service,single_store_integration_test,payment_holds_integration_test}.go`; `apps/api/internal/modules/pos/{online_orders,service}.go`; this document and root `TODO.md`. Earlier adapter/persistence and concurrent catalog/frontend/contract edits remain separate work.

- One tenant-scoped SQL predicate, `storefront_order_live`, owns active-order liveness. It is shared by reserved quantity, deferred stock consistency, storefront tracking/staff list projection, own-reservation availability, settings/source switching and terminal busy checks. The central stock ledger therefore continues protecting the same holds for competing writers. Quantity/quality checks and recall/disposal precedence remain unchanged; payment does not make unsafe stock saleable.
- `REQUESTED`, `OPEN`, `PROCESSING` and unreleased `PAID` retain stock beyond both provider and original order deadlines. Unknown creation outcomes are not evidence of nonpayment. Known-session recovery is added below, but an unresolved attempt without a known Session can still hold indefinitely; this is not a completed operational recovery flow.
- Only a committed transition to evidence-backed `EXPIRED` releases the payment extension. The original unexpired order/cart hold still applies. `PAID` followed by stale expiry keeps its hold; expiry followed by late paid records funds but cannot restore the released extension. Terminal/cancelled orders never regain liveness from a webhook. Neither expiry snapshots nor immutable order deadlines are rewritten.
- Staff and direct runtime SQL cannot reject, cancel or expire an order with unresolved/paid payment state. Confirmed unpaid expiry permits ordinary cancellation. Payment-attempt insertion/state changes and order changes serialize on the organization; release cannot be manually set or reversed. SQL guards enforce lifecycle consistency, not signature authentication.
- Legacy POS import and direct cart/completion linking are blocked for **any** order with a payment attempt, including an expired one. This prevents collecting twice while prepaid settlement is unfinished. Unpaid orders without attempts retain their existing POS flow. No sale, stock posting, cash entry or provider tender is created by this slice.
- The migration conservatively marks already-expired attempts and already-dead unlinked orders as released rather than reacquiring their stock during upgrade. Backfill uses tenant context and requires a migration role able to bypass RLS; otherwise `row_security=off` fails rather than silently omitting protected rows. A retained-data schema17 upgrade has **not** been acceptance-tested and remains a rollout gate.

### Hold verification

- RED on fresh schema17: direct and staff cancellation incorrectly succeeded; shared deadline liveness did not exist. Initial helper compilation and two new-fixture UUID collisions were corrected without changing existing tests, grants or historical migrations. Failed runs and owned-resource cleanup are recorded in `TODO.md`.
- GREEN: `npm run verify:single-store` passed fresh official schema18 under `smartpos_runtime`, including 16 grouped hold cases plus the existing 15 persistence cases and scope/reservation/source/catalog regressions. Coverage includes unresolved/open/processing liveness, release bypass denial, competing ledger rejection, concurrent paid/cancellation, both paid/expiry arrival orders, cancellation followed by late paid, legacy POS denial with no cart/sale side effects, and foreign/unscoped denial. Task-owned tmpfs PostgreSQL/network cleanup passed.
- Deadline tests supply a future observation time to the same read-only SQL predicate used by production callers; production uses database statement time. They do not advance the database clock or simulate a live Stripe delay. Existing reservation tests continue exercising actual expired unpaid orders, stock rollback and quality precedence.
- Focused payment unit tests, full `go test -count=1 ./...`, `go vet ./...`, `go build ./...`, contract inventory (17 modules/114 routes), scoped Go formatting and `git diff --check` passed. Ordinary Go regression had no database target; database evidence comes from the isolated verifier.
- Not run: real Stripe, customer HTTP/browser payment acceptance, retained-data upgrade, prepaid settlement, refunds or production rollout. Race detection remains unavailable with host `CGO_ENABLED=0`; the concurrent database case is not a Go race-detector run. Customer routes, Compose forwarding, external create/retrieval recovery and payment-aware UI remain gated. Concurrent storefront UI changes are not this slice's delivery or browser evidence.

## Internal Checkout orchestration and retrieval recovery (2026-10-12)

Forward migration `000019_online_payment_recovery.up.sql` adds immutable `online_payment_dispatches` and append-only `online_payment_observations`, both ENABLE/FORCE RLS. This orchestration checkpoint required clean schema19; the later prepaid checkpoint required schema20; current cumulative readiness is schema23. No primary migration/restart, retained-data upgrade, real Stripe request or public-route enablement was performed.

- `CreateCustomerCheckout` authenticates private tracking access, commits the frozen attempt and dispatch marker, then calls the existing customer adapter outside the database transaction with a ten-second child deadline. A marker records intent to dispatch, not proof that the provider received it. Errors and interrupted response commits retain the same unresolved attempt/hold; no automatic retry loop or replacement payment identity is created.
- The stored request fingerprint is an HMAC covering the actual method/endpoint, unchanged API pin, unchanged scoped idempotency key and canonical form, keyed by the configured test credential. No key, tracking token, raw provider body or redirect URL is stored. Charge, return-origin, credential or request-identity drift fails closed for existing dispatches; credential/origin rotation is not silently authorized or reset by recovery.
- Unbound replay requires the same fingerprint, an eligible accepting storefront/order, more than 31 minutes until the original frozen payment expiry, and a dispatch age under 23 hours. These are application safety bounds, not a claim of provider acceptance. Retries never extend expiry. Concurrent callers may make identical provider requests under the same key; the implementation does not claim only one HTTP call or independently prove Stripe's idempotency guarantees.
- Once a Session is bound, create/retry switches to `RecoverCustomerCheckout` rather than creating again. Recovery performs an authenticated known-Session GET outside a transaction, independently validates the frozen charge/scope/Session, then atomically commits the minimal observation and monotonic attempt state. It still works when new Checkout is disabled, or when a known Session was bound by webhook without a local dispatch row. Recovery rechecks private access before committing evidence.
- Observations use local UUIDs and source `CREATE_RESPONSE` or `RETRIEVE`; they never invent `evt_` IDs or populate the webhook inbox. Canonical snapshot fingerprints deduplicate identical observations. The service and SQL guards validate source/status/outcome consistency and immutable snapshot binding; runtime cannot rewrite or delete either journal. These constraints enforce bookkeeping, not cryptographic authentication of an arbitrary SQL insert.
- A create response binds only `OPEN`/`PROCESSING`, never terminal paid/expired state. Verified retrieval can supply terminal evidence. A paid create hint is nevertheless retained and prevents contradictory expiry from releasing a hold. Mismatched amount/intent or failed state application rolls back the observation. Stale retrieval cannot downgrade paid; late paid cannot restore a released extension or cancelled stock.
- A redirect is returned only from a validated open response after commit, while the persisted attempt is still open and unreleased. An early paid webhook suppresses a later create-response redirect. Neither a URL nor a browser return flag is payment evidence. No sale, stock posting, cash effect, prepaid POS path, customer tracking projection, public HTTP contract, Compose forwarding or payment button is added here.
- If creation is unknown and no Session is known after the safe replay window, recovery returns conflict and keeps the hold. It does not search unrelated provider Sessions, guess an ID, fabricate expiry, or release stock. A durable operational reconciliation/refund path for this unresolved case remains required before enabling customers.

Changed paths: `database/migrations/000019_online_payment_recovery.up.sql`; `apps/api/internal/platform/database/database.go`; `apps/api/internal/platform/stripe/{customer,checkout,customer_fingerprint_test}.go`; `apps/api/internal/modules/storefront/{service,payments,payment_checkout,payment_checkout_integration_test,single_store_integration_test}.go`; this document and root `TODO.md`. Earlier adapter/persistence/hold edits and concurrent frontend/catalog/header work remain separate.

### Orchestration verification

- RED-to-GREEN: missing request fingerprint and stubbed orchestration failed the intended tests. An expanded fake-HTTP wire test exposed an omitted Idempotency-Key in the fingerprint; sharing the unchanged key builder fixed it. A root-relative patch launched from the API directory failed without writing files, and scoped gofmt found new-struct alignment; both were corrected without changing existing tests or migration history.
- Passed: `npm run verify:single-store` on fresh official schema19 with `smartpos_runtime`, including 20 orchestration groups plus one nested webhook-only recovery case, 15 persistence groups, 16 hold groups and existing scope/reservation/source/catalog regressions. Fake gateway callbacks acquire a separate organization transaction and see the committed dispatch, proving no business transaction is held during those external-call seams. Owned tmpfs PostgreSQL/network cleanup passed.
- Coverage includes unknown/lost-response replay, exact frozen identity, credential/origin drift, paused-store denial, private/single-store/cancelled-request denial, default-off recovery, invalid create response, terminal retrieval without fake webhook IDs, replay/rollback, contradictory paid hints, expiry/late-paid cancellation, short/aged replay refusal, concurrent identical create with early webhook, RLS/append-only grants and no settlement side effects.
- Passed: focused Stripe/storefront tests, full `go test -count=1 ./...`, `go vet ./...`, `go build ./...`, scoped Go/Markdown formatting, `git diff --check` and contract inventory (17 modules/114 routes). Ordinary Go regression had no database target; the dedicated tmpfs verifier supplies database evidence. The fingerprint wire test uses a fake HTTP transport, not Stripe.
- Not run: real provider/network acceptance, customer HTTP/browser payment flow, retained-data schema18 upgrade, prepaid POS, operational unknown-Session reconciliation/refunds or primary rollout. `CGO_ENABLED=0`; concurrency acceptance is not a Go race-detector result. Runtime customer configuration remains unrouted and the diagnostic still reports `customer_checkout_enabled=false`.

## Internal prepaid pickup settlement (2026-10-12)

Forward migration `000020_online_prepaid_settlement.up.sql` adds an immutable, unique tenant/order link and original order revision on `pos_checkouts`, with the `ONLINE_STRIPE` tender on checkout/payment records. Existing FORCE-RLS, history, sale, inventory and pricing constraints remain. This prepaid checkpoint introduced clean schema20; current API readiness requires clean schema23; migration has been applied only to task-owned fresh tmpfs PostgreSQL, not the primary stack or retained data.

- `pos.Service.SettlePrepaidOnlineOrder` is internal-only, with no router wiring or new public contract. It accepts only the order ID/revision and authenticated staff context, not a browser-provided tender, amount, Session or acknowledgement. It requires `online_orders.manage`, `pos.cart.manage`, `pos.checkout`, active branch/source and the operator's own open shift.
- Only a fulfillable `READY` order with server-owned `PAID` evidence, immutable Session/PaymentIntent, exact frozen THB amount and unreleased payment hold can settle. Neither original deadline expiry alone nor disabling new provider Checkout invalidates an unreleased paid hold; late PAID after confirmed hold release cannot revive it. Pending fulfillment, unresolved/expired evidence and cancelled orders cannot use this path.
- The current price and every line must still match the immutable order snapshot and frozen charge. Discounts/loyalty/manual approvals are not introduced; any price drift fails closed instead of recollecting money or silently repricing. Current catalog, stock, recall and batch safety checks remain authoritative. This revision has no batch-selection input, so batch-managed items requiring an explicit batch fail closed; operational reconciliation/refund remains a separate required slice.
- A single organization-scoped transaction links a temporary cart, creates a server-confirmed checkout, then calls existing `settle`/central inventory posting. Sale, items, ledger deduction, payment, receipt, audit and order completion commit together. Failures roll back all new fulfillment records while retaining the existing paid attempt/hold; they do not claim the payment was refunded or add a second collection. The provider reference derives from stored PaymentIntent, not staff input.
- Exact and concurrent retries return the same completed checkout/sale without another stock movement. Changed original revision conflicts; authorization is rechecked before replay. `ONLINE_STRIPE` never contributes to shift cash sales/expected cash and never runs `ConfirmPayment` as a second funds acknowledgement.
- Database guards reject a second manual tender, mismatched frozen lines/amount/evidence, a bare linked paid cart, and a fake `COMPLETED` checkout without actual matching sale/order completion. Existing deferred sale constraints independently require receipt/payment/items and matching inventory movements. Legacy `ImportOnlineOrder` continues to reject every payment-backed order; ordinary unpaid POS remains unchanged.

Changed paths in this continuation: `apps/api/internal/modules/pos/prepaid.go`; `apps/api/internal/modules/storefront/{payment_prepaid_integration_test,single_store_integration_test}.go`; `database/migrations/000020_online_prepaid_settlement.up.sql`; `apps/api/internal/platform/database/database.go`; this document and root `TODO.md`. Concurrent catalog/frontend/contracts work and earlier payment slices are preserved.

### Prepaid verification

- RED/GREEN: the initial stub rejected a valid paid settlement; expanded pending-state tests exposed a NULL PaymentIntent scan, corrected to fail closed as a conflict. Recall rejection was initially misclassified as price drift; safety/stock errors now remain distinct. A SQL test exposed a fake completed checkout without sale posting; deferred consistency now requires actual matching completed order/sale. Initial helper-name compile failures and a mismatched correction patch were corrected before behavioral RED; no existing test or grant was weakened.
- Passed in this continuation: fresh official schema20 `npm run verify:single-store` with `smartpos_runtime`, 11 grouped prepaid cases including concurrent replay, no second collection/cash effect, tenant/member/revision denial, price rollback, manual/bare/fake checkout rejection, immutable evidence, expired-then-late-PAID refusal and recall/readiness safety. Actual stock balance equals ledger after failed fulfillment, with exactly one completed sale/payment/receipt/SALE movement. Existing persistence, hold, orchestration, reservation, source and catalog suites also passed; owned tmpfs/network cleanup passed.
- Passed: focused POS/storefront/Stripe/database package checks, full `go test -count=1 ./...`, `go vet ./...` and `go build ./...`; contract inventory (17 modules/114 routes), scoped `gofmt`/Markdown formatting and `git diff --check`. Ordinary Go regression had no database target; only the dedicated owned verifier supplies database evidence. These tests use synthetic signed webhook fixtures, not actual provider payments.
- Remaining gates: customer HTTP/tracking/POS UI and runtime wiring, real Stripe/browser acceptance, batch selection, operational unknown-Session and paid-unfulfillable reconciliation/refunds, retained-data schema19 upgrade and primary rollout. No production/deployment or primary migration was performed. `CGO_ENABLED=0`; concurrent acceptance is not race-detector evidence. Earlier sections retain historical slice-specific limits/results.

## Internal operational reconciliation (2026-10-12)

Forward migration `000021_online_payment_reconciliation.up.sql` adds append-only `online_payment_reconciliations`, tenant/order/Session/observation/actor foreign keys, FORCE RLS and SELECT/INSERT-only runtime grants. This reconciliation checkpoint introduced clean schema21; current API readiness requires clean schema23. This migration was exercised only on the verifier's fresh task-owned tmpfs PostgreSQL; retained schema20 data and the primary stack were not migrated.

- `ReconcileCustomerPayment` is an internal staff command requiring `storefront.manage`, `online_orders.manage` and order branch scope. Staff supplies only the order ID and a discovered test Session ID, with a UUID idempotency key. The server retrieves that exact Session with a bounded ten-second GET, outside business transactions, and validates frozen amount/currency/expiry, purpose, tenant/order, test mode, returned Session and payment state. Staff cannot assert payment success or expiry, override the frozen charge, search Sessions, create a second Checkout or submit raw provider payloads.
- A missing local Session can be bound only after that authenticated retrieval. Binding, canonical `RETRIEVE` observation, monotonic state/hold update, immutable command journal and actor audit commit together after rechecking current staff authorization and dispatch fingerprint. The existing observation/terminal-evidence guards remain; first binding is nonterminal within the same uncommitted transaction before the validated terminal journal is applied. Any mismatch, changed bound Session/PaymentIntent or revoked authority rolls back everything.
- Known and discovered Session recovery work while new Checkout is disabled. A dispatch fingerprint still rejects credential/origin/request drift; operational recovery does not silently rotate configuration or reset the attempt. Exact committed retries recheck access and return the same journal identity with current payment/review status, without provider calls, even if the adapter is subsequently unavailable. Changed payload under the same actor/tenant key conflicts.
- `CustomerPaymentReview` returns internal classifications: `SESSION_REQUIRED`, `PAYMENT_PENDING`, `PROVIDER_EXPIRED`, `PAID_HELD`, `REFUND_REVIEW_REQUIRED` or `SETTLED`. `SESSION_REQUIRED` is not proof that no provider object exists. No Session means stock stays held; this slice cannot certify provider non-creation or manually release an unknown payment. Confirmed provider expiry retains the original reservation until its original order deadline, and late PAID never restores the released payment extension.
- `FlagCustomerPaymentFulfillment` records a bounded reason code for a paid, unsettled order and marks it `REFUND_REVIEW_REQUIRED`. Reasons are staff reports, not proof of provider refund or independently verified quality failure. The append-only record blocks prepaid settlement in both Go and SQL, serialized with the organization lock. No payment evidence, stock, sale or cash amount changes. There is deliberately no clear/resume action until an authorized resolution/refund lifecycle exists; do not flag an order simply to explore the UI.
- No refund is sent, reported as successful or fabricated. Durable refund intent/idempotency, provider refund evidence, partial/pending/failed outcomes, verified stock release/cancellation, safe resolution of an unfound Session, explicit batch selection and management/customer routes/UI remain future gates. Existing diagnostic refunds are not a substitute for customer-order refund accounting. Public routes, runtime customer wiring and Compose forwarding remain disabled/unmodified.

Changed paths in this continuation: `apps/api/internal/modules/storefront/{payment_reconciliation,payment_reconciliation_integration_test,payment_checkout,single_store_integration_test}.go`; `apps/api/internal/modules/pos/prepaid.go`; `apps/api/internal/platform/database/database.go`; `database/migrations/000021_online_payment_reconciliation.up.sql`; this document and root `TODO.md`. Earlier payment slices and concurrent catalog/frontend/contracts edits are preserved.

### Operational reconciliation verification

- RED/GREEN: valid discovered-Session recovery failed against the stub, and paid-unfulfillable review failed against its stub. The first implementation used a nonexistent membership helper and did not compile; corrected to `slices.Contains`. The first behavioral implementation correctly hit the existing SQL rule forbidding terminal GET observations against an unbound attempt; fixed by validating/binding nonterminal first inside the same atomic transaction, without weakening that guard. These failures are distinct from infrastructure checks; owned tmpfs/network cleanup passed on each run.
- Passed: fresh official schema21 `npm run verify:single-store` with runtime-role transactions and eight grouped staff scenarios: discovered PAID recovery plus durable/audited replay with no sale/stock posting; tenant/member/changed-key/second-Session denial before network; sticky paid-unfulfillable review/no refund or release and POS denial; amount/scope/intent/Session mismatch rollback; journal mutation/delete/RLS denial; disabled-feature expiry/late-PAID recovery; credential-drift denial/offline replay; and authority revocation during GET with no persisted evidence or lost hold. Fake callbacks can acquire a separate organization transaction, showing network seams do not hold business transactions open. Existing prepaid, payment persistence/hold/orchestration, reservation/source/catalog regressions also passed.
- Passed: focused storefront/POS/Stripe tests, full `go test -count=1 ./...`, `go vet ./...` and `go build ./...`; contract inventory (17 modules/114 routes), scoped `gofmt`/Markdown formatting, `git diff --check` and final scoped review. Ordinary Go regression had no database target; isolated verifier results provide database evidence. No real provider call, browser acceptance, production operation or primary migration was performed. `CGO_ENABLED=0`; race detector was not run and no toolchain/configuration was changed.

## Connected PromptPay (Stripe Connect)

Status (2026-12-04): implemented and verified with automated tests on
disposable databases and Stripe fakes. End-to-end acceptance in Stripe test
mode is **not yet run**: it waits on the owner gates below. Live mode is off and
not authorized. Design: `docs/superpowers/specs/2026-12-03-stripe-connect-promptpay-design.md`.

What it does:

- Each restaurant connects its own Standard Stripe account (country TH) in
  setup. Money from food goes straight to that account as a direct charge;
  SmartPOS never holds it and takes no fee. Stripe pays out to the
  restaurant's bank (for example KBank) on its payout schedule.
- Checkout is PromptPay only. The customer has 15 minutes (`pay_by`) to scan.
  At `pay_by` the server expires the Stripe session so the QR stops working.
  The stock hold is released only after Stripe's own expiry (created + 31
  minutes) and a fresh read that shows expired and unpaid. While the result is
  unknown the order shows "กำลังตรวจสอบการชำระเงิน" and the hold stays.
- A background worker in the API reconciles due attempts every minute for 30
  minutes, then every 15 minutes. Paid more than 24 hours after `pay_by`, paid
  after release, or paid without a provable paid time goes to a review record;
  it never reopens the kitchen by itself.
- An expired order is closed. The customer reorders from the same cart.
- If Stripe cannot be reached, a first checkout request must still leave
  Stripe its 30-minute minimum before the frozen expiry. Otherwise it is not
  sent; the order closes after the 15-minute window and the customer reorders.
- A payment still unresolved more than 24 hours after `pay_by` gets one
  `CHECKING_UNRESOLVED` review. The hold stays: staff cannot cancel the order
  until Stripe gives a verified answer. Runbook: look the order up in the
  restaurant's Stripe Dashboard; if paid, the worker records it once Stripe
  answers; if Stripe confirms unpaid and expired, the worker releases it.
- Pay-window decisions use the database clock, so API host clock drift cannot
  close or reopen the QR early.
- Refunds are requested only by the owner with MFA. They go to the account the
  order was paid on and complete asynchronously (Stripe emails the customer for
  bank details). `refund.updated` / `refund.failed` close them once.

Configuration (server only; agents do not read or edit `.env`):

| Variable                        | Value                                                          |
| ------------------------------- | -------------------------------------------------------------- |
| `STRIPE_PAYMENTS_MODE`          | `off` (default), `test`, or `live` (not authorized)            |
| `STRIPE_PLATFORM_SECRET_KEY`    | Platform key; `sk_test_` for `test`, `sk_live_` only for live  |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Signing secret of the Connect webhook endpoint                 |
| `PUBLIC_ORIGIN`                 | Return origin; live mode requires HTTPS                        |

Defence-in-depth note: system refund evidence is written in a transaction that
sets `app.system_actor='connect_refund_webhook'`. This marks intent so other
anonymous (public customer) code paths cannot write it by accident; it is not
a security boundary, because any code running as the API database role can set
the same setting. The authority for webhook evidence is the verified Stripe
signature and the persisted account binding, checked in Go before the write.

Live mode also requires `STRIPE_LIVE_PAYMENTS_APPROVED=true` in production,
set only after the owner approves a live pilot.

The Connect webhook path is `POST /api/v1/storefront-payments/stripe/connect-webhook`.
It handles `checkout.session.*`, `account.updated`,
`account.application.deauthorized`, `refund.updated` and `refund.failed`. The
older `STRIPE_CUSTOMER_*` settings only finish legacy platform test attempts.

Platform owner setup (Stripe test mode first):

1. In the platform's Stripe account, enable Connect for Thailand and accept
   the platform terms.
2. Put the platform test key in the ignored local `.env` as
   `STRIPE_PLATFORM_SECRET_KEY` and set `STRIPE_PAYMENTS_MODE=test`.
3. Forward Connect events locally:
   `stripe listen --forward-connect-to localhost:<port>/api/v1/storefront-payments/stripe/connect-webhook`.
   Put the printed `whsec_…` in `STRIPE_CONNECT_WEBHOOK_SECRET`. Keep it
   separate from `STRIPE_CUSTOMER_WEBHOOK_SECRET`. Rotate any secret that has
   ever appeared in tool output, chat or logs.
4. Recreate the API container (a restart keeps the old environment), then
   check that `GET /api/v1/storefronts/{slug}` reports `payment_mode: "test"`.

Test-mode acceptance checklist (owner-run; record outcomes only, never
checkout URLs, QR contents, keys or identity details). Use a separate Compose
project, ports and database, never the retained development database:

- [ ] Setup → connect Stripe → Stripe-hosted onboarding as a Thai individual
      with test data → refresh shows charges, payouts and PromptPay active and
      a masked payout bank.
- [ ] Turn on PromptPay in setup. Place an order; Checkout opens on the
      restaurant's account; simulate the scan; tracking shows PAID and the
      kitchen lists the order once.
- [ ] Keep a QR open past 15 minutes: tracking shows the checking state, the
      QR can no longer be paid, and the hold is released only after the
      31-minute provider expiry with a verified unpaid result.
- [ ] Stop forwarding events or block Stripe: the hold stays and the order
      stays in the checking state until Stripe answers.
- [ ] Owner refund with MFA on a paid order: pending until Stripe reports
      success; then the order is cancelled and the hold released once.
- [ ] Repeat the customer path on a mobile viewport.

Go-live checklist (each item needs separate owner approval; none is done):

- [ ] Deployed HTTPS environment with a public `PUBLIC_ORIGIN`.
- [ ] Live Connect enabled and approved by Stripe for the platform; Thai
      PromptPay fees for connected accounts confirmed.
- [ ] Independent review sign-off on the final diff and test-mode evidence.
- [ ] Live keys and a live Connect webhook secret stored only in the
      deployment's secret store.
- [ ] One real small payment and its refund observed end to end, with an
      agreed amount, destination account, refund authority and rollback plan
      (set `STRIPE_PAYMENTS_MODE=off`; existing attempts keep reconciling on
      their bound account).

## Local setup and test

1. Create/select a Stripe sandbox in your own account. Use synthetic contact/payment details only; do not scan a test QR expecting a real transfer.
2. Configure `STRIPE_TEST_SECRET_KEY` securely in the API process environment (or the ignored local Compose environment). Do not paste it into chat, a browser field, source control, test fixtures or screenshots. No `VITE_` payment secret is needed.
3. Run updated API/web only against an explicitly authorized development environment. Compose forwards the optional key, but changing the environment does not update an already running container. Rebuild/restart requires separate approval; this change does not run `stack:up`, migrations or deployment.
4. With an authorized management account, open `/manage/settings/storefront/payments`. “ตั้งค่า test key แล้ว” means the local key exists, not that Stripe has been contacted successfully.
5. Create the THB 20.00 test Checkout, then open the returned Stripe page. Use Stripe's documented sandbox payment flow. Returning without paying must remain unpaid.
6. Use “ตรวจสถานะรายการใหม่” to retrieve provider status. Checking a test Session created by another user/organization/purpose must fail; changing the URL cannot make it paid.
7. After a successful test payment, explicitly confirm the full test refund. Refresh provider status; pending/requires-action must remain distinct from succeeded. PromptPay refund completion may require further provider-side action.
8. Inspect the test objects in the Stripe sandbox dashboard if an operation is ambiguous. Retry the existing command rather than inventing a successful result. An unconfigured key, provider outage, unavailable payment method or invalid provider response produces an error and leaves customer commerce unchanged.

Do not use actual payment credentials or customer data in sandbox tests. No external provider request was made during fixture-based unit/component verification.

## API

Prefix: `/api/v1/organizations/{id}/storefront/payment-sandbox`.

| Method / suffix                            | Behavior                                                              |
| ------------------------------------------ | --------------------------------------------------------------------- |
| `GET /` (prefix itself, no trailing slash) | Safe local status; `customer_checkout_enabled` is always false        |
| `POST /checkouts`                          | Empty JSON object and UUID `Idempotency-Key`; fixed test payment only |
| `GET /checkouts/{sessionId}`               | Authoritative scoped Session/refund status                            |
| `POST /checkouts/{sessionId}/refund`       | Empty JSON object; full scoped test refund only                       |

POSTs require the normal session, allowed Origin and CSRF token. All routes use `storefront.manage`. The adapter pins Stripe API `2024-06-20`, uses bounded HTTP/context timeouts, refuses redirects, bounds responses, does not retry automatically and never echoes raw provider/network errors or credentials. No SDK/dependency installation was required.

## Original sandbox follow-up checklist — historical, not current status

The subsequent [single-store source slice](single-store.md) adds explicit existing-organization deployment scoping and matching UI. It does not complete the stock/payment/delivery work below, and no primary runtime setting was changed.

1. Enforce/select the single shop without deleting existing tenants or weakening authorization; remove multi-organization UI from normal usage.
2. Configure separate front/back stock locations, real transfers and publication. Online availability must use backroom available stock.
3. Add transactionally safe reservations and expiry/reconciliation that every competing stock writer respects, including POS, transfers and quality actions where applicable.
4. Add customer delivery details, shipping charges, immutable order totals and durable payment attempts. Gateway amounts must come from those server-side snapshots, never a browser amount.
5. Add signature-verified durable webhook inbox/processing, deduplication, out-of-order handling and recovery. Do not acknowledge a business payment event before it is durably accepted.
6. Enable customer Checkout only after reservations/order/payment reconciliation are integrated. No customer-facing payment button is enabled by the diagnostic.
7. Implement preparation, shipment posting, online sales/channel reporting and cancellation/refunds/returns independent of POS shifts. Preserve exact money/quantity, batch/expiry rules, audit and atomic once-only stock posting.
8. Verify the full flow on a confirmed isolated database plus a real Stripe sandbox. Primary stack/data remain unchanged until explicitly approved.

## Adapter foundation verification (2026-10-12)

- RED-to-GREEN tests exposed and fixed ignored enable/signing-secret configuration, invalid slug/expiry input, rejection of valid provider URL fragments, usable untrusted Session responses, duplicate empty signature timestamps, parsing unrelated events as Sessions and oversized trailing provider payloads. An initial patch used the wrong working directory; its newly created test files were moved to the intended paths through `apply_patch` before the behavioral RED runs.
- Passed in this adapter continuation: focused Stripe/config packages, full `go test -count=1 ./...`, `go vet ./...` and `go build ./...` from `apps/api`; contract inventory (17 modules/114 routes); scoped `gofmt`/Prettier and `git diff --check`. Initial Go formatting differences were corrected only in the affected files through `apply_patch`.
- No database target was configured for ordinary Go regression; the separately gated isolated integration test does not supply database acceptance in this run. No real Stripe calls, migration, customer browser acceptance or payment persistence/POS acceptance were performed. Race detection was not run because this host reports `CGO_ENABLED=0`; no toolchain or global configuration was changed. Concurrent storefront UI work is not part of this payment slice or its verification evidence.

## Diagnostic slice verification (2026-10-12, historical)

- Passed: focused sandbox frontend tests 20/20; complete frontend suite 217/217 across 34 files; contract inventory (17 modules/114 routes); log-format tests 10/10; development-stack configuration tests 5/5; TypeScript typecheck and production build.
- Passed: `go test -count=1 ./...`, `go vet ./...`, `go build ./...` from `apps/api`, plus read-only `gofmt -l` on the affected Go files (no output). The focused Go package rerun also passed, with cached results; the complete rerun above did not use cached test results.
- Passed: focused Chromium browser tests 2/2 against a temporary loopback-only Vite server with every API request intercepted by synthetic fixtures. Covered disabled configuration, Checkout creation/CSRF/idempotency header, unpaid-to-paid status, pending refund, denied staff access, keyboard actions and overflow assertions at 390/768/1440 pixels. Screenshots were generated and visually inspected at all three widths. This does not prove live API authorization, database isolation or real Stripe payments.
- Non-blocking warnings: ESLint reports three existing Fast Refresh warnings in unchanged files; Vite reports the existing large JavaScript chunk warning. No unrelated warning cleanup was performed.
- The first scoped Prettier check failed on eight sandbox-related files. Corrected only those files through `apply_patch`; the scoped recheck passed. Frontend typecheck/lint/full tests/contracts/log-format/dev-stack/build and the two Chromium scenarios passed again after formatting. `git diff --check` passed. The task-created Vite process was verified and stopped; no existing service was stopped.
- Not run: real Stripe sandbox requests, primary or isolated database integration, migrations, customer commerce acceptance and race detection. The host reports `CGO_ENABLED=0`; no toolchain, containers or global configuration were changed to enable race checks. No payment secret was requested in chat or read from credential files.

## Official references

- Checkout creation: https://docs.stripe.com/api/checkout/sessions/create
- Checkout retrieval: https://docs.stripe.com/api/checkout/sessions/retrieve
- Refunds: https://docs.stripe.com/api/refunds/create
- PromptPay: https://docs.stripe.com/payments/promptpay
- Test payments: https://docs.stripe.com/testing
- API pin: https://docs.stripe.com/changelog/2024-06-20

These describe provider capabilities, not evidence that the complete SmartPOS online sales flow has been implemented or tested against Stripe.

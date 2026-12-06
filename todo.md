# TODO

## MFA flow fix A (owner chose A, 2026-12-05)

- [x] Go: failing test for MFA_REAUTH_REQUIRED mapping, then errMFAStale on freshness failures
- [x] Web: failing tests (stale confirm, hidden sign-in link, post-login redirect), then implement
- [x] OpenAPI note for MFA_REAUTH_REQUIRED
- [x] Checks: go vet/test/build, web test/typecheck/lint/build, diff review (contracts:check fails on unchanged routes.json counts; 7 web failures in storefront/layouts/workspace unrelated to auth)
- [x] Independent review done; fixed stale race in consumeProof, classification no longer turns DB errors into 503, verified+required state keeps workspace link, login navigation guarded after unmount; tests added
- [x] Owner chose ข: redirect to /security only when MFA is on but this session is unverified; MFA-off logins keep their destination
- [ ] Manual browser check with a real account (owner)

## Task 9: End-to-end test-mode acceptance and docs (owner chose: all but the walk)

- [x] Step 1 prerequisite check: owner gates (Connect enabled, .env, stripe listen, secret rotation) not verifiable by agent; walk marked BLOCKED
- [x] Step 5 full checks: gofmt/vet/go test, api-check race, root test/typecheck/lint/build
- [x] Step 6 docs: payment-sandbox.md "Connected PromptPay" section, README env table, tasks.md T3.3 progress line (append only)
- [x] Step 7 independent whole-branch review done: 0 critical, 5 important, 8 minor
- [ ] Step 4 walk: BLOCKED on owner gates; owner checklist written in docs

## Review fixes (owner: "fix all", 2026-12-04)

Policy defaults chosen (safe, reversible): I3 escalate once with a STUCK review after the 24h late boundary, keep hold (no auto-release without evidence); I4 refuse a fresh create once the 30-min provider floor is gone (close as NOT_CREATED via worker, customer reorders); live mode needs explicit STRIPE_LIVE_PAYMENTS_APPROVED=true.

- [x] I5 + M4: non-SmartPOS checkout / unbound account events acknowledged (tests first)
- [x] I1: webhook PAID after release / late writes review (tests first)
- [x] I2: no URL after pay_by on any connected path (tests first)
- [x] I4: no fresh connected create without the 30-min provider floor; replay only (tests first)
- [x] I3: one-time escalation review for long CHECKING / dedupe PROVIDER_UNREACHABLE (tests first)
- [x] M1 legacy webhook rejects connected attempts; M2 reconcileReleased checks released; M5 line item name; M6 web live accepts only cs_live_; M7 live approval flag; M8 suspended orgs still reconciled
- [x] M3 doc note on app.system_actor
- [x] Full checks, migration down/up
- [x] Independent re-review of fixes: all closed; N1 clock drift (important), N2, N3 fixed with tests; N4/N5 recorded as known minor
- [x] Ledger, docs

## Stage B: post-open profile edits (owner approved, 2026-12-06)

- [x] Tests first: Go unit/HTTP + isolated integration for completed-store profile/address/map edits (MFA, owner scope, revision, audit, service modes unchanged); owner added: services + payment methods add-only after launch
- [x] Go API + OpenAPI: PUT /restaurant/profile, /restaurant/services, /restaurant/payments (MFA, exact revision, audit, add-only); setup draft endpoints still locked after launch. Isolated run: new subtests PASS; only pre-existing QR menu :353 failure
- [x] Web: /settings "บริการและการชำระเงิน" card (on = locked, off = enable after confirm) + map location save; Thai/English; 131 focused tests pass
- [x] Independent review: 0 critical; fixed I1 (omitted contact fields now 400, never erase), I3 (stale-revision + no-op + MFA-on-payments tests), M4 (no-op add = 409, no audit), M5 (trim + reject CR/LF/NUL, normalize email). Re-run: new subtests PASS; only pre-existing QR menu :353
- [ ] Owner decision: old PATCH /organizations/{id} can still change code/business_type after launch (review I2, pre-existing)
- [ ] /setup final step: online storefront details saved with launch; tests first
- [ ] Checks + independent review + rendered check; cleanup this section

## Storefront cash at pickup (owner: option 1, pickup/table only, no delivery; 2026-12-06)

- [x] Investigate (found: delivery has no settlement path at all; POS import reprices; prepaid guards Stripe-only)
- [x] Go tests first: OrderInput payment_method; requiresPrepayment; settle-cash HTTP validation; isolated acceptance cashOrderAcceptance
- [x] Migration 000066 up/down (payment_method, cash_order_id, cash checkout/order guards, modifier snapshot); RequiredVersion 66; runner checks 66 down/up + refusal
- [x] Go: create checks cash_enabled; payment start refused for cash; Transition skips prepay gate for CASH; ImportOnlineOrder refuses CASH; SettleCashOnlineOrder (frozen total, own shift); cash_available
- [x] OpenAPI: payment_method (input/both orders), cash_available, settle-cash route + CashOrderSettlementInput; contract route list
- [x] Web: checkout radios + no payment for cash + never for delivery; staff cash collection with change; order label; setup cash required + transfer hidden; settings transfer hidden
- [x] Isolated cash settlement, migration 66 down/up/refusal, and legacy replay cases pass after fingerprint fix
- [ ] Full isolated suite still red: known failures above/below plus inventory MFA context deadline; rerun affected cases after review fixes
- [x] Independent read-only review of initial implementation; verified and triaged nine findings
- [x] Review fixes: cash pricing snapshot and shift posting, line guards, expired order rejection, matching replay, tender permission, cash tracking, downgrade lock; focused cash acceptance passed with catalog repricing case
- [ ] Legacy transfer-only draft launch now enables cash atomically and preserves existing transfer. Regression moved to the pickup setup fixture to avoid changing the separate post-launch payment-addition baseline; rerun after fixture move.
- [ ] Final verification and independent re-review of revised financial controls before rollout; remaining acceptance gaps include QR + modifier settlement, concurrent cash replay, and explicit expiry/ledger rejection cases

## Known failing isolated integration tests (pre-existing on 1b4bafb, found 2026-12-05)

- [ ] `npm run verify:single-store` fails the same 6 subtests before and after Stage A: QR menu image fields (branchless_setup_integration_test.go:353), POS cart create HTTP 405 (pos_cart_mutation_mfa_integration_test.go:531), private payment review "no rows" (single_store_integration_test.go:656), 3 menu-only refund/logout deadline tests (menu_only_returns_integration_test.go:416/556/931)
- [ ] `contracts:check` route-count mismatch also fails on 1b4bafb (unchanged by Stage A)

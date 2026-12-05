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

## Stage A: Random storefront slugs + alias migration (owner approved, 2026-12-05)

- [ ] Tests first: Go domain tests (random slug format/entropy, client-supplied slug ignored/rejected, immutability) + SQL/integration tests (alias resolution, tracking + open payment dispatch after slug rotation, migration 62 up/down/rerun)
- [ ] Migration `000062_storefront_random_slugs` (up + down): `storefront_slug_aliases` table + RLS/grants, rotate existing slugs to random `s-<10 base32>`, record old slugs as aliases, update `storefront_resolve`, `storefront_tracking_resolve`, `online_payment_attempt_guard`, `online_payment_dispatch_guard`, update `database.RequiredVersion = 62`
- [ ] Go API: crypto/rand slug generator + collision check against storefronts & aliases, `SaveSettings` & `saveOrganizationSettings` never take client slug, `payment_checkout.go` accepts alias slug on open attempts; update OpenAPI (`slug` read-only)
- [ ] Verify: gofmt, go vet, go test, isolated `npm run verify:single-store` (migrations up/down/rerun + integration tests), `contracts:check`
- [ ] Independent review via read-only `independent-reviewer` subagent, address findings, re-verify
- [ ] Cleanup this section

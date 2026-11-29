## Retire stock workflows and purge stock data

- [/] Remove unregistered inventory screens. Keep the POS and returns controls until their replacement no longer needs stock locations or batch selection.
- [ ] Separate order expiry and refund safeguards from stock reservations. Verify paid kitchen admission, exclusion of unpaid/refunded/review orders, retries, and tenant isolation.
- [ ] Remove stock-only API routes, web controls, reports, and fixtures after decoupling order creation, POS, settlement, and returns. Verify the public contract and complete those flows without stock records.
- [ ] Write a forward migration to purge stock data without deleting orders, sales, payment, or refund records. Rehearse on isolated PostgreSQL with populated stock and financial records; verify data preservation and recovery before applying to an explicitly identified database.
- [ ] Obtain scoped independent review before accepting the payment changes and purge.

## Dine-in QR for restaurants without branches

- [/] Add owner table management after setup: list, add, edit, and replace printable QR codes without branch selection; verify owner and tenant isolation, stale edits, and rotation.

- [/] Download printable table QR images and verify the scanned link identifies the enabled table without opening customer ordering. Edge decoded the downloaded SVG and opened the table page at desktop and emulated mobile widths. The isolated PostgreSQL 57 HTTP test verified current, rotated, disabled, and cross-restaurant QR handling. Physical phone access and independent review remain pending.

- [?] Show the scanned restaurant's read-only menu on its existing table QR page. Focused web/Go tests, typecheck, contract check and Edge with a mocked API passed. The HTTP test for tenant isolation and menu visibility still needs a disposable PostgreSQL target; independent review is pending.

- [/] Enforce the restaurant's QR ordering setting when opening a table session. `go test -count=1 ./...` and the branchless restaurant suite on isolated PostgreSQL with all 56 migrations passed. Independent review is pending.
- [/] Bind Dine-in price confirmation to the restaurant, table and active QR session. Go tests and vet pass; isolated PostgreSQL suites verify exact totals, rejection of stale carts and invalid sessions, and serialization with session ending. Independent review is pending.
- [/] Persist Dine-in orders with frozen line prices and table identity, then connect confirmed payment and paid-only kitchen admission. The internal order writer and migration 57 pass Go tests, vet and isolated PostgreSQL checks for tenant isolation, committed retries from separate connections and rollback safety. Independent review, payment evidence and kitchen integration remain open.
- [?] Expose customer table sessions only after direct restaurant ordering and payment can support published storefronts. `storefront_source_identity` currently requires restaurant storefronts to remain unpublished and closed.
- [ ] Connect the menu and cart to table sessions, then verify confirmed-payment kitchen admission and customer tracking from a printed QR on mobile.
- [x] Open the scanned restaurant's food menu and table cart for guests to select dishes and show their list to staff. Verified cart isolation on a QR change, exact totals, and keyboard and touch interaction in Edge with mocked API responses.

## Retire branch workflows

- [/] Retire branch management UI, shell selection and public CRUD routes. Preserve restaurant switching and internal branch scopes used by existing operations. Go tests, web typecheck, contract inventory and the branch regressions passed. The wider web run has one known account menu failure. Edge with synthetic accounts verified restaurant switching and the retired settings URL at desktop and emulated mobile sizes. Isolated database suites and independent review remain pending.

## Restaurant menu options

- [/] Let owners configure option groups and prices per restaurant menu item.
- [/] Carry customer selections through cart, quote, order snapshots, and staff views.
- [?] Verify payment and tenant isolation on an isolated database, exercise desktop/mobile, and obtain independent review. The schema 56 fixture passed the modifier, Owner MFA, and prepaid settlement cases. The full database suite timed out; three refund/logout cases reproduced on HEAD before this change. Customer and Owner screens were exercised in Edge with emulated mobile viewports. The independent review identified a partial return and exchange pricing issue: the sale row combines different configurations, so the existing refund calculation uses a proportional share of the total. Resolve the pricing policy and re-review before release.
- [/] Follow-up: split sale items by configuration at the original paid price. The sale details page now exposes the return form with separate read and create checks. A fresh isolated schema 56 run verified exact partial return amounts through refund record creation, rejection of excess quantities and foreign-organization reads, and exact exchange credit quotes. The exchange UI, rendered verification of the new return form, and independent review of the full posting and access boundaries are still pending.

## Public storefront category navigation

- [/] Move discovery and menu categories to a desktop sidebar and a mobile bottom sheet. Keep the existing search, filters, and cart flow.
- [ ] Verify category selection, keyboard focus, and the two storefront layouts with synthetic data.

## Store menu after sign-in

- [/] Show the owner action after sign-in and let new merchants start setup before MFA; keep MFA for protected reads and writes.
- [?] Verify the contract, frontend states, access boundaries and responsive behavior; obtain independent review before release.

## Public food categories

- [/] Persist shared food categories in storefront settings and expose them in discovery.
- [/] Replace business type selection and discovery filters across web entry points.
- [?] Verify migration and tenant isolation on an isolated PostgreSQL target; obtain independent review before release.

## Verified storefront ratings

- [x] Add one rating per completed order with existing tracking proof and tenant scope.
- [x] Show the customer's stored rating on tracking and anonymous aggregates on home; browser checks use synthetic API responses.
- [x] Verify the OpenAPI contract, web build, and affected browser layouts.
- [x] Verify cross-tenant isolation, concurrent retries, runtime grants and migration rollback on a new loopback PostgreSQL 17 fixture.
- [?] Obtain the required independent review before release; user authorized scoped review, but the effective Main model route cannot be confirmed for dispatch.


## VELO Assistant

- [/] Switch between discovery, restaurant, and merchant guide; reuse public catalog and help content.
- [ ] Verify fallback, restaurant switches, and desktop/mobile behavior.
- [ ] Add a reviewed public queue summary and keep individual orders on private tracking.
- [ ] Add durable support cases and notification after the developer destination is agreed.

## Simplify public discovery navigation

- [x] Keep Explore as the main navigation entry and keep area browsing on Main.
- [x] Remove misleading food category shortcuts and verify desktop and mobile navigation.
- [?] Recheck the web workspace typecheck after the VELO Assistant translation errors are resolved.

## Market pilot data

- [/] Prepare and validate 12 store profiles, 180 menu items and four operational scenarios.
- [ ] Produce and inspect food photos and store covers.
- [ ] Populate a task-owned loopback database and verify storefront and operational scenarios.
- [ ] Obtain scoped independent review for data integrity, payment and isolation before acceptance.

### Market Pilot v2 — retained local draft import (temporary, completed 2026-11-27; remove after handoff)

- [ ] Complete retained operator wiring and review. Added the draft-only runner with owner binding, stop-on-ambiguity, journal events, and private/public readback checks; 36 catalog fixture tests passed. Review requires confirming the exact live target, isolated browser session, and durable private journal before running. Root `npm test` reports six unrelated HelpPage/layout failures (`ChevronDown is not defined`).
- [x] Verify the retained snapshot archive in private on-machine storage with seven-day retention. Operator-run `pg_dump`/`pg_restore` passed; size and SHA-256 matched, owner-only ACL confirmed, retain until 2026-12-04 08:35 UTC.
- [x] Provision the local import Owner through normal account, email, and MFA flows; import only the approved drafts. Private run folder `market-pilot-import-2026-11-27T08-56-16-995Z`.
- [x] Verify all 13 drafts and 195 menus, unchanged retained storefront and public directory. Runner and read-only SQL: 13 hidden/closed, 195 listings, 0 public market stores, schema 54 clean, draft detail 404.
- [x] Serve the 208 market images: copied the packaged WebP files to `apps/web/public/images/market-sip-soi/v2/` (untracked, about 18 MB). All 208 SHA-256 values matched through `localhost:8088`.
- [x] Publish all 13 stores with `accepting_orders=false`. Public verifier passed: 13 stores, 195 menus, 13 covers, retained store unchanged. The browser loaded 16/16 images after lazy scroll.
- [ ] Hand off owner access, then remove the private credential file. Decide whether to commit the market images. No independent review has covered the draft runner, publish runner, or post-review `runMarketDrafts` edits.

### Market Pilot — storefront categories and public hours (temporary)

- [x] Investigate live category coverage, source hours, and the presentation/ordering boundary.
- [x] Execute the scoped design; observe failing Go, web, and catalog regression tests before implementation.
- [x] Integrate the five categories and optional hours into `apps/web/`, `packages/contracts/openapi.yaml`, `database/migrations/000055_storefront_public_hours.{up,down}.sql`, and schema-54-safe Go validation files (`opening_hours.go`, `food_categories.go`, `domain.go`).
- [x] Run `node .local/market-pilot/apply-storefront-details.mjs` from the host terminal: verified `TestPublicMetadataDisposable` and removed `smartpos-meta55-disposable`, verified pre-migration-55 backup (`1001987` bytes, SHA-256 `713ee5dbbdd7365a07d950454c13bf336c7e84b0ea4910c21f3e704afdf195e8`), applied migration 55 (`schema 55 clean`), synced the 3 schema-55 Go files (`database.go`, `service.go`, `organization_settings.go`), enriched 13/13 published Market Pilot stores (`{"checked":13,"updated":13}`), and verified public HTTP + SQL (`13|13|13|13`, retained storefront intact).
- [ ] Complete post-cutover independent review of migration 55 and the metadata enrichment diff, and rotate/remove the private Owner credential file after handoff.

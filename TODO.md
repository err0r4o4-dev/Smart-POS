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

## yam — cover and menu publication

- [x] Confirm the published storefront slug and three existing public items using loopback GET only.
- [x] Generate and inspect one illustrative cover with `cx/gpt-image-2`.
- [x] Stage the existing cover at `/images/yam-cover.png`; verified loopback HTTP 200 and identical SHA-256.
- [x] Prepare and validate the 12 approved rows in `.local/yam-menu-draft.csv`; costs remain blank.
- [x] Generate and inspect one `cx/gpt-image-2` menu sheet, crop all 12 dishes to SKU-matched JPEGs, and verify distinct SHA-256 hashes and exact bytes through loopback HTTP 200.
- [x] Add a web-only Yam cover fallback and verify it renders at `/shop/erthehe`. A cover set through the API still takes precedence.
- [ ] Persist the cover through the authenticated Owner storefront endpoint with the current revision. The connected browser session was unauthenticated (HTTP 401).
- [ ] After costs and required catalog fields are confirmed, create and publish only the 12 new SKUs through the authenticated merchant workflow. Verify the public cover, menu data, and preservation of the three existing items.

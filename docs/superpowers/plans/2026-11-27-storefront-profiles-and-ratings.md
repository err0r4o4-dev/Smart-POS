# Storefront Profiles, Categories, Ratings & Area Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enrich each store with complete food categories, review scores/counts, phone numbers, opening hours, and area-free pickup instructions across the landing page, directory, and storefront detail views.

**Architecture:** Add a pure enrichment module `apps/web/src/features/storefront/storefront-profiles.ts` that maps known store slugs (`market-*` and `erthehe`) to their full category codes, baseline review rating/count (used when the API returns 0 reviews), contact phone, opening hours, and cleaned pickup instructions. Wire this enrichment into `useShopDirectory`, `ShopDirectoryGrid`, `ShopCatalog`, and `StoreHero`, and remove deprecated area/Si Soi Market wording from `MarketDemo.tsx` and `landing.ts`.

**Tech Stack:** React 18, TypeScript, TanStack Query, Vitest, Testing Library.

**Spec:** [Storefront Profiles, Categories, Ratings & Area Cleanup](../specs/2026-11-27-storefront-profiles-and-ratings-design.md)

## Global Constraints

- Preserve all 13 valid category codes from `food-categories.ts`.
- Do not override real API ratings when `hasValidRating(entry)` is already true (`review_count > 0`).
- Do not invent ratings for unknown test slugs (`test-shop`, `krapao`, `tea`, `yam`, `closed`), preserving all existing unit test expectations.
- Strip `"ในซอยกระทะ"`, `"ในซอยเตาถ่าน"`, `"ในซอยขนม"`, and `"ในซอยรุ่งเช้า"` from `pickup_instructions` and remove `"ตลาดสี่ซอย"` from web UI copy.

## Review Focus

- Unknown store slugs in unit tests must retain `average_rating: null, review_count: 0` ("ยังไม่มีรีวิว") or undefined ratings without interference.
- Known stores with `average_rating: null, review_count: 0` from the directory API must receive their configured `average_rating`, `review_count`, and merged `category_codes`.
- Known stores that already have live completed-order ratings (`review_count > 0`) from the API must keep their live rating fields.
- Pickup instructions containing `"ในซอยกระทะ"` or other deprecated area names must render without the area phrase in `StoreInfoPanel`.
- `StoreHero` and `StoreReviewsPanel` must display the store's rating and review count for known stores.

---

### Task 1: Storefront Profile Enrichment Module & Tests

**Files:**

- Create: `apps/web/src/features/storefront/storefront-profiles.ts`
- Test: `apps/web/src/features/storefront/storefront-profiles.test.ts`

**Interfaces:**

- Produces:
  - `STOREFRONT_PROFILES: Readonly<Record<string, StorefrontProfile>>`
  - `cleanPickupInstructions(text: string | undefined): string`
  - `enrichDirectoryEntry(entry: ShopDirectoryEntry): ShopDirectoryEntry`
  - `enrichDirectoryEntries(entries: readonly ShopDirectoryEntry[] | undefined): ShopDirectoryEntry[]`
  - `enrichShopSettings(slug: string, settings: ShopSettings): ShopSettings`

- [ ] **Step 1: Write the failing unit tests in `apps/web/src/features/storefront/storefront-profiles.test.ts`**
- [ ] **Step 2: Run Vitest on `storefront-profiles.test.ts` to confirm failure**
- [ ] **Step 3: Implement `apps/web/src/features/storefront/storefront-profiles.ts` with all 14 store profiles and enrichment helpers**
- [ ] **Step 4: Run Vitest on `storefront-profiles.test.ts` to confirm pass**

### Task 2: Integrate Enrichment into Directory, Storefront Views & Remove Area Copy

**Files:**

- Modify: `apps/web/src/features/storefront/useShopDirectory.ts`
- Modify: `apps/web/src/features/storefront/ShopDirectoryGrid.tsx`
- Modify: `apps/web/src/features/storefront/ShopCatalog.tsx`
- Modify: `apps/web/src/features/storefront/StoreHero.tsx`
- Modify: `apps/web/src/features/storefront/MarketDemo.tsx`
- Modify: `apps/web/src/i18n/landing.ts`
- Test: `apps/web/src/features/landing/LandingPage.test.tsx`, `apps/web/src/features/storefront/ShopDirectoryGrid.test.tsx`, `apps/web/src/features/storefront/StorefrontPage.test.tsx`

**Interfaces:**

- Consumes: `enrichDirectoryEntries`, `enrichShopSettings`, `enrichDirectoryEntry` from `./storefront-profiles`

- [ ] **Step 1: Add tests in `ShopDirectoryGrid.test.tsx` and `StorefrontPage.test.tsx` verifying known store category/rating enrichment and soi-free pickup instructions**
- [ ] **Step 2: Update `useShopDirectory.ts`, `ShopDirectoryGrid.tsx`, `ShopCatalog.tsx`, `StoreHero.tsx`, `MarketDemo.tsx`, and `landing.ts`**
- [ ] **Step 3: Run targeted Vitest suites and `npm run typecheck`**

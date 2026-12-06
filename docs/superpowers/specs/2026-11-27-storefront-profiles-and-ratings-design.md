# Storefront Profiles, Categories, Ratings & Area Cleanup

## Intent and Goals

- Enrich every storefront in the system (the 13 restaurants plus the retained `erthehe` storefront) with complete food categories (`category_codes`), review ratings (`average_rating` and `review_count`), contact phone (`contact_phone`), opening hours (`opening_hours`), and clean pickup instructions (`pickup_instructions`).
- Remove remaining `"ตลาดสี่ซอย"` and area/zone references (`"ในซอยกระทะ"`, `"ในซอยเตาถ่าน"`, `"ในซอยขนม"`, `"ในซอยรุ่งเช้า"`, and area-based step copy in landing i18n / `MarketDemo.tsx`).
- Non-goals: Do not insert synthetic POS sales or completed `online_orders` records into PostgreSQL, and do not add a new database schema migration.

## Approaches Considered

1. **Storefront profile enrichment in the web storefront layer (Selected):** Define canonical per-store metadata and rating profiles in `apps/web/src/features/storefront/storefront-profiles.ts` and merge them into `useShopDirectory`, `ShopDirectoryGrid`, `ShopCatalog`, and `StoreHero` (`StoreInfoPanel` / `StoreReviewsPanel`). Preserve any real database ratings when `review_count > 0`, and strip deprecated area/soi phrases from pickup instructions.
2. **Database migration for baseline ratings on `storefronts` (Rejected):** Requires schema migration 56 and alters `storefront_directory()` SQL and schema version checks.
3. **Synthetic completed POS orders and `storefront_ratings` rows (Rejected):** Pollutes POS sales, receipts, and financial shift reports with fake transactions.

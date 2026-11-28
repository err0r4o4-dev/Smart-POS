# Restaurant Menu Options Implementation Plan

**Goal:** Restaurant owners configure options per menu item. Customers pick available options before adding an item, and the order keeps the choices and confirmed price for staff.

**Architecture:** Reuse the restaurant option tables, menu revision, authorization and price validation. Keep one row per variant in stock and checkout and store each requested configuration as an immutable snapshot. Post one sale item per configuration at its exact paid price so returns and exchange credit can use the existing sale item ID and quantity rules.

1. Add Owner and MFA protected GET/PUT endpoints for the menu item and an editor on its catalog detail. Test input rejection, stale edits and permission boundaries; keep API contracts synchronized.
2. Expose saleable groups for the published menu item. Render required and optional groups in the existing dialog, update the estimate, and keep cart lines distinct by normalized selection. Test no-option orders, required options and duplicate/reordered choices.
3. Validate and price choices on quote and order creation. Snapshot names, prices and quantities while keeping the existing stock key. Check aggregate bounds, stale quotes, exact prepaid settlement and historical data. Show the snapshot in customer tracking and staff order details.
4. Verify on an isolated database, check desktop and narrow touch layouts, and obtain independent review before rollout. On rollback disable new selections and retain order snapshots and their settlement support. A down migration must refuse to erase submitted option history.
5. For paid menu orders with toppings, persist the configuration identity, labels and effective unit price on each sale item. Keep the prior constraints for unconfigured sales and compare completed orders with summarized sale quantities. Verify plain and topped partial returns, exchange credit, existing prepaid settlement, and migration rollback on isolated data.

# SmartPOS Untitled UI verification

Scope: phases 1, 2, 3, and 5 of the approved design. Phases 4 and 6 are
excluded. Preserve the routes and appearance of those screens. Live API,
provider actions, and the setup 503 are deferred.

| Phase | Router entry and rendered template | Browser evidence |
| --- | --- | --- |
| 1 | `/menu`, `/menu/categories`, `/menu/units`, `/menu/:id`, `/menu/new`, `/menu/:id/edit` | `menu-layout.spec.ts`: seven widths including 389/390 px, numbered records, status filtering, and detail recovery. |
| 2 | `/workspace` to `/dashboard`; `/sales`, `/sales/:id`, `/receipts`, `/refunds`, `/refunds/:code` | `record-tables.spec.ts`: populated views, readable amounts, and 125% text at 360 px. |
| 2 | `/pos` alias to `/orders`, then `/orders/:orderId` | `warm-gold-theme.spec.ts`: redirect, status dropdown, empty filtered results, order detail, and 125% text at 360 px. The staff POS recovery screens are excluded. |
| 3 | `/setup` | `restaurant-setup-readiness.spec.ts`: server readiness, disabled activation, keyboard refresh, focus when returning to payment, and 125% text at 360 px. |
| 3 | `/settings`, `/settings/tables`, `/settings/storefront`, `/settings/payments` via `/manage/settings/storefront/payments` | `warm-gold-theme.spec.ts`: rendered headings, payment status and recovery control, and 125% text at 360 px. |
| 5 | `/`, `/faq`, `/table/:restaurantId`, `/shop` via `/areas` and `/areas/:areaId`, `/shop/:slug`, `/shop/:slug/cart`, `/shop/:slug/checkout`, `/shop/:slug/orders/:orderId` via `/shop/:slug/track/:orderId` | `landing.spec.ts`: shop and cart with a long Thai item name; quote and checkout review without submission; QR table fallback and populated catalog, tracking, keyboard entry, and 125% text at 360 px. |

Historical run: Microsoft Edge on Windows used viewport emulation, with 360, 390, 768 and
1280 px as the main widths. Browser output: `test-results/ui-in-scope` (13
passes followed by the checkout selector correction), `test-results/ui-customer-route-variants`
(4 passes), and `test-results/ui-access` (14 passes). These are disjoint
passing scenario counts; the checkout rerun supersedes the four earlier
failures caused by selecting an item in the hidden cart. Web typecheck, ESLint
with warnings, and the production frontend build also passed.

Closeout rerun (December 4, 2026): 32 targeted Playwright scenarios passed
on the integrated worktree, including all four customer widths after the
parallel storefront changes. The tests used Edge viewport emulation and a
dedicated local Vite server with mock API responses. The checkout scenarios
stopped at order review. Screenshots are in `test-results/ui-closeout-current`;
the HTML report is in `test-results/ui-closeout-html`.

Five focused Vitest suites passed (144 tests): catalog, landing, online
orders, cart, and tracking. `npm run typecheck`, `npm run lint` (0 errors,
16 warnings), and `npm run build` also passed.

Still open: matching before/after images for each template and coverage of
all relevant UI states. Independent review is blocked: the available agent
tool shares workspace and tool access and cannot restrict the reviewer to
the authorized, redacted evidence. Browser results do not verify real
devices, live payments, backend authorization, or the deferred setup 503.

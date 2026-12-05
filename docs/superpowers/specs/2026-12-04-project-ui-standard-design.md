# Untitled UI standard for SmartPOS web pages

## Outcome and boundaries

Use Untitled UI as the visual reference for the four in-scope groups of SmartPOS web
screens listed below. Preserve VELOPOS yellow, local Inter and Noto Sans
Thai, and Lucide. Choose layouts by the user's task and keep operational
screens compact. Keep existing routes, access rules, API calls, and business
behavior. Use existing React and CSS primitives; no new library is needed.
Real API checks and the restaurant setup 503 remain deferred.

Phase 4 (staff kitchen queue, POS recovery and linked orders, held carts,
staff checkout, and all shift screens) is excluded. Keep those screens and
routes as they are. Customer checkout and store payment settings stay in scope.

Sign-in, registration, email verification, password recovery, account,
security, help, and system pages (403/404 and legacy error screens) are out
of scope. Keep their appearance unchanged when updating shared styles.

## What in-scope screens share

- Keep runtime values in `apps/web/src/styles/tokens.css`. Use the small
  internal page title at 30/38 px on desktop and 24/32 px on mobile; use
  14/20 px for compact controls and table content, and 12/18 px for secondary
  metadata. Use a readable body size for longer copy and explicit larger
  variants for public marketing. Check Thai wrapping rather than reducing size.
- Reuse shared buttons, form fields, dropdowns, status labels, page headings,
  and feedback. Give each task area a clear primary action. Keep labels and
  guidance needed to finish the task; omit repeated descriptions and decorative
  badges. Touch controls should offer a 44 px target.
- Keep one source for common values, with separate CSS for distinct layouts.
  Migrate feature by feature; delete a legacy style only after checking its
  remaining consumers. Keep each group separately reviewable so it can be
  rolled back without discarding another group's work.

## Rollout and route inventory

Use `apps/web/src/app/router.tsx` as the source of truth. Before the first
implementation, reconcile this inventory with the router and record each
in-scope rendered route, shared template, and redirect target in the
verification matrix. Verify in-scope aliases and redirects at their destination.

| Order | Pages | Pattern |
| --- | --- | --- |
| 1 | Menu list, categories, units, menu details, add and edit | Menu as the reference for Filter bar and tables; keep status dropdown, search and row numbering. Details and editors use clear sections and actions. |
| 2 | Workspace entry, dashboard, orders and order details, sales and sale details, receipts, refunds and refund details | Shared management shell. Use tables for records, filters where useful, and summary/detail layouts for individual records. |
| 3 | Restaurant setup, settings, tables and QR management, storefront settings, payment settings | Group fields by task. Keep labels, validation and recovery near the affected input. |
| 4 | Staff operations | Skipped. Keep the existing appearance and behavior. |
| 5 | Landing, FAQ, table QR, shop directory and shop, cart, checkout, tracking | Use public page layouts and product cards for discovery, and focused layouts for payment and tracking. |

## Acceptance and verification

- Compare before and after views of each in-scope template. Check each
  in-scope rendered route or documented variant, including routes outside the sidebar.
  Use 360, 390, 768, and 1280 px as representative widths, then add relevant
  project breakpoints. Check narrow layouts, 125% text zoom, long Thai labels,
  keyboard and focus, and responsive navigation. Keep amounts visible when
  hiding THB under 390 px on the menu.
- Exercise relevant loading, empty, error, retry, validation, and denied
  states with isolated mock API fixtures. Keep real data and live auth/payment
  actions outside the test. Use focused frontend tests, typecheck, lint,
  build, and targeted Playwright scenarios.
- A route counts as migrated only after its own checks pass. Record browser,
  viewport, whether mobile was emulated, and any blocked checks. This is a
  large UI change and requires independent review before completion.

# Complete route inventory

## Current VELOPOS route disposition

`apps/web/src/app/router.tsx` defines mounted web pages; the composed Go router
defines mounted API operations. The 116 entries in `packages/contracts/routes.json`
include historical and planned web routes. The count does not describe the
number of mounted pages. The table below supersedes conflicting older phase
descriptions for the affected journeys.

| Journey | Disposition | Current surface and boundary |
| --- | --- | --- |
| Customer storefront | Active | `/shop`, `/shop/:slug`, `/shop/:slug/cart`, `/shop/:slug/checkout`; private tracking is `/shop/:slug/orders/:orderId` and requires the order access token. |
| Table QR | Active | `/table/:restaurantId` reads the QR token from the fragment and sends it in the body of `POST /api/v1/storefronts/table-qr/resolve`. A current code opens the same catalog component as `/shop/:slug` with the resolved restaurant's menu and table label. Selections are kept for the current scan and can be shown to staff. The page does not submit an order or publish the store in the directory. |
| Older tracking links | Compatibility redirect | `/shop/:slug/track/:orderId` forwards to the canonical order page and preserves the search and fragment. It does not bypass order access checks. |
| Account security | Active | `/security` requires a session and works outside restaurant context. Recovery-code TOTP replacement is wired; manual privileged recovery remains pending. |
| Owner operations | Active | `/dashboard`, `/orders`, `/orders/:orderId`, `/kitchen`, `/settings` and `/settings/storefront` are mounted under session and organization gates. Order and kitchen pages require `online_orders.read`. |
| Owner payment diagnostics | Active and compatibility redirect | `/settings/payments` is the canonical sandbox page behind the management and `storefront.manage` gates. `/manage/settings/storefront/payments` redirects to it. This is not merchant-direct PromptPay. |
| Purchasing and POS return bookmarks | Retired web pages; retained API | `/suppliers`, `/purchasing/orders` and its tested new/detail bookmarks, `/shelves`, `/pos/returns` and `/pos/exchanges` show the not-found page. The retained organization-scoped Purchasing and Returns APIs still enforce live Owner MFA and operation-specific authorization. The route inventory retains historical entries. |
| Older sales links | Deprecated presentation | `/sales/voids` and `/sales/refunds`, including descendants, render the system page. The current authorized refunds page is `/refunds`. This does not remove retained Go services or records. |
| Staff and ingredient routes | Retired | `/work`, employee and role pages, and recipe, quick-stock and forecast pages do not enter a workspace. The retired organization member, role, invitation and restaurant quick-stock API paths are not mounted. |
| Platform Admin | Planned workspace | The audited server command is the current provisioning path. No platform Admin web workspace or self-service grant route is mounted. |

Current Owner screens and retained POS/API compatibility do not establish the
future T3/T4/T6 capabilities. See [T4.4](../../specs/velopos-migration/tasks.md#t4-4)
for verification and cutover limits.

## Owner-only transition (2026-11-05)

The approved change retires `/work`, `/employees`, `/employees/:id` and
`/roles` and restricts backoffice access to active OWNER memberships. Account
and login routes and `/shop` ordering remain. The contract inventory has 117
routes after removing those three implemented employee and role entries. The
employees module retains `/approvals` and `/audit-logs` as planned, unregistered
routes. Main reports the contract check passed; overall acceptance remains open
in `TODO.md`.

Online-flow status (2026-10-12): **PARTIAL / PAUSED by the user**. The inventory remains17 modules/114 page routes; this refresh adds no routes or API contracts. Internal payment/webhook/refund services have no customer HTTP registration/runtime forwarding. Delivery snapshots do not imply a shipped/returned order UI or verified financial reporting. See [current capability boundary](payment-sandbox.md#current-online-flow-status-2026-10-12).

Canonical source: packages/contracts/routes.json. Earlier phase counts below are historical. Static routes are ranked before dynamic routes by React Router. Only ready pages are registered. A shell is not a completed business feature.

Identity and organization routes originated in Phases 1A and 1B. The approved transition requires an authenticated active OWNER membership for backoffice routes, with server-side tenant and permission checks. Invitation acceptance is being retired. See [organization architecture](organization.md).

`GET /api/v1/organizations/store-status` supplies the signed-in merchant navigation hint before MFA. It returns only two booleans for the verified account and configured store scope. Private organization lists, context, and creation require MFA, except for a pre-launch restaurant draft: an Owner can create a restaurant and save `/setup` details with a verified primary session while setup is not completed and no Stripe account, sale, or online order exists. Connecting Stripe and completing setup (opening the store) always require MFA, and so does every operation once the store has launched.

The nine Products routes are Phase 1C inventory entries. Catalog records are organization-scoped and shared across branches. Mutation-specific permissions are enforced separately from read access; the owner-only transition supersedes historical staff grants. See [catalog architecture](catalog.md).

Phase5.1 registers two Returns routes;5.2 two Exchange/Void;5.3 five Pricing;5.4 three Customer;5.5 two Loyalty;5.6 four Quality routes. Phase0–4 and Phase5.1–5.7 COMPLETED (Local); Phase5 overall COMPLETED (Local); Phase6–7 NOT STARTED; Phase6 NOT READY; Production Ready NO. The historical Phase5 checkpoint counted16 modules/106 routes; storefront and its management-only Stripe sandbox diagnostic bring the current inventory to17 modules/114 routes. Sandbox diagnostics do not implement customer online payment or fulfillment. See [Quality](quality.md), [sandbox](payment-sandbox.md) and [final acceptance](../development/phase57-verification.md).

Storefront adds seven logical routes; backoffice routes use the management workspace prefix under the approved transition. See [storefront flow](storefront.md). This extension does not claim online payment or Phase6 readiness.

| Module | Route | Status | Phase | Access target |
| --- | --- | --- | --- | --- |
| Storefront | `/shop` | Implemented; published-store directory | 5 | public |
| Storefront | `/shop/:slug` | Implemented; selectively published catalog | 5 | public |
| Storefront | `/shop/:slug/cart` | Implemented; guest pickup order | 5 | public + Origin + rate limit |
| Storefront | `/shop/:slug/track/:orderId` | Implemented; private tracking fragment | 5 | matching access token |
| Storefront | `/settings/storefront` | Implemented under `/manage` | 5 | OWNER + storefront.manage |
| Storefront | `/online-orders` | Implemented under `/manage`; `/work` retirement in progress | 5 | session + tenant + branch + online_orders.read |
| Storefront | `/online-orders/:orderId` | Implemented; backoffice workflow / POS entry | 5 | online_orders.read; mutations separately gated |
| Authentication | `/login` | Implemented Phase 1A | 1 | public Origin-validated entry |
| Authentication | `/register` | Implemented Phase 1A | 1 | public Origin-validated entry |
| Authentication | `/verify-email` | Email confirmation and resend; no automatic login | 1 | public; session refresh for signed-in users |
| Authentication | `/forgot-password` | Implemented Phase 1A | 1 | public Origin-validated entry |
| Authentication | `/reset-password` | Implemented Phase 1A | 1 | public token + Origin-validated entry |
| Authentication | `/security` | MFA enrollment/challenge and one-time recovery-code display; mandatory authority gates pending | 1 | verified session; independent of organization context |
| Authentication | `/setup` | Implemented Phase 1B | 1 | session; no existing tenant required for creation |
| Authentication | `/account` | Implemented Phase 1A | 1 | session |
| Dashboard | `/dashboard` | Foundation shell (business dashboard planned) | 3 | session + tenant + branch permission |
| Dashboard | `/tasks` | Planned (not registered) | 3 | session + tenant + branch permission |
| Dashboard | `/notifications` | Planned (not registered) | 3 | session + tenant + branch permission |
| Counter POS bookmark | `/pos` | Redirects to `/orders` | 3 | session + tenant + `online_orders.read` |
| Existing cart recovery | `/pos/recovery` | Active | 3 | session + tenant + `pos.access`; API checks ownership and branch |
| Legacy unpaid pickup recovery | `/pos/recovery/online-order/:orderId` | Active | 3 | POS access and online order permissions; API checks applicable order, branch and ownership |
| POS | `/pos/held-carts` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| POS | `/pos/checkout` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| POS | `/pos/returns` | Implemented Phase 5.1 (Local) | 5 | session + tenant + branch + returns.read; actions reauthorize |
| POS | `/pos/exchanges` | Implemented Phase 5.2 (Local) | 5 | session + tenant + branch + exchange.read; actions reauthorize |
| POS | `/pos/register/open` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| POS | `/pos/register/close` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| POS | `/pos/register/history` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| POS | `/pos/shifts` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| Sales | `/sales` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| Sales | `/sales/:id` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| Sales | `/sales/refunds` | Implemented Phase 5.1 (Local) | 5 | session + tenant + branch + refunds.read; settlement restricted |
| Sales | `/sales/voids` | Implemented Phase 5.2 (Local) | 5 | session + tenant + branch + sales.void.read; approval/completion restricted |
| Sales | `/receipts` | Implemented (Phase 3) | 3 | session + tenant + branch permission |
| Sales | `/sales/tax-documents` | Planned (not registered) | 3 | session + tenant + branch permission |
| Products | `/products` | Implemented Phase 1C | 1 | session + tenant + catalog.read |
| Products | `/products/new` | Implemented Phase 1C | 1 | session + tenant + catalog.create |
| Products | `/products/:id` | Implemented Phase 1C | 1 | session + tenant + catalog.read |
| Products | `/products/:id/edit` | Implemented Phase 1C | 1 | session + tenant + catalog.update; archive separately gated |
| Products | `/products/import` | Implemented Phase 1C | 1 | session + tenant + catalog.import |
| Products | `/products/labels` | Implemented Phase 1C | 1 | session + tenant + catalog.labels.print |
| Products | `/categories` | Implemented Phase 1C | 1 | catalog.read; changes require catalog.category.manage |
| Products | `/brands` | Implemented Phase 1C | 1 | catalog.read; changes require catalog.brand.manage |
| Products | `/units` | Implemented Phase 1C | 1 | catalog.read; changes require catalog.unit.manage |
| Inventory | `/inventory` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/balances` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/locations` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/movements` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/adjustments` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/counts` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/counts/:id` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/transfers` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/transfers/:id` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/reorder-points` | Implemented Phase 2 | 2 | session + tenant + branch permission |
| Inventory | `/inventory/valuation` | Planned (not registered) | 2 | session + tenant + branch permission |
| Shelves | `/shelves` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Shelves | `/shelves/new` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Shelves | `/shelves/:id` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Shelves | `/shelves/layout` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Shelves | `/shelves/replenishments` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Shelves | `/shelves/counts` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Shelves | `/shelves/discrepancies` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/suppliers` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/suppliers/:id` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/purchasing/orders` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/purchasing/orders/new` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/purchasing/orders/:id` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/purchasing/receipts` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/purchasing/returns` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Purchasing | `/purchasing/suggestions` | Implemented Phase 4 (Local) | 4 | session + tenant + branch permission |
| Pricing & Promotions | `/pricing` | Implemented Phase 5.3 (Local) | 5 | session + tenant + pricing.read; API branch scope and mutations reauthorize |
| Pricing & Promotions | `/pricing/lists` | Implemented Phase 5.3 (Local) | 5 | session + tenant + pricing.read; API branch scope and mutations reauthorize |
| Pricing & Promotions | `/promotions` | Implemented Phase 5.3 (Local) | 5 | session + tenant + promotions.read; API branch scope and mutations reauthorize |
| Pricing & Promotions | `/promotions/:id` | Implemented Phase 5.3 (Local) | 5 | session + tenant + promotions.read; API branch scope and mutations reauthorize |
| Pricing & Promotions | `/discount-approvals` | Implemented Phase 5.3 (Local) | 5 | session + tenant + discount.read; API branch scope and mutations reauthorize |
| Customers | `/customers` | Implemented Phase 5.4 | 5 | session + tenant + customers.read; active branch authorization; mutations reauthorize |
| Customers | `/customers/:id` | Implemented Phase 5.4 | 5 | session + tenant + customers.read; history additionally requires customers.history.read |
| Customers | `/customers/groups` | Implemented Phase 5.4 | 5 | session + tenant + customers.groups.read; mutations require customers.groups.manage |
| Customers | `/loyalty` | Implemented Phase 5.5 (Local) | 5 | session + tenant + loyalty.read; mutations reauthorize |
| Customers | `/loyalty/history` | Implemented Phase 5.5 (Local) | 5 | session + tenant + branch + loyalty.read |
| Quality & Expiry | `/inventory/batches` | Implemented Phase 5.6 (Local) | 5 | session + tenant + branch + quality.read; mutations separately authorized |
| Quality & Expiry | `/inventory/expiry` | Implemented Phase 5.6 (Local) | 5 | session + tenant + branch + quality.read; mutations separately authorized |
| Quality & Expiry | `/inventory/write-offs` | Implemented Phase 5.6 (Local) | 5 | session + tenant + branch + quality.read; mutations separately authorized |
| Quality & Expiry | `/inventory/recalls` | Implemented Phase 5.6 (Local) | 5 | session + tenant + branch + quality.read; mutations separately authorized |
| AI Intelligence | `/ai/overview` | Planned (not registered) | 6 | session + tenant + branch permission |
| AI Intelligence | `/ai/forecast` | Planned (not registered) | 6 | session + tenant + branch permission |
| AI Intelligence | `/ai/reorder` | Planned (not registered) | 6 | session + tenant + branch permission |
| AI Intelligence | `/ai/shelf` | Planned (not registered) | 6 | session + tenant + branch permission |
| AI Intelligence | `/ai/anomalies` | Planned (not registered) | 6 | session + tenant + branch permission |
| AI Intelligence | `/ai/explanations` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports/sales` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports/profit` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports/inventory` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports/shelves` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports/employees` | Planned (not registered) | 6 | session + tenant + branch permission |
| Reports | `/reports/export` | Planned (not registered) | 6 | session + tenant + branch permission |
| Employees & Permissions | `/approvals` | Planned (not registered) | 1 | session + tenant + branch permission |
| Employees & Permissions | `/audit-logs` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings/store` | Implemented Phase 1B | 1 | session + tenant + organization.read; Owner writes |
| Settings | `/settings/payments` | Planned (not registered) | 1 | session + tenant + branch permission |
| Storefront | `/settings/storefront/payments` | Implemented sandbox diagnostic only | 5 | management + session + tenant + storefront.manage; canonical `/manage/settings/storefront/payments`; no customer payment or stock effects |
| Settings | `/settings/tax` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings/receipts` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings/hardware` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings/notifications` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings/integrations` | Planned (not registered) | 1 | session + tenant + branch permission |
| Settings | `/settings/backup` | Planned (not registered) | 1 | session + tenant + branch permission |
| Help & System | `/help` | Implemented presentation | 0 | public system |
| Help & System | `/support` | Planned (not registered) | 0 | public system |
| Help & System | `/403` | Implemented presentation | 0 | public system |
| Help & System | `/404` | Implemented presentation | 0 | public system |

Additional Phase 0 routes outside the 106 business inventory: / redirects to /dashboard; /preview/pos and /preview/auth are explicitly non-functional presentations. Unmatched paths render 404. Navigation includes implemented tenant modules and ready presentations only. Tenant business routes additionally require real sessions and backend membership/branch authorization.

## Inventory access and deferred valuation

Ten Phase 2 Inventory routes above are implemented; /inventory/valuation stays Planned because no accounting costing method exists. Read pages require inventory.read, movement history additionally requires inventory.audit.read at the API, and each mutation checks its own inventory permission. Lists/details/actions are branch-scoped; destination transfer participants can inspect that transfer without reading arbitrary source balances. The owner-only transition supersedes historical Manager access. There is no fake inventory data or business dashboard/checkout implementation.

## Restaurant Routes

- `/settings/tables` - Active Owner management for restaurant dining tables after setup, without selecting a branch. New and replacement QR images are downloadable after issuance.
- `/restaurant/tables` - Implemented table metadata only; dine-in QR ordering and customer token consumer are not enabled
- `/restaurant/queue` - Implemented authenticated staff/management queue for live paid online orders; uses per-business-period queue sequence, no public board token
- `/restaurant/settings` - Implemented branch closing-time and timezone settings with half-open daily reporting window; never resets stock

Ingredient management, recipes, quick stock and ingredient forecasting are retired
from active web routes and restaurant APIs. Historical stock and recipe records
remain for existing transaction recovery; their retention is not an active UI.

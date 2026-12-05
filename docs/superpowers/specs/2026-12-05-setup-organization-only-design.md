# Restaurant setup is organization-only

Date: 2026-12-05. Status: approved by the owner ("อนุมัติ ลงมือแก้เลย").

## Intent and why

The Stripe Connect test run was blocked because the setup page never showed
"เชื่อมบัญชี Stripe". The web auto-selects the first branch. The branch-level
setup API (`readSetupState`) does not return `payment_account`, so the Stripe
panel had no data to render. The payout account belongs to the restaurant
(organization), and the product decision (VLP-031, B01) is one restaurant per
organization with no multi-branch structure.

This is stage 1 of removing branches (owner chose "ทาง 1": staged removal,
finish the Stripe test first). All data is test data and may be discarded.

## Goals

- The setup page always reads and saves at organization level. It never
  sends `branch_id`, so every step, including payments and the Stripe panel,
  uses the organization setup API, which returns `payment_account`.
- The "เชื่อมบัญชี Stripe" button shows whenever a restaurant has not
  connected Stripe, whether or not the tenant has a selected branch.

## Non-goals

- No database change. Branch rows, columns, POS, stock, orders, queue and
  staff stay as they are (stage 2).
- No new branch-level API behaviour (no adding `payment_account` to the
  branch read: that code is due for removal).

## Anti-goals

- Tests must not invent API fields. Fixtures follow what the real API returns
  for each request shape.

## Approaches

1. **Setup always organization-level (chosen).** Small, matches the target
   end state, reuses the organization setup API and tests that already exist.
2. Add `payment_account` to the branch setup read. Rejected: adds code to the
   branch path that stage 2 removes.
3. Hide only the branch selector. Rejected: the tenant would still auto-select
   a branch, and the setup page would keep using the branch API.

## Decided how

- In `ScopedSetupPage`, setup `branchID` is always empty. The dining-tables
  flow already passed an empty branch. Stripe scope is the organization.
- Existing branch-scoped setup tests are updated to the organization-level
  contract. A new test proves a tenant with a selected branch still gets
  organization requests and the Stripe button, using a fixture where the
  branch-level response has no `payment_account` (as the real API does).
- Verified in the isolated acceptance stack with a synthetic owner before the
  owner retries.

## Left to the builder

Exact test wording; whether the completion redirect still goes to the
dashboard. Default: keep the organization behaviour (settings).

## Effect on the owner's test restaurant

Its earlier setup saves were branch-level, so the restaurant restarts setup
at "ร้านและบริการ" once. Test data only.

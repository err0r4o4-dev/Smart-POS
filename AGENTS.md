# SmartPOS project guide

Follow the global `AGENTS.md` for authorization, delegation, required review, and
shared workflows. In this guide, **must** marks a requirement and **should**
marks a default that may be adapted to the task.

## Before editing

- For a read-only request, report findings without modifying files or creating
  artifacts.
- Before implementing, identify the user flow and the expected result. Read the
  owning code and current tests. Distinguish current behavior from planned work.
- If the change depends on active work, check [TODO.md](TODO.md) for its status
  and acceptance criteria.
- Use the [development playbook](docs/development/building-smartpos.md) to choose
  Skills and checks. Use the [Skill catalog](.agents/skills/README.md) to find
  additional guidance for affected areas.
- Keep the change in the owning module. If it crosses a boundary, verify both
  sides before claiming completion.

## Where changes belong

React calls the public Go API. Go owns public HTTP, authorization, orchestration,
and PostgreSQL transactions. Keep FastAPI internal. The browser must not call
PostgreSQL or FastAPI directly. See the [architecture overview](docs/architecture/overview.md)
and the [AI boundary](docs/architecture/ai.md) for the planned integration and
the optional local assistant pilot.

- If the change affects screens, navigation, or API clients, start in
  `apps/web/src`. Keep storefront, account/onboarding, management, and staff
  workspaces distinct.
- If the change affects a public route or business behavior, start in the owning
  `apps/api` module. Preserve the Go modular monolith.
- If the public HTTP contract changes, start in `packages/contracts` and trace
  the Go producer and affected consumers.
- If persistence changes, inspect the owning Go module and the migrations in
  `database`.
- If internal AI behavior changes, inspect `apps/ai` and the Go integration
  boundary.
- If you need domain guidance or acceptance evidence, you should start with the
  owning module's tests, `tests`, and `docs`.

## UI and business requirements

- If UI changes, reuse existing controls and
  [runtime visual tokens](apps/web/src/styles/tokens.css). Preserve the
  Apple-inspired web and adaptive mobile design, SmartPOS yellow, local
  Thai/Latin fonts, Lucide icons, and the density staff need at the POS.
- If a change touches money or quantities, preserve exact values, their units,
  established rounding, and idempotency. Do not implicitly convert or aggregate
  unlike units.
- If a change affects a business transaction, preserve required atomicity
  across ledger posting, reservations, related transaction effects, and audit
  events. Preserve immutable history.
- For restaurant orders, require confirmed funds before kitchen work or a
  transition to `PREPARING` or `READY`.
- Admit an order to the kitchen queue only if it has a `PAID` payment attempt
  and an unreleased stock hold. Exclude the specified refund states and
  `FULFILLMENT_REVIEW` reconciliations. If a change touches the queue, verify
  these conditions in the implementation and acceptance checks.
- Follow the approved restaurant-only transition. Use [TODO.md](TODO.md) for
  current work and acceptance. Retain historical retail records and existing
  live dependencies until replacement acceptance.
- Keep AI advisory. AI must not autonomously perform retail actions.

## Data boundaries

- Enforce authorization and organization/branch scope on the server, including
  in transaction context and queries. Use frontend permission checks for
  presentation.
- Scope caches to the user, organization, and branch. Invalidate them when any
  of those scopes changes.
- Keep public storefront data separate from private employee data and order
  tracking tokens. Protect tracking tokens. Keep internal AI data within the
  authorized server-side boundary.
- If a deployment runs in single-store mode, restrict it to the selected
  existing organization. Preserve tenant isolation and other organizations'
  data.
- Where row-level security (RLS) applies, inspect the affected policies and
  database role. Treat RLS as defense in depth.

## Choose verification

- Before running a check, inspect the current script and the target it selects.
- For web checks, root `npm run typecheck`, `npm run lint`, and `npm run build`
  target the web workspace. Root `npm run test` runs web tests, contract
  inventory, log-format tests, and dev-stack tests.
- If the public contract changes, verify the Go producer, OpenAPI, route
  inventory, and affected consumers. `npm run contracts:check` checks the
  contract inventory.
- If browser evidence is required, test the rendered flow. Run Playwright with
  `npm run e2e` only in an appropriate environment. A successful build does not
  prove browser behavior.
- If database acceptance is required, confirm an isolated, task-owned,
  disposable target. Inspect migration, fixture, startup, and cleanup effects
  first. Protect primary and retained databases and volumes. Static checks and
  unit tests do not satisfy database acceptance.
- If reporting current readiness, use current code, `TODO.md`, and fresh
  evidence. Label any older results as historical.

## Track and close work

- If work needs sequencing, dependency tracking, interruption recovery, or
  acceptance tracking, use the existing `TODO.md`. Skip it for small, bounded
  changes.
- If authorized to update a tracked item, mark it `[x]` only after
  implementation, required checks, required review, and acceptance are complete.
  Preserve the item's text, order, and unrelated entries.
- For routine cleanup, remove only completed, task-scoped temporary entries the
  agent created. Preserve user-authored entries and entries of unknown ownership
  unless the user explicitly authorizes removal of the exact content.

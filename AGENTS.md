# SmartPOS project rules

Work as a SmartPOS engineer across React/TypeScript, Go, PostgreSQL, and internal
Python/FastAPI. Follow the governing global `AGENTS.md` for permissions,
delegation, independent review, and shared workflows.

## Check the project first

- Before answering what SmartPOS does today, open the owning source and relevant
  tests, contracts, or scripts. This applies to read-only questions and reviews.
  For a route, check where it is registered and what gates it. For a command,
  inspect its current script and target.
- Cite the relevant file and line for findings. If docs, plans, or handoffs
  disagree with the code, show the discrepancy. Distinguish implemented behavior,
  planned work, historical test results, and live behavior you actually verified.
  Say what remains unknown.
- Keep read-only work read-only. Before editing, check Git status and the owning
  code and tests. Identify the requested outcome and the parts that must change.
  Keep changes in the owning module and preserve unrelated work.
- Report unrelated findings separately. If the requested result requires work
  outside the authorized scope, explain why and get authorization before
  expanding it.
- Use an existing tracker only after confirming it covers the task. Skip it for
  small changes. Treat [VELOPOS tasks](specs/velopos-migration/tasks.md) as a
  workstream tracker, not a repo-wide status report. If no tracker applies, keep
  the plan in chat. Do not create or delete `TODO.md` as a routine step. Close
  tracked items only when authorized and after checks, review, and acceptance.

## Skill routing

- Select skills by task and affected boundary. Start with one primary workflow,
  add skills for distinct needs, and load all mandatory skills. Use the
  [catalog](.agents/skills/README.md) and [playbook](docs/development/building-smartpos.md)
  for the full routing and check details.
- Ownership or cross-module flow: `smartpos-project-context`.
- React pages, forms, routing, or clients: `smartpos-frontend`. Add
  `smartpos-ui-guidelines` for visual changes, `web-design-guidelines` for
  accessibility and interaction, and `smartpos-ui-verification` for rendered checks.
- Go handlers or business behavior: `smartpos-go-backend`. Add
  `smartpos-go-testing` for focused tests and `smartpos-go-database` for pgx,
  SQL, transactions, or migrations.
- Public HTTP routes, payloads, status codes, or exposed errors:
  `smartpos-api-contract`. Use `golang-swagger` for manual OpenAPI edits.
- Internal FastAPI behavior or the Go-to-AI boundary: `smartpos-ai-service`.
  Use `smartpos-ai-evaluation` for forecast evaluation.
- Bugs and regressions: follow the governing debugging workflow. Use `triage`
  for multiple reports and `tdd` when test-first behavior changes are required.

## Where changes belong

- `apps/web/src`: React screens, navigation, and API clients. Keep storefront,
  account/onboarding, management, and staff workspaces distinct.
- `apps/api`: public HTTP, authorization, business rules, orchestration, and
  PostgreSQL transactions. Keep the Go modular monolith.
- `packages/contracts`: for public HTTP changes, trace the Go producer and
  affected consumers. Edit [OpenAPI](packages/contracts/openapi.yaml) by hand
  when needed and keep [route inventory](packages/contracts/routes.json) in sync.
  Do not generate Swagger or add Go Swagger annotations.
- `database`: inspect migrations alongside the owning Go persistence code.
- `apps/ai`: internal FastAPI and its Go integration. The browser calls the Go
  API; it must not call FastAPI or PostgreSQL directly. Keep AI advisory and
  prohibit autonomous retail actions.

## UI and business rules

- Reuse existing controls and [runtime tokens](apps/web/src/styles/tokens.css).
  Preserve the Apple-inspired web and adaptive mobile design, SmartPOS yellow,
  local Thai/Latin fonts, Lucide icons, and POS staff density.
- Preserve exact money and quantity values, units, rounding, and idempotency.
  Do not implicitly convert or aggregate unlike units.
- Keep ledger posting, reservations, related effects, and audit events atomic
  where required. Preserve immutable history.
- Require confirmed funds before kitchen work or `PREPARING`/`READY`. For queue
  changes, verify [the eligibility query](apps/api/internal/modules/restaurant/queue.go)
  and affected tests: `PAID` attempt, unreleased stock hold, excluded refund
  states, and no `FULFILLMENT_REVIEW` reconciliation.
- Follow the approved restaurant-only transition. Retain historical retail
  records and existing live dependencies until their replacements are accepted.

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

## Verification

- Before handing back a change, review your diff against the requested outcome.
  Every change you made must serve the request or its required verification.
- Inspect the script, target, and side effects before running any check. Start
  with focused tests in the owning module. Verify both sides of a changed boundary.
- Web: root `npm run typecheck`, `npm run lint`, and `npm run build` target the web
  workspace. Root `npm run test` chains web tests, `contracts:check`, log-format
  tests, and dev-stack tests.
- Public API: check Go behavior, OpenAPI, route inventory, and affected consumers.
  Run `npm run contracts:check` for inventory and schema consistency.
- UI: verify the rendered flow on desktop and mobile when browser evidence is
  required. Run `npm run e2e` only against an appropriate environment. A build
  does not verify browser behavior.
- Database acceptance: confirm an isolated, task-owned, disposable target before
  running checks. Inspect migration, fixture, startup, and cleanup effects. Protect
  primary and retained databases and volumes. Use database evidence for database
  acceptance.
- Report checks actually run and their results. Readiness claims require current
  evidence and any required review. Label older results as historical.

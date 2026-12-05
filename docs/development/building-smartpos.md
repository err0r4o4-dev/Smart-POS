# Building changes in SmartPOS

Read the [project guide](../../AGENTS.md) for ownership, business rules, and
verification requirements. Use Skills as working manuals for the parts of the
change they cover. Authorization and required review come from the governing
instructions and the task scope.

## Select a workflow

1. Describe the expected result as a before/after example or an acceptance check.
2. If ownership is unclear, use
   [smartpos-project-context](../../.agents/skills/smartpos-project-context/SKILL.md)
   to trace the affected flow. If ownership is clear, start in the owning module.
3. Choose the most specific relevant workflow from the
   [Skill catalog](../../.agents/skills/README.md). Read its `SKILL.md` and the
   references that apply to the current task.
4. If a distinct concern or another boundary needs guidance, add the relevant
   supporting Skill. If two Skills cover the same step, apply that step once.
   Follow all applicable mandatory Skills and checks.
5. If the task is read-only, stop at findings. If implementation is authorized,
   reuse the existing route, service, query, or component patterns.

## React screens and interactions

- **Use when:** If a React page, form, navigation flow, API client, or client
  state changes, start with
  [smartpos-frontend](../../.agents/skills/smartpos-frontend/SKILL.md). If the
  visual hierarchy or layout changes, read
  [smartpos-ui-guidelines](../../.agents/skills/smartpos-ui-guidelines/SKILL.md)
  for project constraints and follow the applicable primary design workflow.
  If forms, focus, or keyboard behavior changes, use
  [web-design-guidelines](../../.agents/skills/web-design-guidelines/SKILL.md)
  for the affected interactions. If the task focuses on adaptation across
  screens or input methods, use
  [smartpos-cross-platform-design](../../.agents/skills/smartpos-cross-platform-design/SKILL.md).
- **Skip when:** Skip frontend Skills for a backend-only task that leaves UI
  behavior unchanged. Skip API contract guidance for a UI change that uses the
  existing contract as is.
- **Verify:** If component behavior changes, use
  [frontend-testing](../../.agents/skills/frontend-testing/SKILL.md) for relevant
  interaction checks. If the rendered interface changes, use
  [smartpos-ui-verification](../../.agents/skills/smartpos-ui-verification/SKILL.md).
  Check desktop and mobile, text zoom, and content extremes. Check keyboard,
  focus, loading, empty, error, and recovery states where the flow needs them.

Use **Untitled UI React** as the primary visual reference for new and migrated
screens. Match the closest component and size for the job before introducing
new values. Reuse the shared components and the `--ui-*` reference sizes in
[`tokens.css`](../../apps/web/src/styles/tokens.css). Existing screens can adopt
the standard as they are updated.

Use `/menu` as the example for a management list. It follows the
[Simple page header](https://www.untitledui.com/react/components/page-headers#simple)
composition with a title and actions, using the Untitled UI `display-sm`
(30/38px) and `display-xs` (24/32px) type sizes. Use `md`
[buttons](https://www.untitledui.com/react/components/buttons) and `sm`
[`button-gray` tabs](https://www.untitledui.com/react/components/tabs), both
14/20px with 8px corners. Use the `sm`
[table](https://www.untitledui.com/react/components/tables) for compact lists:
12/18px column labels, 14/20px cell text, and 36px and 56px base heights for
the header and data rows. Let rows grow to fit their contents. Include only the
fields and actions people need on that screen.

Keep VELOPOS yellow, local Inter and Noto Sans Thai, and existing Lucide icons.
On narrow or touch screens, give major actions and tabs a 44px minimum target,
reduce table gutters as needed, and allow Thai labels and values to wrap. Keep
essential fields visible without horizontal page scrolling. Use larger targets
where workflows such as POS benefit from them.

## Go services and public HTTP

- **Use when:** If a Go handler, service, validation rule, or domain decision
  changes, use
  [smartpos-go-backend](../../.agents/skills/smartpos-go-backend/SKILL.md). If a
  public route, request, response, or exposed error changes, use
  [smartpos-api-contract](../../.agents/skills/smartpos-api-contract/SKILL.md).
  If OpenAPI must change, edit `packages/contracts/openapi.yaml` by hand with
  [golang-swagger](../../.agents/skills/golang-swagger/SKILL.md). Do not generate
  it from Go annotations.
- **Skip when:** Skip API contract guidance if an internal change leaves
  observable public behavior and the contract unchanged.
- **Verify:** Use
  [smartpos-go-testing](../../.agents/skills/smartpos-go-testing/SKILL.md) for
  focused success and rejection cases at the service or HTTP boundary. For
  public contract changes, check the Go producer, OpenAPI, route inventory, and
  affected consumers together.

## Queries, transactions, and migrations

- **Use when:** If a change affects SQL, pgx, or transaction behavior, start with
  [golang-database](../../.agents/skills/golang-database/SKILL.md). Use
  [smartpos-go-database](../../.agents/skills/smartpos-go-database/SKILL.md) for
  SmartPOS tenant scope, business data, and migration requirements.
- **Skip when:** Skip database Skills for a change that leaves persistence,
  queries, scope, and transaction behavior unchanged.
- **Verify:** Check scope and data integrity where affected. If database
  acceptance is required, confirm an isolated, task-owned disposable database
  before running integration checks. Follow the project guide for migration
  prerequisites and any required recovery checks.

## Internal AI and forecast quality

- **Use when:** If internal FastAPI behavior or the Go-to-AI boundary changes,
  use [smartpos-ai-service](../../.agents/skills/smartpos-ai-service/SKILL.md).
  If the task evaluates forecast quality or backtests a model, use
  [smartpos-ai-evaluation](../../.agents/skills/smartpos-ai-evaluation/SKILL.md).
- **Skip when:** Skip forecast evaluation guidance for health, schema, or
  transport changes that do not affect forecast quality.
- **Verify:** Use [python-testing](../../.agents/skills/python-testing/SKILL.md)
  for relevant Python service checks. Exercise valid and invalid responses and
  any fallback the user flow requires. For forecast evaluation, use the agreed
  baseline and scope.

## Bugs and tests

- If behavior fails unexpectedly, follow the governing debugging workflow. Use
  the [Skill catalog](../../.agents/skills/README.md) to choose supporting
  guidance for hard bugs and performance regressions. Prefer one reproducible
  failure over parallel diagnosis loops.
- If test-first work is required, define a failing behavior check before
  implementation. Use the applicable workflow and the existing test seam. A
  copy edit alone does not need an application regression test.
- Before running service or database checks, confirm targets and prerequisites
  in the current scripts and consult the
  [project verification guidance](verification.md). Record what passed, failed,
  or remains blocked. Keep required independent review separate from test
  results.

## Example: Show pickup hours on a storefront

1. Trace the storefront response. Confirm whether it already includes pickup
   hours.
2. If the response already includes the hours, use `smartpos-frontend` and reuse
   the existing components. Skip API contract guidance.
3. If the response needs a new field, add `smartpos-api-contract`. Update the
   Go producer, OpenAPI, and the web consumer together. Check the route
   inventory for any affected entry.
4. For either case, check the display with present and missing hours at desktop
   and mobile widths.

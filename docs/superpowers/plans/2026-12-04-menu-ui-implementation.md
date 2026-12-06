# Menu UI Implementation Plan

**Goal:** Verify phase 1 of the approved UI redesign across the six menu routes.

**Architecture:** Scope CSS to menu screens. Reuse catalog components and the
existing runtime tokens. Preserve catalog queries, actions, and permission gates.

**Spec:** `docs/superpowers/specs/2026-12-04-project-ui-standard-design.md`

- [x] Simplify categories and units in `TaxonomyPage.tsx`: one status
  dropdown, search, numbered records and a compact editor. Share the status
  control with `ProductPages.tsx`. Verify search and filter composition.
- [x] Align detail, create and edit in `ProductPages.tsx` and the scoped
  `menu-list.css`. Preserve existing form actions and verify failure/retry.
- [x] Run the catalog tests, web lint/typecheck/build and isolated masked-network
  menu browser scenarios at 360, 390, 768 and 1280 px. Record the screenshots and
  outcome before beginning phase 2. Roll back only phase-owned edits if needed.

Phase 1 local evidence (2026-12-04): 43 catalog tests passed; TypeScript,
scoped lint, and Vite build passed. Playwright in Edge passed all seven
viewport scenarios; all six menu routes at 360, 390, 768 and 1280 px use
synthetic data. The menu detail retry and taxonomy empty states were covered.
No real device or live API was used. Whole-project independent review remains
open.

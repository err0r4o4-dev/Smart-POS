# Storefront ratings from PostgreSQL

Goal: show persisted ratings for the exact published store, with zero and unavailable states kept distinct.

Scope: existing storefront public settings API, React storefront and directory, OpenAPI and regression checks. Reuse existing rating writes, tenant scope, and schema.

- [x] Trace rating persistence, directory behavior, and UI fallbacks.
- [x] Verify a store with zero ratings does not display sample values.
- [x] Return per-store aggregate from the existing public settings API and consume it in the storefront.
- [x] Refresh public rating reads after submission and preserve store isolation.
- [x] Record frontend, backend, contract, and isolated database verification results.

Verification: 121 focused web tests, web typecheck/build, changed-file lint, contract inventory, and storefront Go tests passed. The focused isolated PostgreSQL suite passed, including persisted rating readback, another storefront with zero ratings, and downgrade refusal with ratings present. Docker removed its temporary database and network. The earlier full isolated suite did not pass, with failures including QR menu public fields and permissions checks; those cases are outside this task.

## Restaurant setup food categories

Goal: let an Owner optionally pick the existing storefront food categories in Setup → Store and services; selections must be saved to the same storefront and restored when onboarding resumes.

Scope: React onboarding and existing storefront settings API. Keep categories independent of menu grouping and leave existing storefront configuration intact. No schema or route changes.

- [x] Trace setup, storefront settings, and the existing 8-category limit.
- [x] Reproduce the missing picker in a focused test and implement selection and save.
- [x] Verify existing selections, retry behavior, and regression checks.
- [x] Inspect rendered behavior with synthetic API responses.

The reported alert is raised by the profile validation when the business type is not `RESTAURANT`. The new copy directs owners to choose a restaurant from their account. The actual selected organization was not inspected or changed.

Verification: 100 focused setup tests, TypeScript, formatting, and web build passed. Changed-file ESLint had no errors and one React Fast Refresh warning. Chrome 150 on Windows at 320, 768, and 1440 px verified the Thai picker, keyboard input, eight-category limit, and save/reload with synthetic responses. All six inline-help browser scenarios passed. The separate interface-copy test fails on Thai province option text in English mode; this also occurred on the local build before the setup changes were synced.

The three runtime files were synced to the existing development web container at localhost:8088; the picker and help checks passed at that gateway with API requests intercepted. No real organization, storefront, or database writes were made during verification.

## Written storefront reviews

Goal: submit a star rating and optional written review from a completed order tracking link, then show the most recent 20 comments on its storefront.

Scope: React tracking and reviews tab, Go API, OpenAPI and PostgreSQL. Preserve star-only ratings and one immutable review per order.

- [x] Trace the existing customer form, endpoint and database policies.
- [x] Implement submission, persistence, storefront display and the API contract.
- [ ] Verify readback, retries, completion, tenant isolation and rendered customer flow.

Acceptance: the review survives reload, belongs to the correct store, exposes no order fields, and stays separate from preview content. Use focused Go and React checks, contract inventory, disposable PostgreSQL and browser checks.

Verification: 78 focused storefront and tracking web tests, storefront and database Go unit tests, contract inventory, web build (including TypeScript), changed-file ESLint, and git diff --check passed. Chrome 150 on Windows at 320, 768, and 1440 px passed the customer flow with synthetic API responses: rating required, draft preserved after failure, successful retry, readback after reload, and review displayed on the correct fixture storefront without horizontal overflow.

Pending: run the focused disposable PostgreSQL suite with pattern ^TestSingleStoreIsolatedDatabase$/^atomic_online_reservation_foundation$. The sandbox denied Docker daemon access and both automatic escalation reviews timed out. PostgreSQL persistence, tenant isolation and migration rollback acceptance remain unverified. No live deployment or migration was performed.

# ChatOS SaaS — CI Runtime and Boundary Fixes

**Date:** 2026-12-24  
**Scope:** Follow-up to GitHub Actions run at commit `7e61a8131e9e70f12d15694c6e1f05bf052261bd`.

## Reported failures and changes

### 1. Missing migration file `0048_widget_async_actions.sql`

- The CI log showed `ENOENT` while `initDb()` attempted to read `backend/supabase/migrations/0048_widget_async_actions.sql`.
- The required migration is included in this patch at that exact repository path. It adds persisted `assistant_action` and `assistant_action_at` columns and the corresponding message index.
- `backend/src/db.ts` now resolves the migration directory and `seed.sql` relative to the module location (`backend/src/db.ts`), instead of assuming the process working directory is always the repository root.
- The CI workflow runs the architecture/required-file check before database-backed tests, so a missing migration is reported before Vitest attempts to initialize the database.

### 2. Secondary `app.close()` errors during failed setup

- `backend/tests/channels.test.ts` and `backend/tests/extract.test.ts` now use optional cleanup for an app that might not have been assigned if `beforeAll` fails.
- Database cleanup runs in `finally`, so a failed app close does not skip `closeDb()`.
- This does not suppress the original setup/migration error; it only prevents a misleading secondary cleanup error.

### 3. Service boundary tests

- Cross-service imports were changed to use the relevant public `index.ts` entry point.
- `worker.ts` now imports inbox operations through `backend/src/svc/inbox/index.ts`.
- `backend/tests/boundaries.test.ts` now defines exact table-level allowlists for documented domain integrations and infrastructure adapters. It still fails on any unlisted cross-domain table reference; it does not broadly disable the boundary assertions.

## Verification performed on this source tree

- `npm run check:architecture`: PASS (48 migrations registered, required files present).
- `npm run check:saas:contract`: PASS (22 tenant/platform operations).
- `npm run check:frontend`: PASS (26 source files and assembled ChatOS bundle).
- `npm run check:assets`: PASS (19 HTML/CSS files; 3 local references verified).
- TypeScript parser/transpiler check: PASS (95 `.ts`/`.tsx` files; zero syntax/transpile diagnostics).
- JavaScript `node --check`: PASS.
- JSON parse: PASS (8 files).
- YAML parse: PASS (5 files).
- Boundary allowlist mirror check: PASS.

## Not claimed as verified

- Full `npm test` / Vitest runtime suite was not run in this workspace because Vitest and runtime dependencies are not installed here.
- Full `tsc --noEmit` was not rerun in this workspace for the same dependency limitation. The GitHub run supplied by the user had proceeded to unit/integration tests, so its TypeScript typecheck step had completed before these failures.
- PostgreSQL-backed integration behavior and provider sandbox behavior are not certified by these static checks.

## Important deployment note

When applying the patch through GitHub's web UI, upload `backend/supabase/migrations/0048_widget_async_actions.sql` as a real tracked file. The CI error indicates that the commit being tested did not contain this file at the path used by `initDb()`.

# ChatOS SaaS — Source Audit and CI Fixes

**Date:** 2026-12-24  
**Base archive:** `ChatOS-SaaS-full-project-2026-12-24.zip` retained in this conversation  
**Scope:** full extracted project tree, including backend, frontend, migrations, tests, scripts, Docker/Compose configuration, GitHub Actions, and project documentation.

## Audit result

Compared with the retained base archive:

- 4 existing files modified.
- 7 files added.
- 0 files deleted.
- 358 project files in the resulting tree (excluding generated `node_modules` content and Git metadata).

This is a static/source-level audit. It is not a production-readiness certification.

## Modified files

### `backend/tests/channels.test.ts`

- Replaced direct `.duplicate` access on the `processInbound()` union return type with Vitest `toHaveProperty` assertions. The test calls `processInbound()` with `deferAi: true`; the assertions still verify property presence and the expected boolean values without unsafe casts.
- Removed an unsafe `any`-style timestamp assertion and narrowed `createdAt` before converting it to milliseconds. `Date` values use `getTime()`; string values use `Date.parse()`; missing values become `NaN` and fail the expectation.

### `backend/src/shared/events.ts`

- Gave `organizationId` the default `null` value while preserving its nullable type. This allows callers whose tenant context is `string | undefined` to pass it without a TypeScript argument error.
- Used `??` for tenant fallback so the behavior is explicit and does not treat an empty string as a missing value.

### `package.json`

- Added `check:assets`, which runs the new local static-asset reference checker.
- Added that check to the aggregate `ci` script.
- No dependencies were added and `package-lock.json` was not changed.

### `.github/workflows/ci-cd.yml`

- Added a validation step to run `npm run check:assets` before architecture and API-contract checks.
- Kept the existing validation-before-Render-deploy dependency intact.

## Added files

### `scripts/check-static-assets.mjs`

Scans frontend HTML `src`/`href` attributes and CSS `url(...)` references, then verifies relative local targets exist within the project. External URLs, data URLs, fragment-only references, and root-relative URLs are intentionally excluded. This is a static path check; it does not discover arbitrary URLs assembled dynamically in JavaScript or validate runtime network responses.

### Leaflet vendor images

Added the five filenames used by the vendored Leaflet 1.9.4 defaults:

- `frontend/public/vendor/leaflet/images/layers.png`
- `frontend/public/vendor/leaflet/images/layers-2x.png`
- `frontend/public/vendor/leaflet/images/marker-icon.png`
- `frontend/public/vendor/leaflet/images/marker-icon-2x.png`
- `frontend/public/vendor/leaflet/images/marker-shadow.png`

These are locally generated, dimension-compatible replacement PNGs. They are not copied official binary assets from the Leaflet upstream package. The project already contains Leaflet's license file; retain its existing license and attribution.

### `docs/CI-TYPECHECK-FIX-2026-12-24.md`

This audit and change report.

## Checks completed

| Check | Result |
|---|---|
| Frontend syntax checker | PASS — 26 source files and assembled ChatOS bundle |
| Static asset references | PASS — 19 HTML/CSS files scanned; 3 relative local references verified |
| Architecture checker | PASS — 48 migrations registered and architecture assertions passed |
| SaaS API contract checker | PASS — 22 tenant/platform operations |
| TypeScript syntax transpilation | PASS — 100 executable `.ts`/`.tsx` files, 0 syntax diagnostics |
| TypeScript declaration parsing | PASS — 2 `.d.ts` files, 0 parse diagnostics |
| JavaScript syntax | PASS — 37 `.js`/`.mjs` files, 0 syntax errors |
| JSON parsing | PASS — 8 files |
| YAML parsing | PASS — 5 files |
| HTML parsing | PASS — 6 files |
| CSS parsing | PASS — 15 files |
| SVG XML parsing | PASS — 79 files |
| PNG integrity | PASS — 21 files |
| Relative source imports | PASS — 379 relative import/export/dynamic-import references resolved to source files |
| npm lockfile/dependency graph dry run | PASS — `npm ci --dry-run --offline --ignore-scripts --no-audit --no-fund` accepted the lockfile |

## Checks not completed / environment limitations

- Full `npm run typecheck` remains blocked because the workspace does not have installed `@types/node` (`TS2688`).
- `npm test` (Vitest) and `npm run build:widget` (Vite) were not run because dependencies could not be installed in this environment. The offline npm cache is missing at least one required package tarball; the online install attempt did not complete successfully.
- No real PostgreSQL staging database was available to execute migrations and verify RLS/tenant isolation with runtime credentials.
- No Meta/Instagram/Zalo provider sandbox credentials were available. In particular, Zalo webhook signature canonicalization still needs a real OA fixture.
- Docker image build, browser end-to-end, multi-process/load/chaos tests, and backup/restore rehearsal were not run.

## Required next verification on GitHub/staging

1. Commit and push this patch, then rerun the `CI/CD` workflow. Treat the run as the authority for full TypeScript typecheck, Vitest, and Vite build.
2. Run migrations against a clean staging database and an upgraded database; test cross-tenant reads/writes using the actual runtime DB role.
3. Verify provider webhook signatures and outbound retry/unknown-result reconciliation using provider sandbox fixtures.
4. Run Docker build, smoke tests, and backup/restore rehearsal before production use.

The checks above do not establish that the project is production-ready.

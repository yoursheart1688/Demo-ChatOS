# ChatOS SaaS — Conversation Concurrency Hardening

**Date:** 2026-12-24  
**Base:** `ChatOS-SaaS-deep-runtime-audit-2026-12-24.zip`  
**Scope:** Close the previously documented AI/staff handoff race for conversation state changes and outbound delivery.

## Changes

- Added `withConversationLock()` in `backend/src/db.ts`.
  - PostgreSQL uses a session-level advisory lock keyed by conversation ID, held on a dedicated small lock pool so a lock holder can still use the normal query pool without pool starvation/deadlock.
  - PGlite uses a process-local keyed mutex; PGlite is not a multi-process production database.
  - Lock release is attempted in `finally`; a connection is destroyed if unlock fails, preventing a pooled connection from leaking a held advisory lock.
- Serialized AI side-effect tools (`learn_shorthand`, `book_table`, `create_order`, `handoff_to_human`) against staff takeover/send.
- Serialized AI's final control check and durable outbound enqueue, including fallback replies.
- Serialized staff takeover/release, text messages, attachments, payment messages/bills/QR, owner knowledge-answer sends, and web-channel staff messages.
- Serialized worker outbound delivery across the final AI-control check and provider call. This makes the ordering explicit: whichever operation obtains the conversation lock first completes its protected transition before the competing operation proceeds.
- Added architecture assertions so future changes cannot silently remove these lock integrations.
- Documented the concurrency model and PGlite limitation in `docs/SAAS-OPERATIONS.md`.

## Verification performed

| Check | Result |
|---|---|
| ZIP extraction and CRC on input archive | PASS; 397 entries, no CRC error |
| `npm run check:frontend` | PASS; 26 source files and assembled widget bundle |
| `npm run check:architecture` | PASS; 48 migrations registered and conversation-lock assertions present |
| `npm run check:saas:contract` | PASS; 22 tenant/platform route operations |
| TypeScript transpile parser | PASS; 95 backend TS/TSX files, 0 parse/transpile diagnostics |
| `node --check` | PASS; 36 JS/MJS/CJS files, 0 syntax errors |
| JSON/YAML parsing | PASS; 8 JSON and 5 YAML files |
| `npm ci --dry-run --offline --ignore-scripts` | PASS; npm accepted lockfile/dependency graph |

## Blocked / not claimed as passed

- Actual `npm ci` timed out because the environment could not resolve `registry.npmjs.org` (`EAI_AGAIN`).
- `npm run typecheck` remains blocked by missing `@types/node` (`TS2688`).
- `npm test` remains blocked because `vitest` is not installed.
- `npm run build:widget` remains blocked because `vite` is not installed.
- PostgreSQL migrations/RLS/advisory lock behavior have not been exercised against a real PostgreSQL staging database.
- Provider sandbox tests, crash/timeout chaos tests, and cross-process load tests remain outstanding.

## Important limitation

The advisory lock coordinates only code paths that acquire this shared lock. It materially closes the known AI/staff race in the wired paths, but it is not a substitute for PostgreSQL integration tests or a complete review of every future conversation mutation path. Provider delivery still cannot guarantee universal exactly-once semantics where the provider has no idempotency contract; ambiguous outcomes must remain `unknown` and be reconciled, never blindly resent.

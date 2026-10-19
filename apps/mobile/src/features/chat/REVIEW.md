## What changed

STORE-RULES: reviewed.

Thanh's local chat/documents slice: owner-scoped SQLite stores, queued requests, cancellable streaming, text import/edit/selection, foreground extraction checkpoints, device policy, attachment admission UI and RagChunks v1 producer/citation checks.

All new source is inside `apps/mobile/src/features/chat` and `apps/mobile/src/features/documents`. Existing docs/AI/RAG commits are inherited from `origin/feat/ai-provider-week1-2`; this slice does not modify those implementations.

## Why

Implements Thanh's feature ownership in `docs/implementation-plan.md`: Chat/stream/history, local documents/OCR/PDF orchestration, DevicePolicy and RAG ingestion/citation UI preparation.

Relevant spec: BR-06/08/09/25/26/41/42, E-65/66 and the local-code portions of AC-16/24/25. Architecture: chat streaming, local document processing, attachment admission and foreground recovery.

Root/database/navigation/session integration remains a handoff to Tâm. Provider/index/retrieval/report implementations remain Phát's. Native OCR/PDF implementations and real-device acceptance are pending; the included adapter mocks are test fixtures.

## Verification evidence

14/10/2026: `npm run verify` exit 0 in `.harness/verification`, a clean source mirror installed from the unchanged repository lockfile using `npm ci --ignore-scripts --no-audit --no-fund`.

Root `node_modules` installation was blocked by Windows EPERM on `anynum`; the mirror avoids changing package/config files. `MONGOMS_DOWNLOAD_DIR` was set to workspace `.harness/mongodb-binaries` so integration tests could run a temporary loopback replica set.

Results: mobile typecheck passed; 28 mobile suites / 221 tests passed; backend build passed; 7 backend suites / 85 tests passed; 3 store-rule tests and 3 dev tests passed. The new feature suites account for 128 tests.

UI-01–04: keyboard/safe-area/48 dp/plain-text structure is included, but no Android visual/accessibility acceptance is claimed. DEVICE-01/FILE-01/SEC-02/DATA-01: tests cover fake device states, exact attachment limits, owner/CAS/deletion races and cleanup entrypoints. Native behavior, server reservations, real provider calls and remote cleanup receipts have not been verified.

## How to re-test

Install dependencies from the existing lockfile and run `npm run verify` on Node 24. If required, set `MONGOMS_DOWNLOAD_DIR` to a writable workspace cache before running backend tests.

For this slice alone: `npm run test --workspace @githot-lens/mobile -- --testPathPatterns="features/(chat|documents)"`.

Follow the wiring sections in both feature READMEs before device testing. Screens require injected services; no navigation/root changes are part of this slice. AI is disabled without the injected consent/transport integration, and file OCR/PDF requires a native source implementation.

Rollback before integration: remove the two new feature directories or revert this feature commit. Schemas are exports only and have not been applied to a production database. After integration, preserve existing local data and coordinate root/schema changes with Tâm; do not down-migrate or delete user databases automatically.

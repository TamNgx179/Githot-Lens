## What changed

STORE-RULES: reviewed.

Thanh: add explicitly saved chat drafts with text, save timestamp and optional RAG document/version/name in the existing conversation JSON payload. Restore on opening a saved conversation, keep unsaved edits separate for each conversation while mounted, show truthful saved/unsaved status, and support local discard. Save does not create a queued turn/request ID or grant consent. Queuing consumes the draft atomically; caller revision checks protect newer saves. Conversation/account cleanup already deletes the same payload. No new table or root migration is needed.

For documents recovered after restart, selecting a paused/partial/failed item exposes a single-file picker action to resume its existing ID. The processor verifies the re-picked source's checksum/kind/page count and resumes only missing pages. Rejecting another file preserves both the original record and displayed saved-page count. Root's existing once-per-startup recover call remains required.

## Why

Product spec local-first SQLite drafts and BR-06/08/09; architecture's local history/draft storage and foreground checkpoint recovery. Implementation plan assigns chat SQLite, document recovery and source matching to Thanh. UI-01–04, SEC-02, DATA-01, FILE-01 and DEVICE-01 apply. Uncommitted keystrokes are explicitly labeled unsaved; this slice adds manual durable saving rather than claiming autosave.

## Verification evidence

20/10/2026: `npm.cmd run mobile:check` passed typecheck and all 791 mobile tests (56 service suites / 565 tests and 7 UI suites / 226 tests). After the final composer retry guard, the affected chat UI suites were rerun and all 20 tests passed. `npm.cmd run verify` passed store-rule checks, mobile checks and backend build, then stopped at the isolated Calendar Redis setup because Docker is not running; full verify remains unpassed. Local evidence: `.harness/verify-draft-recovery.log` and `.harness/mobile-draft-recovery.log`.

Disk-backed Node SQLite tests close/reopen the database and reconstruct the service to verify exact text/document binding restoration. Other service tests cover atomic draft consumption, stale revisions, pending turns, local discard, owner isolation, deletion and invalid input/session. UI tests cover new-service remount, failed saves retaining edits, separate conversation edits, stale RAG binding and consuming a draft only once. Recovery UI tests use real controller/processor with a synthetic native source and saved partial document to check missing-page-only resume, checksum mismatch and rejecting multiple picker files. Native Android/Expo storage and picker behavior remain unverified.

## How to re-test

Run `npm.cmd run verify`; backend integration requires Docker for isolated Calendar Redis. Focused tests: `node node_modules/jest/bin/jest.js --config apps/mobile/jest.config.cjs --runInBand --testPathPatterns=chat-drafts` and `node node_modules/jest/bin/jest.js --config apps/mobile/jest.ui.config.cjs --runInBand --testPathPatterns="chat-drafts|document-import-panel"`.

On Android, type then Save draft, close/reopen the app and open that conversation; verify exact text and document binding with no implicit send. Decline consent and verify it stays local. Switch accounts and verify isolation, then test conversation/account deletion. After valid startup recovery, select a saved partial document, re-pick its original source and verify only missing pages run and no duplicate document appears. Re-picking another file must leave saved pages intact.

Rollback these service/type/storage/UI changes together. Existing drafts are optional JSON fields; preserve user databases/history and do not run a destructive down-migration. Durable page correction drafts were subsequently completed in `../documents/REVIEW-editor-drafts.md`. Autosave, actual native/device acceptance and production root wiring remain outside this slice.

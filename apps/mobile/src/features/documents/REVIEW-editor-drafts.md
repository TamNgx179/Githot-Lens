## What changed

STORE-RULES: reviewed.

Complete Thanh's page correction draft feature in DocumentsScreen and the existing SQLite-backed DocumentService: save a draft per page, reopen it after restart, restore the latest saved draft after a failed/conflicting save, review a changed page before rebasing an edit, apply a correction and consume only its draft atomically, or discard just a draft. Empty drafts are supported. Acknowledged saves have a distinct status; uncommitted typing is labeled unsaved and is not advertised as autosaved.

Drafts are optional fields in the current document JSON, bounded to 50 pages and a separate aggregate 50,000-character/2 MiB budget within the existing serialized payload limit. No new table/migration/dependency/root wiring. Saving/discarding changes metadata revision only; canonical text/version and RAG remain unchanged. Applying a correction changes the content version and retains existing index invalidation. Ordinary external edits preserve drafts as stale; they cannot silently consume a newer correction draft.

## Why

Product spec local-first SQLite drafts, BR-06/09/26 and architecture's owner-scoped local document editing/version boundaries. Implementation plan assigns OCR correction, SQLite, recovery and RAG provenance to Thanh. UI-01–04 require retained input on failure and clear field/status/conflict feedback. SEC-02/DATA-01 require owner isolation, no implicit upload and deletion without data resurrection. FILE-01/DEVICE-01 require bounded local data.

## Verification evidence

20/10/2026: `npm.cmd run verify` passed store-rule checks, mobile typecheck, all 806 mobile tests (57 service suites / 574 tests; 8 UI suites / 232 tests) and backend build. Backend integration setup then stopped because Docker is not running and the isolated Calendar Redis cannot start, so full verify is not passing. The feature itself has 9 service/SQLite tests and 6 UI tests. Local verification log: `.harness/verify-document-editor-drafts.log`.

Disk-backed Node SQLite tests close/reopen the database to verify exact correction draft persistence. Other cases cover canonical content separation, atomic apply, retaining other page drafts, changed document versions, stale revisions, empty drafts/discard, aggregate limits, invalid input, owner/session isolation, defensive snapshots, deletion races and account cleanup. UI tests cover save → remount → restore → apply, write failure retaining text, latest-page review, field errors/empty drafts, discard and newer-draft conflicts. Tests use synthetic data and do not establish native Expo/Android acceptance.

## How to re-test

Run `npm.cmd run verify` (Calendar backend integration needs Docker Redis). Feature tests: `node node_modules/jest/bin/jest.js --config apps/mobile/jest.config.cjs --runInBand --testPathPatterns=document-editor-drafts` and `node node_modules/jest/bin/jest.js --config apps/mobile/jest.ui.config.cjs --runInBand --testPathPatterns=document-editor-drafts`.

In DocumentsScreen: choose a document/page, Correct page text, type, Save correction draft, close/reopen and use Resume saved edit on page N. Confirm the canonical page remains unchanged until Save correction; confirm its draft disappears after applying while other page drafts remain. Delete a saved draft and verify canonical text/version remain intact. Test a failed write, a concurrent newer draft and a changed canonical page; the local edit must remain and overwriting requires explicit latest-version review. Verify no indexing/upload occurs on draft save.

Rollback these document type/store/service/screen changes together. Preserve user databases and optional stored draft fields; do not delete or down-migrate local documents. Separate unfinished import-form/page-selection persistence and native device evidence remain pending, but this page correction draft flow has no additional production integration port.

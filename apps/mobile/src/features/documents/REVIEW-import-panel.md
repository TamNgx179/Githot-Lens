## What changed

STORE-RULES: reviewed.

Thanh: add DocumentImportPanel to DocumentsScreen through optional importTools. The panel imports picked PDFs/images through the existing local controller/processor, displays each file's saved-page progress, supports stopping and explicit checkpoint resume, and keeps waiting files available after resuming one file. It refreshes local documents after processing, preserves the last batch after admission failure, and ignores late picker results after session changes or cancellation. Publish the durable document ID before the first OCR page so cancellation there can resume the existing record without inserting a duplicate. Root/native picker wiring is handed off to Tâm.

## Why

Implementation plan weeks 2–3 assigns file selection/OCR/preview and mobile queue/recovery to Thanh. Product spec BR-09/41/42, E-65/66 and AC-24/25 require local processing, explicit cloud consent, device safety, limits and retained progress. Architecture specifies sequential foreground processing and page checkpoints. The existing controller and native source had no DocumentsScreen interface; text-only import remained the only screen action.

## Verification evidence

20/10/2026: the import-panel UI suite exercises the real DocumentImportController and DocumentProcessor with an in-memory store and synthetic extraction source: persisted pages, limits, picker cancellation, paused-document resume, stale picker results, stopping during picker, continuing a waiting batch file, cancelling the first OCR page without duplicate resume, and preserving the last valid batch after admission failure. It does not prove native picker/OCR/device behavior.

`npm.cmd run mobile:check` passed mobile typecheck and all 759 tests: 55 service suites / 552 tests and 4 UI suites / 207 tests, including 9 import-panel tests. `npm.cmd run rules:check` passed; `git diff --check` passed. Full verify's backend integration setup remains blocked by Docker not running (isolated Calendar Redis).

UI-01–04/FILE-01/DEVICE-01/SEC-02: labels, status/errors, explicit resume, 48 dp buttons and controller limits are present. No upload path was added. Native source, device benchmarks and production acceptance remain pending; no release gate was changed.

## How to re-test

Run the command above, `npm.cmd run mobile:check` and `npm.cmd run verify`. Full backend integration requires Docker for the isolated Calendar Redis. On Android, inject system picker/native source tools, choose up to three PDFs/images, inspect per-file progress, pause/cancel and explicitly continue. Verify failed/oversized/corrupt files, revoked source access, background/thermal pause, retained pages and owner-switch cancellation. No automatic cloud fallback should occur.

Cold-start resume with a newly picked source was added by the subsequent draft/recovery slice; see `../chat/REVIEW-draft-recovery.md`. Root still must call document recovery at session startup and supply the native picker. Roll back by removing DocumentImportPanel and its export/tests, reverting DocumentsScreen/README changes and removing this review note. No schema, dependency, API or remote-data changes are involved.

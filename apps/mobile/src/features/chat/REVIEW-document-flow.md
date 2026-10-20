## What changed

STORE-RULES: reviewed.

Thanh: connect owned chat/documents screens through ChatDocumentsScreen. Users check available pages, preview their exact text, give separate index consent, check readiness, compose/save a question, give separate chat consent and open cited source pages. Keep both composers mounted during view changes. Changed documents, expired indices and old consent callbacks do not silently switch to ordinary chat or open a newer source as if it were the original.

DocumentsScreen gains checked-page selection, local source-page navigation and index invalidation after correction. DocumentRagPanel adds status, explicit refresh, cancellation and pending-cleanup retry. RagIndexService records defensive page snapshots, blocks replacement during remote removal and prevents late refresh/index/reset callbacks from resurrecting old state. No provider, retrieval, worker, root/navigation, dependency or API contract changes.

## Why

Implementation plan weeks 3–4 assigns document selection/indexing/citation UI and chat orchestration to Thanh. Product spec BR-06/09/25/26 and architecture's single-document RAG flow require owner/version/consent checks, page provenance, source allowlists and no silent fallback. Existing services exposed those ports but the screens did not connect them. UI-01–04, SEC-02, DATA-01 and FILE-01 apply.

## Verification evidence

20/10/2026: `npm.cmd run mobile:check` passed typecheck and all 776 tests (55 service suites / 558 tests; 6 UI suites / 218 tests). `npm.cmd run rules:check` and `git diff --check` passed. `npm.cmd run verify` passed mobile checks and backend build, then stopped because Docker is not running and the isolated Calendar Redis could not start; full verify is not passing. Evidence logs are local `.harness/mobile-document-chat-flow.log` and `.harness/verify-document-chat-flow.log`.

Tests use real feature services with in-memory stores and synthetic provider/index clients. The combined-flow UI suite covers checked pages → exact consented batch → locally queued question → separate consented stream → original source page, draft retention on view changes, stale citations and expired indices. The RAG-panel UI suite covers preview without upload, declined/mismatched consent, explicit polling, expiry, stale callbacks and replacing a different page set. Service regressions cover page snapshots and refresh/index/delete/reset races. These are not real provider, native SQLite, Android, worker or release acceptance evidence.

## How to re-test

Run `npm.cmd run verify` (backend integration requires Docker for isolated Calendar Redis). Focused UI: `node node_modules/jest/bin/jest.js --config apps/mobile/jest.ui.config.cjs --runInBand --testPathPatterns="chat-documents|document-rag-panel"`. Service regressions: `node node_modules/jest/bin/jest.js --config apps/mobile/jest.config.cjs --runInBand --testPathPatterns=rag-index-service`.

Mount ChatDocumentsScreen using current-owner ChatService/DocumentService, stable RagIndexService/disclosure callbacks, and optional native import/clipboard tools. Verify EN/VN, keyboard/font scaling/TalkBack, actual index/retrieval TTL, offline and owner switching on Android. Root mounting belongs to Tâm; index API/retriever/provider binding belongs to Phát/Tâm. No endpoint or successful remote cleanup is simulated in production.

Rollback this feature host/panel, their exports and related screen/service changes together. Retain existing local databases and do not remove user documents/history. Explicitly saved cold-start chat drafts were added in the subsequent slice (`REVIEW-draft-recovery.md`); native/device acceptance remains pending.

# Local documents — Thanh

This feature owns local text/documents, processing policy, attachment selection and the RagChunks v1 producer. It exports screens/services for integration; no root configuration, navigation, provider, retrieval or worker source is changed.

## Implemented

- Import TXT/Markdown text, normalize BOM/newlines and reject binary/oversized input.
- Persist documents under their owner with revision-conditional SQLite updates.
- Correct OCR text with version checks and select exact available pages.
- Extract through an injected native adapter sequentially, checkpoint every page, preserve partial progress and release source handles in `finally`.
- Validate inspected source size, page count and checksum; resumed processing must use the original source.
- Pause for background/severe thermal states and reduce OCR limits under low memory, low battery, battery saver or missing sensors.
- Delay return to standard processing after a safety downgrade; safety reductions always apply immediately.
- Validate attachment counts, size/page metadata and pending inspections; keep errors visible for remove/replace.
- Keep local processing available when cloud quota/network/policy is blocked. The UI cloud affordance is advisory, not a reservation or consent.
- Produce deterministic chunks with original page IDs and SHA-256 checksums matching Phát's RagChunks v1 types.
- Open citations only from a retrieved allowlist and the selected version.
- Provide text preview/edit/selection screens and an attachment panel with EN/VN copy and theme colors.

## Wiring handoff

Presentation revision: the user chose Thanh's original DocumentsScreen layout. Root no longer mounts the extra picker/native-import or cloud-status panels in this tab; their integration code and independent boundary tests remain, without deleting saved documents or backend work.

Root integration now mounts the screen with shared owner-scoped SQLite and adds a bounded SDK57 picker/native import section, device sampling, progress/cancellation and reviewed local handoff to Chat. The development APK including this module compiled and both tabs were observed in Android Studio Running Devices. This does not establish OCR accuracy, all device failure paths or real provider performance. See `docs/week2-integration.md` for remaining work.

1. Register `DOCUMENT_SCHEMA_V1` in the shared database registry and inject the connection into `DocumentSqliteStore`. This feature does not open another production database or apply its own migration automatically.
2. Capture the current owner/session generation in `DocumentSession`; invalidate it immediately on logout/switch/delete.
3. Mount `DocumentsScreen` with `DocumentService`. `onSelectedContent` hands local content to the owning chat/calendar/cloud integration; selection itself never uploads.
4. Native extraction lives in `apps/mobile/modules/documents` (Kotlin Expo module `LensDocuments`, autolinked from `modules/`). Use `createNativeDocumentSource({ binding: LensDocuments, uri, createTaskId })` per picked file and `createDeviceSampler({ binding: LensDocuments, isForeground })` as `sampleDevice`. `inspect()` copies the file to private cache while hashing it, checks real bytes (≤25,000,000), signature (PDF/JPEG/PNG/WebP), page count (≤50), locked/corrupt PDFs and image dimensions (≤100 MP) and refuses when free space is below source + 64 MiB. `extractPage()` renders/decodes within the policy's long-edge/pixel budget, runs on-device ML Kit Latin OCR (30 s timeout) and recycles bitmaps; `release()` deletes the private copy. A development build is required (Expo Go has no module; `LensDocuments` is then `null` and text import still works).
5. Supply fresh device readings. Missing sensors are `null`, battery is percent 0–100 and RAM is bytes. Do not treat total RAM as free RAM, infer temperature in degrees or send metrics to AI.
6. Inject SHA-256 when building RAG chunks, e.g. through the existing Expo Crypto dependency. Use exact UTF-8 text. `createRagChunks` only prepares a contract; it does not authorize upload or call embedding/retrieval.
7. Before indexing, recheck current owner/version/consent and eligibility. Editing increments the document version; callers must invalidate old index/citation references through the existing contracts.
8. Account deletion must invalidate/cancel first and await store `deleteAll(ownerId)` before declaring local deletion complete. Remote index/job deletion remains a separate acknowledged operation.
9. `RagIndexService` needs a `RagIndexClient` bound to the index API (Phát's endpoint, Tâm's job runtime). Call `forget(documentId)` after every edit/delete; `cleanup_pending` means the remote removal was not acknowledged yet. Call `reset()` on logout/owner switch.

## Limits and pending work

Input text: 50,000 characters/2 MiB. Local document count: 200 with explicit capacity error. Attachment metadata: 3 files, 25,000,000 bytes/file, 75,000,000 total and 50 pages/PDF. Chunks: at most 100, each at most 4,000 characters, without overlap or silent truncation.

Device tiers follow the spec/architecture's 4/8 decimal-GB thresholds; the plan still contains older 4/6-GiB examples. Sequential page processing stays enabled on all tiers until real device measurements justify parallelism. The default recovery delay is a configurable initial 30 seconds, not a measured Android performance claim.

Native limits: Android `PdfRenderer` exposes no text layer, so text PDFs are rendered and OCR'd like scans (slower, may lose exact characters); a text-layer extractor needs a separate dependency decision. ML Kit tasks cannot be interrupted mid-page: cancel takes effect at the next checkpoint. Root integration compiled the Kotlin module; real OCR accuracy and resource benchmarks are not established.

Pending: full real-device processing acceptance, Gradle/ML Kit size review with Phát's release checks, persistent selection/composer drafts, real cloud media inspection/processor integration, derived remote cleanup acceptance and real-device benchmarks. The cloud core now has atomic reservations but does not accept raw media without an inspector/handler. Processor mocks do not prove OCR accuracy or that native tasks stop promptly. Unsaved editor text remains screen state; committed document pages are durable.

## Verification

```sh
npm run mobile:check
npm run verify
```

Tests use real Node SQLite, synthetic source adapters, Unicode text/checksums and fake device states. They cover stale updates, cross-owner access, deletion/late-response races, exact limits, checkpoints, resume/source matching and citation allowlists. They do not certify Expo device behavior or AC-24/AC-25/AC-16 acceptance.

STORE-RULES: reviewed. Relevant rules: DEVICE-01, FILE-01, SEC-02, DATA-01 and UI-01–04. No release-readiness JSON or completed-work claims are changed.

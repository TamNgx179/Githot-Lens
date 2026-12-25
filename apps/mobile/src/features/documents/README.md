# Local documents — Thanh

This feature owns local text/documents, processing policy, attachment selection and the RagChunks v1 producer. It exports screens/services for integration; no root configuration, navigation, provider, retrieval or worker source is changed.

## Implemented

- Import TXT/Markdown text, normalize BOM/newlines and reject binary/oversized input.
- Persist documents under their owner with revision-conditional SQLite updates.
- Correct OCR text with version checks and select exact available pages.
- Save local correction drafts for individual pages, reopen them after restart, explicitly apply or discard them, and review the latest canonical page when a draft is stale. Saving a draft does not change the document content version or index; applying it atomically updates the page and consumes that page's draft. Other page drafts are retained.
- Extract through an injected native adapter sequentially, checkpoint every page, preserve partial progress and release source handles in `finally`.
- Validate inspected source size, page count and checksum; resumed processing must use the original source.
- Pause for background/severe thermal states and reduce OCR limits under low memory, low battery, battery saver or missing sensors.
- Delay return to standard processing after a safety downgrade; safety reductions always apply immediately.
- The processor now applies that recovery controller to actual page extraction. Every explicit resume starts conservatively, including after a new processor/cold start, before returning to standard limits after 30 seconds of safe sampled readings.
- Native image downsampling bounds the initial decode by both long edge and pixel count; it no longer allocates an oversized intermediate bitmap before scaling. PDF render/image-transform failures recycle their intermediate bitmaps. Native disk checks run during source copying and before every extracted page.
- Validate attachment counts, size/page metadata and pending inspections; keep errors visible for remove/replace.
- Keep local processing available when cloud quota/network/policy is blocked. The UI cloud affordance is advisory, not a reservation or consent.
- Produce deterministic chunks with original page IDs and SHA-256 checksums matching Phát's RagChunks v1 types.
- Open citations only from a retrieved allowlist and the selected version.
- Provide text preview/edit/selection screens and an attachment panel with EN/VN copy and theme colors.
- Mount an optional local PDF/image import panel in DocumentsScreen: system picker handoff, sequential extraction progress, explicit stop/resume, waiting-file actions and document-list refresh after processing. Session changes invalidate pending picker results and cancel the old controller.
- Check multiple available pages, preview their exact text, request separate index consent, check indexing status explicitly and hand a ready document version to chat. Readiness is bound to the indexed page set. Editing invalidates the old index and exposes pending cleanup if remote removal fails.
- Device warnings: `DeviceStatusBanner` (via `readDeviceStatus`) samples heat, low memory, battery, battery saver, free storage and connectivity every 15 s and explains slowdowns/pauses with the same thresholds as DevicePolicy (thermal moderate warns, severe+ pauses; battery < 20 %; storage below 25 MB + 64 MiB). Unknown sensors are not shown as problems. Connectivity is class-only (`wifi`/`cellular`/`ethernet`/`other`/`none`, metered, validated) and never sent anywhere.
- Cloud submission: `CloudSubmitPanel` + `createCloudSubmitter` send checked pages as one `text/plain` job through Tâm's `CloudJobRuntime` only after an exact-text review and explicit agreement (create → upload → submit). The fingerprint matches backend `manifestFingerprint`; a failed attempt reuses the same request ID (lookup), so retrying never creates a second job. Limit 50,000 characters per job.
- Open a cited page only when the local document still has the referenced version/page; changed or unavailable sources show an error.

## Wiring handoff

1. Register `DOCUMENT_SCHEMA_V1` in the shared database registry and inject the connection into `DocumentSqliteStore`. This feature does not open another production database or apply its own migration automatically.
2. Capture the current owner/session generation in `DocumentSession`; invalidate it immediately on logout/switch/delete.
3. Mount `DocumentsScreen` with `DocumentService`. `onSelectedContent` hands local content to the owning chat/calendar/cloud integration; selection itself never uploads.
4. Native extraction lives in `apps/mobile/modules/documents` (Kotlin Expo module `LensDocuments`, autolinked from `modules/`). Use `createNativeDocumentSource({ binding: LensDocuments, uri, createTaskId })` per picked file and `createDeviceSampler({ binding: LensDocuments, isForeground })` as `sampleDevice`. `inspect()` copies the file to private cache while hashing it, checks real bytes (≤25,000,000), signature (PDF/JPEG/PNG/WebP), page count (≤50), locked/corrupt PDFs and image dimensions (≤100 MP) and refuses when free space is below source + 64 MiB. `extractPage()` renders/decodes within the policy's long-edge/pixel budget, runs on-device ML Kit Latin OCR (30 s timeout) and recycles bitmaps; `release()` deletes the private copy. A development build is required (Expo Go has no module; `LensDocuments` is then `null` and text import still works).
5. Supply fresh device readings. Missing sensors are `null`, battery is percent 0–100 and RAM is bytes. Do not treat total RAM as free RAM, infer temperature in degrees or send metrics to AI.
6. Inject SHA-256 when building RAG chunks, e.g. through the existing Expo Crypto dependency. Use exact UTF-8 text. `createRagChunks` only prepares a contract; it does not authorize upload or call embedding/retrieval.
7. Before indexing, recheck current owner/version/consent and eligibility. Editing increments the document version; callers must invalidate old index/citation references through the existing contracts.
8. Account deletion must invalidate/cancel first and await store `deleteAll(ownerId)` before declaring local deletion complete. Remote index/job deletion remains a separate acknowledged operation.
9. `RagIndexService` needs a `RagIndexClient` bound to the index API (Phát's endpoint, Tâm's job runtime). Call `forget(documentId)` after every edit/delete; `cleanup_pending` means the remote removal was not acknowledged yet. Call `reset()` on logout/owner switch.
10. Pass stable `importTools` to `DocumentsScreen`: `pickFiles()` opens the system picker and returns `PickedFile[]` (empty on cancel); `createController(onChange)` returns a new `DocumentImportController` using that callback, the current document session, `DocumentProcessor`, fresh device readings and `createNativeDocumentSource`. The panel cancels its controller and invalidates pending picker results when DocumentService or importTools changes. Controller admission still checks 3 files/25 MB/50 PDF pages, then native inspection checks actual bytes. No picker/processing callback authorizes upload. Recreate session-bound tools on owner switch. Root picker/package wiring remains Tâm's integration task.
11. Pass stable `ragTools` (`service: RagIndexService`, `requestConsent(content): Promise<RagIndexConsent | null>`) and `onAskDocument` to enable the checked-page RAG panel. It previews selected text locally before asking for provider disclosure/consent; consent must name the same document/version/pages. A changed page set requires consent and removal of the previous index before replacement; failed cleanup blocks preparation and has an explicit retry. No automatic polling or resubmission occurs. The combined `ChatDocumentsScreen` already wires the chat transition and source-page navigation.
12. `openPage` is an optional `{ documentId, version, page }` citation target; DocumentsScreen rechecks owner-scoped storage, version and page availability before selecting it. Do not use it to skip the chat citation allowlist. Reset RagIndexService on logout, invalidate sessions immediately and recreate owner-bound services/tools as described above.
13. Correction drafts live in optional `editorDrafts` fields in the existing document payload, so existing database registration/cleanup already covers them. `saveEditorDraft(id, version, page, text, expectedRevision)` and `discardEditorDraft(id, page, expectedRevision)` preserve canonical content and use conditional writes. To apply from an editor, call `editPage(..., { expectedRevision, consumeEditorDraft: true })`; consumption requires a revision and clears only the applied page's draft in the same write. Ordinary `editPage` callers leave saved drafts intact so they can be reviewed after another correction. DocumentsScreen wires these operations, status, restore, discard and explicit conflict review directly. No root callback or new migration is needed for this feature.

14. Device warnings: pass `readDeviceStatus={createDeviceStatusReader({ binding: LensDocuments, isForeground })}` (create it once per mount). The native `getNetworkState` needs a rebuilt development APK; older builds read connectivity as unknown.
15. Cloud submission: pass `cloudTools={{ submit: createCloudSubmitter({ runtime, writeText, deleteFile, sha256Hex, createId: randomUUID, now: Date.now, timezone, consentVersion }) }}` with the same `CloudJobRuntime` CloudJobsPanel uses. `writeText` must write exact UTF-8 into app-private cache and return a `file://` URI; the submitter deletes it after upload. Until a processor is registered, jobs stay `waiting_handler` (shown to the user).

## Limits and pending work

Page selections can be explicitly saved with `Save page selection` and restored when reopening a document. The optional `savedPageSelection` lives in the existing owner-scoped SQLite payload, with no new table or migration. Saving changes only revision, never content version or AI consent; saving an empty selection clears it. Canonical edits and newly extracted pages clear saved selections atomically. Conflicting saves retain the visible choices and report an error. Uncommitted checkbox changes remain screen state. A saved selection does not restore an index or authorize cloud submission.

Input text: 50,000 characters/2 MiB. Local document count: 200 with explicit capacity error. Attachment metadata: 3 files, 25,000,000 bytes/file, 75,000,000 total and 50 pages/PDF. Chunks: at most 100, each at most 4,000 characters, without overlap or silent truncation.

Correction drafts have a separate aggregate budget of 50,000 characters/2 MiB across at most 50 available pages per document; empty corrections are valid. The existing 400,000-character serialized document payload cap still applies, including JSON escaping. Exceeding either cap fails visibly and keeps editor text. Drafts preserve exact typed text; application uses the existing newline/BOM normalization. Drafts never enter SelectedContent or RagChunks until applied. The screen labels unsaved typing and requires `Save correction draft` before closing/restarting; it does not autosave keystrokes.

Device tiers follow the spec/architecture's 4/8 decimal-GB thresholds; the plan still contains older 4/6-GiB examples. Sequential page processing stays enabled on all tiers until real device measurements justify parallelism. The default recovery delay is a configurable initial 30 seconds, not a measured Android performance claim.

Native extraction: Android 15/API 35+ reads original PDF text through `PdfRenderer.Page.getTextContents()` before allocating a bitmap. Text blocks retain platform order and are joined with newlines, with a 50,000-character page limit; overflow fails visibly instead of truncating or retrying through OCR. Pages with no non-whitespace text and Android API 34 or older retain bounded ML Kit OCR. A PDF may therefore contain both `text` and `ocr` pages. A page containing both text and images uses its text layer only; image text on that same page is not merged, and complex reading order still needs review. No PDF library or network service is added. ML Kit tasks cannot be interrupted mid-page: cancel takes effect at the next checkpoint. Actual PDF extraction and OCR accuracy still require Android device acceptance.

Pending: root wiring, development build + real-device run of the native module, Gradle/ML Kit size review with Phát's release checks, picker integration, durable unfinished text-import forms, server atomic quota reservations, remote cleanup acknowledgements and real-device benchmarks. Processor mocks do not prove OCR accuracy or that native tasks stop promptly. Uncommitted typing remains screen state; explicitly saved page selections/corrections, committed pages and saved chat drafts are durable.

Import-panel resume retains the picked URI for the mounted batch. After a cold start, root must run `DocumentService.recover()` once after restoring a valid session and before starting new work (not while a foreground processor is active). In Documents, select a partial/paused/failed document and use `Choose original file and resume`. The panel accepts exactly one new picker result and calls checksum-checked resume with the existing document ID. It preserves saved-page counts even when a different file is rejected, never re-extracts completed pages, and never creates another record for this resume. Native source grants and URI readability must be checked on Android; this is foreground processing.

## OCR page measurement

Ten synthetic A4 scans (`androidTest/assets/ocr-pages.json`) are read at three image budgets. Accuracy uses the first round, time the median of the other two. An emulator run takes about ten minutes.

```sh
adb shell am instrument -w -r -e pages true com.githotlens.documents.test/com.githotlens.documents.DocumentSmokeInstrumentation > ocr.txt
node scripts/dev/ocr-pages.mjs ocr.txt ocr.json
```

API 36 emulator, 25/12/2026: words read with every mark 623/638 at 2.0 MP, 622/638 at 1600 px, 623/638 at 1.3 MP; ignoring marks, 638, 637 and 637. Page bitmap 7.99, 7.24 and 5.19 MB; time did not differ (3.7–3.8 s). Saving mode therefore uses 1.3 MP for scanned PDF pages. Of 23 misread event titles, the title suggestion restored 12 and never proposed a wrong word. Physical phones are not measured.

## Verification

```sh
npm run mobile:check
npm run verify
```

Tests use real Node SQLite, synthetic source adapters, Unicode text/checksums and fake device states. They cover stale updates, cross-owner access, deletion/late-response races, exact limits, checkpoints, resume/source matching and citation allowlists. They do not certify Expo device behavior or AC-24/AC-25/AC-16 acceptance.

STORE-RULES: reviewed. Relevant rules: DEVICE-01, FILE-01, SEC-02, DATA-01 and UI-01–04. No release-readiness JSON or completed-work claims are changed.

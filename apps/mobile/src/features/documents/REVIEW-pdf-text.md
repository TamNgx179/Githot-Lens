# PDF text extraction — Thanh, 02/11/2026

## What changed

STORE-RULES: reviewed. Week 3 text PDFs now use Android API 35+ `PdfRenderer.Page.getTextContents()` before rendering a bitmap. Blank text falls back to existing bounded OCR. API 24–34 and images retain OCR. Native capability reporting reflects the runtime SDK. The JS adapter preserves `text` provenance for PDFs, rejects it for images and maps text overflow to the existing visible `TEXT_TOO_LONG` error. No new dependency, schema, provider or worker change.

## Why

Reading original characters avoids OCR substitutions and bitmap allocation for text PDFs. Platform text-block order is retained with newline separators. The 50,000 UTF-16-character limit includes separators and fails before building an oversized combined string. Cancellation is checked before extraction and after text retrieval; renderer/page handles close through `use` even on failure. FILE-01, DEVICE-01, SEC-02 and DATA-01 apply. Nothing here grants consent or uploads a document.

## Verification evidence

- `:documents:compileDebugKotlin :documents:testDebugUnitTest --offline --console=plain`: passed using the existing user Gradle cache and Android SDK 36. JVM bitmap tests remain regression checks; they do not execute framework PDF extraction.
- `npm.cmd run mobile:check`: TypeScript passed; 70 logic suites / 666 tests passed; UI 17 suites passed, 1 failed (279 passed / 1 failed). The existing timezone-setting test expects New York UTC−04 regardless of date; on 02/11 it is UTC−05. Full mobile check therefore remains failing.
- New adapter cases preserve Vietnamese original text and mixed text/OCR page methods, reject image text-layer output and propagate native overflow. Existing malformed method/page, abort, release and processor checkpoint tests pass.
- `npm.cmd run rules:check`: passed. These static checks do not establish release readiness.
- No Android device acceptance claimed. ADB could not initialize its user directory under the current shell configuration.

## How to re-test

Rebuild the development APK; Expo Go cannot load this module. Use synthetic/public PDFs only. Record device/API/build, input checksum, elapsed time per page, result method and character accuracy, with no private document content in logs.

| Case | Expected result |
| --- | --- |
| API 35+, selectable text PDF | `text`; accents/numbers preserved; no OCR bitmap path |
| API 35+, scan without text layer | `ocr`; existing pixel budget and checkpoints |
| API 35+, text page followed by scan page | first `text`, second `ocr`; original page numbers |
| API 24–34, text PDF | `ocr`; no unsupported API invocation |
| Blank PDF page | OCR fallback; blank result remains valid |
| Text layer over 50,000 characters | visible `TEXT_TOO_LONG`; no truncation or OCR retry |
| Password/corrupt PDF | existing locked/invalid error; no persisted partial source copy |
| Stop during extraction, then resume | checkpoint retained; original checksum required |
| One page with text and an image containing text | only text layer returned; explicitly review missing image text |

Complex columns, incomplete/incorrect hidden OCR layers and image text embedded on a text-bearing page remain limitations. Extraction does not combine OCR with an existing text layer. A user may correct extracted text in the existing page editor. API ≤34 still needs a separate library decision if direct text extraction is required there.

Rollback: revert this slice together (native module, adapter, error allowlist and tests). Existing documents already support `method: 'text'`, so no data migration is required. No commit, push, deployment or release gate approval is implied by this evidence.

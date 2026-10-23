## What changed

STORE-RULES: reviewed.

Thanh: add confirmed deletion of the selected local conversation and plain-text reply copying through an optional async clipboard adapter. Ignore delete confirmations after leaving the screen, changing service/session or selecting another conversation, including switching away and back. Discard late clipboard results from an earlier service lifecycle. Preserve local composer text on deletion, prevent duplicate pending deletion, and clear previous success notices before another operation. Add the composer's accessible label and 11 UI regression tests.

## Why

Product spec section 3 includes local history and reply copying. BR-06 requires owner/session isolation; BR-25 requires safe text rendering. Architecture keeps chat history in owner-scoped mobile SQLite. Changes remain within Thanh's chat feature; root/native clipboard injection is handed off to Tâm.

## Verification evidence

20/10/2026: dependencies installed with `npm.cmd ci --ignore-scripts --no-audit --no-fund` in `.harness/verify-history-actions`, a copy of current tracked source plus this change, using the unchanged repository lockfile. This avoids Windows EPERM on the original node_modules directories. Copied installed dependencies back without deleting directories; mobile typecheck then also passed in the original workspace. No package manifests or lockfile changed.

`npm.cmd run verify` in that source copy passed static store-rule checks, mobile typecheck, 55 mobile service suites / 552 tests, 3 mobile UI suites / 198 tests (including all 11 new history-action tests), and backend build. It stopped at backend integration setup because Docker is not running and the isolated Calendar Redis cannot start. Full verify is therefore not passing.

Separately, `node --experimental-vm-modules ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath test/chat.spec.ts test/chat-http.spec.ts` in the copy's apps/backend passed 2 suites / 26 tests. `npm.cmd run dev:check` passed all 3 tests. `git diff --check` passed.

UI-01–04, SEC-02 and DATA-01: UI tests exercise exact plain-text copying, acknowledgement/failure, missing clipboard adapter, confirmed deletion, draft preservation, write failure, duplicate confirmation, unmount, conversation switching and service lifecycle changes. Native clipboard, delete-dialog accessibility and Android layouts remain unverified.

## How to re-test

Start Docker Desktop and run `npm.cmd run verify`. For the new UI tests alone: `node node_modules/jest/bin/jest.js --config apps/mobile/jest.ui.config.cjs --runInBand --testPathPatterns=chat-history-actions`. Mount ChatScreen with an async `copyText` adapter: copy a complete/partial reply, verify exact plain text, reject the adapter and verify an error with no success notice. Without the adapter, the copy button must be absent.

Select a saved conversation, cancel deletion and check history remains. Confirm deletion and reopen history to check removal. Switch conversation/service while confirmation is open: the old confirmation must do nothing. Simulate a storage failure and ensure no deletion success is shown. Check EN/VN, keyboard, font scaling and TalkBack on Android.

Rollback: revert the ChatScreen and README changes and remove the new UI test and this review note. No schema, API, dependency version or remote data changes are involved.

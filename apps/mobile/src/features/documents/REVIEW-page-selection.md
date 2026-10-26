## What changed

DocumentsScreen now saves and restores explicit local page selections in the existing owner-scoped document payload. Empty selections clear the saved value. Content edits and extraction checkpoints invalidate it atomically. Saves check session, content version and revision. Failed writes keep visible choices. SQLite validates saved page references, and snapshots deep-copy them.

The current working changes also add confirmed document deletion: failed index cleanup keeps the local document for an explicit retry. Cloud jobs remain separately managed.

## Why

Thanh's week 2 page selection and week 5 recovery work require users to resume document work. Previously all checkbox choices disappeared on screen remount. This follows product-spec BR-06/09 (owner/session isolation and separate upload consent), architecture “Luồng 3 — Ảnh/PDF trên máy” and its checkpoint/local storage boundaries. No root, API or worker contract changes; no schema migration. Optional payload fields remain backward compatible. Feature ownership stays with Thanh.

## Verification evidence

`npm.cmd run mobile:check`: exit 0; TypeScript passed; 63 service suites / 611 tests and 14 UI suites / 252 tests passed. Includes SQLite persistence through a new service, stale/foreign-owner rejection, content-edit and resumed-extraction invalidation, invalid payload rejection, UI remount, disk failure and deletion cleanup retry.

`npm.cmd run rules:check`: exit 0; 3 validator tests passed and static store rules passed. `git diff --check`: exit 0. Synthetic test data only; no provider calls or device performance claims. Android cold start, accessibility/layout and native SQLite still need device verification. Root integration and remote index discovery after cold start are outside this change. Roll back by reverting these feature changes; existing optional payload data needs no migration.

## How to re-test

Run the commands above from the repository root. On Android, import a multi-page document, check pages and press Save page selection. Restart the app and reopen that document: saved pages should be checked, with no upload or AI request. Uncheck all and save to clear. Edit canonical page text or resume extraction of a partial document: the previous selection must be cleared. Simulate a storage failure and verify the screen retains choices without claiming a successful save. Confirm document deletion with an unavailable index API: keep the document and show cleanup pending; retry after restoring access.

Another technical member must review before merge. This file prepares review locally; no remote PR or Android acceptance is claimed.

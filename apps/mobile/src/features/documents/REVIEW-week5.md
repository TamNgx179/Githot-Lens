## What changed

Connected DocumentProcessor to DevicePolicyController: safety reductions are immediate, and increasing OCR load requires 30 seconds of safe sampled readings. Every resumed source starts conservatively even with a newly created processor after cold start. Sequential processing, original-source checksum checks and durable page checkpoints are retained.

Zero free bytes now produces a low-storage warning instead of an unknown reading. Invalid disk readings block imports. Native copying checks available space while writing; each native page checks the 64 MiB reserve. Image subsampling now respects both the edge and pixel budgets before bitmap allocation. Bitmap cleanup also covers PDF render and image transformation failures.

## Why

Thanh week 5 requires adaptive image/PDF processing, heat/battery/storage warnings and pause/resume/recovery. The previous processor bypassed the existing hysteresis controller, and image decoding could exceed its budget before scaling. This implements product-spec device adaptation and recovery requirements, BR-06/09 (owner/session and separate upload consent), and architecture “Luồng 3 — Ảnh/PDF trên máy” / “DevicePolicy và attachment admission”. No root, worker, provider, upload consent or database schema changes. The existing cloud submission handoff remains owned by its runtime integration.

## Verification evidence

Native `:documents:compileDebugKotlin --offline --console=plain`: exit 0. Native `:documents:testDebugUnitTest --console=plain`: exit 0; BitmapBudgetTest reports 4 tests, 0 failures/errors. Initial offline unit-test attempt needed uncached Android runtime artifacts; the online rerun downloaded them and passed. JUnit is test-only and adds no app runtime dependency.

Mobile tests cover reduced limits through recovery, sudden heat between pages, source release, disk-full checkpoints, explicit resume without duplicate pages, cold-start processor recovery and exhausted/invalid disk readings. Device thresholds remain initial values, not benchmark results. `adb devices` returned no connected devices, so this change does not claim measured OCR accuracy, RAM, battery or real-device lifecycle acceptance.

Final `npm.cmd run mobile:check`: exit 0; TypeScript passed, 63 service suites / 619 tests and 14 UI suites / 252 tests passed (871 total). `npm.cmd run rules:check`: exit 0, 3 tests and static checks passed. `git diff --check`: exit 0.

Rollback: revert the feature changes; no data migration or server rollback is needed. Another technical member must review before merging. This is a local review description, not a remote PR or approval.

## How to re-test

Run `npm.cmd run mobile:check` and `npm.cmd run rules:check` from the root. From `apps/mobile/android`, set GRADLE_USER_HOME to the existing user cache and run `gradlew.bat :documents:testDebugUnitTest --console=plain`.

For device acceptance, use a rebuilt Android development app and synthetic documents. Check each RAM tier (≤4 GB, >4–8 GB, >8 GB), battery below 20%, battery saver, available space, background/foreground and safe thermal test conditions. Confirm per-page checkpoints, explicit resume from the next page and checksum rejection of a replacement file. Force-stop only after a checkpoint, reopen with root document recovery and choose the original file. Record build/device/API, time per page, peak RAM and battery delta; compare the same input at fixed and adaptive limits. Never mark these measurements passed without a connected-device run.

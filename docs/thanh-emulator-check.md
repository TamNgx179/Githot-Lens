# Thanh — Android emulator check, 02/11/2026

## Environment and setup

Installed Android Emulator and `system-images;android-36;google_apis;x86_64` in the existing user Android SDK. Created the separate `Lens_API_36` AVD; no existing AVD or device data was deleted. Android 16/API 36, x86_64, WHPX acceleration. The stable configuration on this host was headless, GPU host, Vulkan disabled, 1 GB guest RAM, 2 cores and 480×800 screen. Software GPU attempts did not produce a stable boot. This configuration supports smoke tests, not representative phone RAM/battery/thermal measurements.

Built and installed the development APK using `:app:assembleDebug -PreactNativeArchitectures=x86_64 --offline`. App process started, Metro served the Android bundle, the development-client introduction was dismissed, and the login screen was visible. ADB forwards emulator localhost ports 3000 and 8081 to the host. No real account was used and no AI/cloud/calendar operation was performed. Docker Desktop was not running; a backend listener was not established by this smoke run.

## Native verification

Built `:documents:assembleDebugAndroidTest -PreactNativeArchitectures=x86_64 --offline`. Installed the generated test APK and ran:

```powershell
adb -s emulator-5554 shell am instrument -w -r com.githotlens.documents.test/com.githotlens.documents.DocumentSmokeInstrumentation
```

The runner creates a synthetic two-page PDF and synthetic image in the test process. It directly exercises the production PDF text extraction helper and bundled ML Kit OCR with real Android APIs; it does not use a mocked native binding.

| Check | Result |
| --- | --- |
| Original PDF text, including invoice number | Passed |
| Blank PDF page returns no text, enabling caller OCR fallback | Passed |
| Repeated page/renderer opening and closing | Passed |
| Bundled on-device OCR reads synthetic image digits | Passed |

Raw result: `checksPassed=4`, `sdkInt=36`, `INSTRUMENTATION_CODE: -1` (success). One warm run reported 95 ms for the text/blank PDF checks and 2,015 ms for OCR. These are individual synthetic smoke timings, not a benchmark, average, phone performance result or adaptive/fixed comparison.

Local evidence (ignored by Git): `.harness/emulator-native-results.log`, `.harness/emulator-native-test-build.log`, `.harness/emulator-build.log`, `.harness/emulator-metro.log`, `.harness/emulator-login.png` and `.harness/emulator-ui.xml`.

## Re-run

Run VS Code task `Lens: Start emulator`, or:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/dev/android-emulator.ps1
```

`Lens: Run Android` now depends on emulator startup/port forwarding, uses `npm.cmd` on Windows and inherits the configured JDK instead of a missing hardcoded JDK path. The emulator runs headless; screenshots and ADB remain available. Keep Metro running while using the development app. The instrumentation APK can be rebuilt/run without backend login.

## Remaining acceptance

This verifies boot, APK installation, JS startup and native extraction on API 36. It does not establish authenticated chat/RAG/calendar end-to-end, real AI behavior, native checkpoint recovery through the production UI, API ≤34 fallback, accessibility, or physical-device thermal/battery behavior. Weeks 4–5 retain those acceptance items. No release gate is marked verified and no push/deploy was performed.

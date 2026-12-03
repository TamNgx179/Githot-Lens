# Bàn giao phần Phát — tuần 6

Nhánh `feat/phat-week6` (từ main `a2a9978`, 03/12/2026). Phạm vi theo bảng IE307 tuần 6: kiểm tra đăng nhập, phân quyền quản trị, bảo vệ thao tác nhạy cảm và nhật ký thay đổi; kiểm tra bản Android phát hành, thư viện native và quy trình triển khai/phục hồi; hoàn thiện hướng dẫn xử lý sự cố. Khớp dòng Phát tuần 6 trong [kế hoạch](implementation-plan.md#tuần-6--bảo-mật-và-cửa-hàng) (Admin MFA/CSRF/audit; drill; release SDK/16 KB/dependencies; runbook).

| Đầu việc | Trạng thái | Bằng chứng |
| --- | --- | --- |
| Đăng nhập + phân quyền admin | Đã kiểm; **bổ sung MFA TOTP bắt buộc** (khoảng trống AC-12 từ tuần 4) | `platform-admin/mfa/`, `admin-mfa.spec.ts` (12 test), `admin-week4`/`phat-week5` chạy lại đạt |
| Bảo vệ thao tác nhạy cảm | Step-up: mọi thao tác ghi cần mã trong 15 phút; chống dùng lại mã; khóa sau 5 lần sai | `AdminMfaGuard`, test step-up/replay/lockout |
| CSRF phiên web admin | Đã kiểm, không cần sửa: cookie chỉ ở `/v1/auth`, cần header riêng + origin chính xác; route admin chỉ nhận bearer trong bộ nhớ | test CSRF trong `admin-mfa.spec.ts`, `auth.spec.ts` |
| Nhật ký thay đổi | Thêm `mfa.enable`, `mfa.lock`, `mfa.reset`; audit vẫn ghi cùng transaction, không chứa secret | `admin-audit.service.ts`, `scripts/admin/reset-mfa.mjs` |
| Bản Android phát hành + thư viện native | Xem mục [Android](#bản-android-phát-hành) | `scripts/quality/android-artifact-check.mjs` |
| Dependencies | `npm audit` xem mục [Dependencies](#dependencies) | |
| Triển khai/phục hồi | Kiểm trên VPS thật (chỉ đọc) + bộ fault test; **chưa** chạy drill mới trên prod | mục [Triển khai](#triển-khai-và-phục-hồi) |
| Hướng dẫn xử lý sự cố | Mới | [runbook-su-co.md](runbook-su-co.md) |

## MFA quản trị (AC-12)

- **TOTP RFC 6238** (SHA-1, 6 số, 30 giây, lệch ±1 bước), tự viết bằng `node:crypto`, không thêm dependency. Kiểm bằng vector chuẩn RFC 6238/4226.
- **Bắt buộc với mọi vai trò admin.** Chưa bật → chỉ gọi được `GET /v1/admin/me` và `/v1/admin/mfa/*`; mọi route khác 403 `MFA_SETUP_REQUIRED`.
- **Gắn với phiên:** xác thực đặt `adminMfaAt` trên chính `AuthSession`; phiên mới phải nhập mã, logout/logout-all/đổi mật khẩu (thu hồi phiên) làm mất trạng thái. Hiệu lực đọc 12 giờ.
- **Step-up:** mọi request không phải GET (đổi cờ, triage báo cáo, mở lại provider) cần mã nhập trong 15 phút gần nhất, nếu không 403 `MFA_STEP_UP_REQUIRED` và không thay đổi gì. Web admin tự mở hộp nhập mã rồi gửi lại request đúng một lần.
- **Chống dùng lại:** lưu bước thời gian cuối cùng đã nhận, cập nhật nguyên tử; cùng một mã không qua hai lần (kể cả hai request đồng thời).
- **Khóa:** 5 mã sai liên tiếp → 429 `MFA_LOCKED` 15 phút, ghi audit `mfa.lock`. Mã đúng trong lúc khóa vẫn bị từ chối.
- **Đăng ký:** secret 160 bit, trả một lần (khóa + `otpauth://`), lưu mã hóa AES-256-GCM với khóa HKDF từ `JWT_ACCESS_SECRET` (nhãn riêng); không có env mới. Đăng ký treo quá 10 phút hết hạn. **Không thay được factor đã bật từ web** (người lấy được mật khẩu không tự gắn điện thoại của mình); reset chỉ bằng `scripts/admin/reset-mfa.mjs` trên máy chủ, ghi audit `mfa.reset` và xóa trạng thái xác thực của mọi phiên.
- Xóa tài khoản xóa luôn `admin_mfa` trong cùng transaction.
- Web admin: màn bật MFA (khóa nhóm 4 ký tự, link mở app xác thực, không QR để khỏi thêm thư viện), màn nhập mã, hộp step-up; banner "MFA chưa triển khai" đã bỏ.

Giới hạn: không có mã khôi phục dự phòng (mất máy → reset trên server); thu hồi vai trò vẫn là cách khóa nhanh nhất khi nghi lộ. Prod hiện **chưa bật** `LENS_ADMIN_UI`, nên chưa có admin nào đăng ký trên VPS.

## Đăng nhập, phân quyền, CSRF — kết quả rà soát

| Kiểm tra | Kết quả |
| --- | --- |
| Đăng ký/sửa hồ sơ cấp được admin? | Không (DTO chặn `roles`, test `admin-week4`) |
| Thu hồi vai trò có hiệu lực ngay? | Có, vai trò đọc lại mỗi request; RolesGuard chạy trước MFA nên vai trò thu hồi luôn thắng |
| Viewer ghi được? | Không, 403 `ROLE_FORBIDDEN` |
| CSRF | Cookie refresh `__Secure-`, HttpOnly, SameSite=Strict, `Path=/v1/auth`; refresh/logout cần `X-Lens-Client` (form chéo site không đặt được) và Origin nằm trong `WEB_ORIGINS`. Route admin bỏ qua cookie (401 khi chỉ có cookie); CORS không trả `Access-Control-Allow-Origin` cho origin lạ |
| Rate limit đăng nhập | Có sẵn ở `/v1/auth` (theo IP thật khi `TRUST_PROXY_HOPS=1`, prod đang đặt 1) |
| Audit | Ghi cùng transaction với thay đổi (audit lỗi → không lưu); chỉ metadata; giữ 400 ngày; không có route xóa/sửa audit |

## Bản Android phát hành

Build release thật từ main `a2a9978` + nhánh này (JS không đổi so với main), `expo prebuild` rồi `./gradlew :app:assembleRelease :app:bundleRelease`, JDK 21, NDK 27.1, 30 phút 20 giây. Ký bằng **keystore QA tạm** (RSA 3072, hạn 30 ngày, chỉ nằm trong thư mục tạm của máy build, không commit) qua đúng bốn biến `LENS_UPLOAD_*`; guard ký release chấp nhận và Gradle không fallback sang khóa debug. Đây **không** phải AAB ký bằng khóa upload thật (chủ tài khoản giữ, phần Tâm tuần 8).

| Artifact | Kích thước | SHA-256 |
| --- | --- | --- |
| `app-release.aab` | 90,5 MB | `c35ae969bced90ef1ae1026f73b09f66c071a3bb1b24b7a066624104bdcaeaee` |
| `app-release.apk` (universal) | 150,5 MB | `bb33cd70ee76264059c8355466231744aee6634d2d841950acb15d9c7ea0dd8e` |

Kết quả `npm run release:artifact` (công cụ mới, 5 test) và `aapt2`/`apksigner`:

- `com.githotlens.app` 0.1.1 / versionCode 2, minSdk 24, **targetSdk 36** (≥ 35 Play yêu cầu), `debuggable=false`, chữ ký V2 hợp lệ (chứng thư QA).
- 4 ABI, 92 thư viện native (23/ABI). **Mọi `.so` 64-bit (arm64-v8a, x86_64) có PT_LOAD căn 16 KB**; trong APK các `.so` để không nén và zipalign 16 KB → đạt yêu cầu 16 KB page size. 32-bit (armeabi-v7a, x86) căn 4 KB — ngoài phạm vi yêu cầu.
- Thư viện native arm64: React Native/Hermes (`libreactnative`, `libhermesvm`, `libhermestooling`, `libjsi`, `libfbjni`, `libc++_shared`), Expo (`libexpo-modules-core`, `libexpo-sqlite`), Nitro (`libNitroModules`, `libNitroGoogleSignin`), ML Kit OCR (`libmlkit_google_ocr_pipeline`), Fresco (`libimagepipeline`, `libnative-filters`, `libnative-imagetranscoder`, `libgifimage`, `libstatic-webp`), screens/svg/safe-area codegen, `libdatastore_shared_counter`, `libzstd-kmp`.

Phát hiện cần chủ phần việc quyết định (không tự sửa trong lượt này):

| Mục | Quan sát trên manifest release | Đề xuất / chủ |
| --- | --- | --- |
| `SYSTEM_ALERT_WINDOW` | Có trong `src/main` do template prebuild, nên lọt vào release | Gỡ khỏi release (chỉ cần cho dev menu) — Tâm (root/AAB) |
| Scheme `exp+githot-lens` | Của `expo-dev-client`, có trong release | Cân nhắc build release không kèm dev-client — Tâm |
| `allowBackup=true` | Có rule loại SecureStore, nhưng SQLite (chat/tài liệu) vẫn có thể vào Google backup | Đối chiếu Data safety/privacy — Nam + Thanh |
| `READ/WRITE_EXTERNAL_STORAGE` | Quyền cũ từ thư viện | Giới hạn `maxSdkVersion` hoặc gỡ — Tâm/Thanh |
| `SCHEDULE_EXACT_ALARM`, `USE_BIOMETRIC`, quyền badge launcher | Từ nhắc lịch LOCAL, SecureStore, expo-notifications | Khai báo/giải thích khi nộp Console — Nam |
| Receiver exported `LocalReminderLifecycleReceiver`, `LocalReminderReceiver` | Cần cho broadcast hệ thống; handoff Tâm ghi payload không dùng làm quyền | Giữ, ghi vào SEC-PERM |

## Dependencies

`npm audit --omit=dev` lúc bắt đầu: 26 (2 critical, 8 high, 16 moderate). `npm audit fix` bị chặn bởi xung đột peer `jest-expo` ↔ `@react-native/jest-preset` ở workspace mobile; **không** dùng `--force`/`--legacy-peer-deps`.

Đã nâng trong nhánh này (backend runtime, đều trong cùng major):

| Gói | Trước → sau | Lỗ hổng được đóng |
| --- | --- | --- |
| `@nestjs/common/core/platform-express/testing` | 12.1.2 → 12.6.3 | `multer` 2.4.0 → 2.5.0 (DoS khi upload bị ngắt) |
| `body-parser` (qua express) | 2.3.0 → 2.4.0 | DoS với body nén có byte thừa |
| `mongoose` / `mongodb` | 9.11.0 / 7.7.0 → 9.13.2 / 7.9.1 | `sanitizeFilter` mức connection, discriminator key |
| `nodemailer`, `qs` | 10.0.15 → 10.6.3, 6.16.0 → 6.17.1 | addressparser, `qs.stringify` DoS |

Sau nâng: 20 (2 critical, 4 high, 14 moderate), **không còn mục nào trong đường chạy của API/worker**:

- `@expo/cli` và cây con (`node-forge`, `ws`, `zod`, `glob`, `minimatch`, `xcode`, `uuid`, `terser`…): công cụ dev/build của Expo, không đóng gói vào APK/AAB. Sửa cần nâng Expo SDK — để sau khi khóa bản.
- `cross-spawn` (critical): qua `argon2` → `cross-env`, chỉ chạy lúc cài đặt; lỗi chỉ xảy ra khi spawn file `.bat` trên Windows.
- `websocket-driver` (critical) và `gaxios`/`google-gax`: qua `firebase-admin` (Realtime Database/Firestore). Backend chỉ dùng FCM, không mở kết nối Realtime Database. Theo dõi bản `firebase-admin` mới.

## Triển khai và phục hồi

Đọc trực tiếp VPS ngày 03/12/2026 (không thay đổi gì):

- backend + worker chạy `a2a9978`, backend `healthy`, readiness local `ready`; Mongo 7.0.24, Redis 7.4.2 chạy 5 tuần không restart.
- Catalog `.releases.json` đúng 5 bản (`a2a9978`, `a976e2e`, `fad8ade`, `2fbcf3c`, `7cdb606`), bản trước cho rollback là `a976e2e`.
- `LENS_EDGE=host-proxy`, `TRUST_PROXY_HOPS=1`, `FCM_ENABLED=true`, `AI_PROVIDER=codex`; file trong `secrets/` đều `600`, thư mục Codex/Firebase `711` thuộc uid container.
- RAM khả dụng ~1,8 GB (đủ candidate 256m + 64 MiB); swap đã dùng 2,1/4 GB. **Ổ đĩa 85%** (còn 4,3 GB) — cần theo dõi trước các lần pull image tiếp theo (runbook mục 8).

Fault test tự động (AC-13) đã có và chạy lại 32/32: candidate không ready (khởi động lỗi), thiếu RAM, pull lỗi, bản mới lỗi sau khi thay → tự quay về, quay về cũng lỗi → `rollback_failed` exit 2, rollback thủ công sang bản đích lỗi → khởi động lại bản đang dùng, giữ ≤5 image và không đụng repository khác; preflight kiểm mount Codex/Firebase (đường dẫn, read-only, quyền 600) và candidate không ra mạng edge.

**Chưa làm trong lượt này:** drill thật trên prod (rollback qua workflow `action=rollback`, deploy một image cố ý không ready). Cả hai gây thay đổi/gián đoạn ngắn trên VPS đang phục vụ nên cần nhóm đồng ý thời điểm.

## Đã sửa file của người khác (cần chủ sở hữu review)

| File | Chủ | Thay đổi |
| --- | --- | --- |
| `auth/schemas/auth-session.schema.ts` | Tâm | Thêm trường tùy chọn `adminMfaAt` |
| `auth/auth.service.ts` | Tâm | Xóa tài khoản xóa thêm `admin_mfa` trong cùng transaction |
| `reports/controllers/reports.controller.ts` | Phát (tuần 4) | Gắn `AdminMfaGuard` cho route admin |
| `test/admin-week4.spec.ts`, `test/phat-week5.spec.ts` | Phát | Helper `grant` đánh dấu MFA đã xác thực (luồng MFA thật kiểm ở spec riêng) |
| `apps/backend/package.json`, `package-lock.json` | Chung | Nâng `@nestjs/*` 12.6.3 và cập nhật trong range (mục Dependencies) |

## Kiểm tra (03/12/2026, Windows local)

| Lệnh | Kết quả |
| --- | --- |
| `npm run api:build` | Đạt |
| `npm run api:test` (Docker Redis cô lập, Mongo replica set 7.0.24) | 29/29 suite, **474/474 test**, gồm `admin-mfa` (12) — sau khi nâng dependency |
| `npm run mobile:check` | TypeScript đạt; 959 logic + 413 UI test |
| `npm run admin:check` | Typecheck, 11 test, build đạt |
| `npm run rules:check` | 9 test + store rules PASS (gồm 5 test `android-artifact-check`) |
| `npm run dev:check` | 62/62 (gồm 2 test `reset-mfa`) |
| `node --test scripts/deploy/tests/*.spec.mjs` | 32/32 |
| `docker build -f deploy/Dockerfile.backend` | Đạt; chạy uid 1000, có `scripts/admin/reset-mfa.mjs` (dry run chạy được) |
| Build release Android + `npm run release:artifact` | Đạt (mục Android) |

E2E HTTP trên server đã build (`dist`, Mongo tạm, tài khoản giả lập, phiên web với Origin HTTPS): đăng nhập web → `me` = `setup-required`, `status` 403 `MFA_SETUP_REQUIRED` → setup + enable bằng mã TOTP thật → `status` 200 → đổi cờ `ragAnswer` hai lần 200 → mã sai 403 `MFA_CODE_INVALID` → setup lại 409 `MFA_ALREADY_ENABLED` → audit có `mfa.enable`, 2 `flag.update`, `role.update`, không chứa secret → refresh cookie giữ trạng thái `verified` cùng phiên → `reset-mfa.mjs --confirm` → đăng nhập lại `me` = `setup-required`.

**Chưa có:** kiểm giao diện MFA trên trình duyệt (Chrome chặn chứng chỉ tự ký của dev server, extension không thao tác được trang lỗi; UI có typecheck + unit test và luồng API đã E2E); AAB ký khóa upload thật; drill rollback/candidate-fail thật trên VPS; admin web chưa bật trên prod. `release-readiness.json` giữ nguyên trạng thái.

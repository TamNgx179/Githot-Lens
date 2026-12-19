# Phát triển local

Hướng dẫn cấu hình cho source hiện tại. Xem [README](../README.md) để bắt đầu và [triển khai](../deploy/README.md) cho VPS.

## Chạy local

### 1. Chuẩn bị

- Node.js 22.13+, npm, Docker Desktop (Linux containers), Android Studio và Android SDK.
- Cấu hình `ANDROID_HOME`, `JAVA_HOME` phù hợp SDK/JDK của máy; thêm `adb` vào PATH.
- Mở máy ảo có Google Play. Google native cần development build, **không dùng Expo Go**.

Tại thư mục gốc project:

```sh
npm ci
```

Sao chép `apps/backend/.env.example` thành `apps/backend/.env` và `apps/mobile/.env.example` thành `apps/mobile/.env`. Mỗi máy tự điền cấu hình, không cần lấy `.env` của người khác:

- `apps/backend/.env`: bắt buộc điền `JWT_ACCESS_SECRET` ngẫu nhiên ít nhất 32 byte. Có thể tạo riêng trên máy bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Compose cấp sẵn địa chỉ MongoDB và Redis. Google/SMTP chỉ cần khi thử những tính năng đó.
- `apps/mobile/.env`: mẫu dùng `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000` cho máy ảo Android Studio truy cập Docker backend trên máy tính. Nếu dùng `adb reverse tcp:3000 tcp:3000` thì đổi thành `http://127.0.0.1:3000`. Đây là địa chỉ API, không phải khóa bí mật.
- Google: `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` ở mobile phải khớp Web Client ID trong `GOOGLE_CLIENT_IDS` của backend. Android OAuth client đăng ký package `com.githotlens.app` và SHA-1 của bản build; luồng native không dùng Web Client Secret.

Không commit `.env` hoặc khóa bí mật. Dùng các file `.env.example` để xem tên biến.

Không có cấu hình Google/SMTP/FCM vẫn có thể thử đăng ký và đăng nhập email, hồ sơ và xóa tài khoản. Không coi Google sign-in, email xác minh/đặt lại mật khẩu hoặc thông báo là đã chạy nếu chưa cấu hình dịch vụ tương ứng. Bản phát hành phải dùng địa chỉ backend HTTPS thật.

### 2. Backend + database bằng Docker Compose (mặc định)

Mở Docker Desktop ở chế độ Linux containers, cấu hình backend `.env` như trên rồi chạy:

```sh
npm run stack:up
npm run stack:seed
npm run stack:status
npm run stack:check
```

Compose chạy backend, MongoDB replica set và Redis; chỉ API mở trên `127.0.0.1:3000`. Dữ liệu nằm trong named volumes, giữ khi restart/down. `stack:seed` thêm tối đa 2 profile demo, không ghi đè account cũ: `demo@lens.example` / `LensDemo2026!`. Không dùng dataset này trên production. Worker dùng profile Compose `calendar`; bật bằng `docker compose --profile calendar up -d worker`. Tên profile giữ tương thích nhưng consumer đã dùng chung; không thêm worker riêng cho tài liệu/RAG.

`npm run stack:down` dừng stack nhưng giữ dữ liệu; không dùng `down -v` nếu cần giữ DB. Cấu hình này dành cho development trên máy, không phải bản deploy VPS có DB authentication/TLS/backup.

### Backend trên host (tùy chọn)

```sh
npm run api:build
npm run api:start:local
```

API local chạy tại `http://127.0.0.1:3000`. Nếu để trống `MONGODB_URI`, runner tạo MongoDB replica set tạm ở cổng 27018; **dữ liệu mất khi dừng**. Muốn giữ dữ liệu, cấu hình URI tới MongoDB replica set riêng.

### 3. Android

Trong terminal khác, sau khi máy ảo đã mở:

```sh
npm run mobile:android
```

Lệnh build/cài app và mở Metro; lần đầu cần tải dependencies. Những lần sau chỉ cần `npm run mobile:start` nếu không đổi phần native. Sau khi sửa `.env`, dừng Metro cũ rồi chạy `npm run start --workspace @githot-lens/mobile -- --clear` và tải lại app. Nếu dùng địa chỉ `127.0.0.1` cho API, chạy lại `adb reverse tcp:3000 tcp:3000` sau khi khởi động máy ảo.

Muốn xem điện thoại ngay trong IDE: mở `apps/mobile/android` bằng Android Studio, bật **Settings → Tools → Emulator → Launch in the Running Devices tool window**, rồi mở máy ảo tại Device Manager.

### Firebase / thông báo đẩy (FCM)

Thông báo "kết quả sẵn sàng" dùng Firebase project **`githot-lens`** (cùng Google Cloud project với đăng nhập Google), app Android `com.githotlens.app`. Thiếu bước này app vẫn chạy, chỉ không nhận push.

1. Nhờ người quản lý Firebase cấp quyền xem cấu hình app của project `githot-lens`, hoặc cung cấp file cấu hình Android cho người build.
2. Firebase Console → ⚙️ **Project settings** → **General** → app Android `com.githotlens.app` → tải `google-services.json`. Lưu **ngoài repo**, vd `D:\secrets\githot-lens\google-services.json`.
3. Trong `apps/mobile/.env`: `GOOGLE_SERVICES_FILE=<đường dẫn tuyệt đối tới file đó>`.
4. Sinh lại phần native rồi build như bình thường:
   ```sh
   cd apps/mobile
   npx expo prebuild --platform android
   npm run android
   ```
   Không dùng `--clean`: nó tạo lại `android/app/debug.keystore`, đổi SHA-1 nên đăng nhập Google hỏng và không cài đè được app cũ. Phải đặt `GOOGLE_SERVICES_FILE` **mỗi lần prebuild**; thiếu thì APK ra không có Firebase.
5. Kiểm: `android/app/google-services.json` tồn tại và `android/app/build.gradle` có `com.google.gms.google-services`.

Không commit `google-services.json`. **Không bao giờ** tải, gửi hay commit key service account (file JSON có `"type": "service_account"`): key gửi FCM chỉ nằm trên server, xem `deploy/README.md` mục FCM. APK release cần upload keystore riêng (`LENS_UPLOAD_*`, `apps/mobile/plugins/release-signing.gradle`), do người phụ trách phát hành giữ.

### Google Calendar khi phát triển local

Bật Calendar API trong cùng Google Cloud project. OAuth consent dùng External/Testing và thêm test users. Data Access thêm `calendar.calendarlist.readonly` và `calendar.events.owned`. Android client phải đúng package/SHA-1. Web client cho server auth code thuộc cùng project. Không cần API key hoặc public callback cho cấp quyền native. Client secret không đặt trong mobile/Git/chat.

Tự điền `apps/backend/.env` theo `.env.example`:

```dotenv
CALENDAR_ENABLED=true
CALENDAR_GOOGLE_CLIENT_ID=<Web client ID>
CALENDAR_GOOGLE_CLIENT_SECRET=<Web client secret>
CALENDAR_TOKEN_KEY=<32 random bytes encoded as 64 hex characters>
CALENDAR_WEBHOOK_URL=
```

Tạo khóa bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` trong terminal của bạn, lưu local và không gửi vào chat. Giữ khóa qua restart, đổi/mất khóa cần ngắt và cấp quyền lại. Compose tự đặt REDIS_URL cho API/worker. Backend trên host cần Redis thật và tự đặt REDIS_URL phù hợp, không dùng Redis production cho test.

```sh
npm install
docker compose --profile calendar up -d --build --wait
npm run mobile:android
```

`apps/mobile/modules/lens-calendar` được autolink khi tạo/build Android. Không commit folder android sinh tự động. Native module mới cần build lại dev client, không chỉ reload Metro. Chỉ dùng máy ảo đã mở trong Android Studio, không khởi động máy thứ hai.

Trong app, kết nối một nguồn lịch trước khi tạo. Google Calendar đi qua API/worker; Lịch trên máy đi qua Android Calendar Provider. Mọi thao tác ghi cần xác nhận.

### 4. Email local (tùy chọn)

Cấu hình `SMTP_URL`, `MAIL_FROM` trong backend `.env` và cài [cloudflared](https://developers.cloudflare.com/tunnel/downloads/). Chạy lệnh sau **thay cho** `api:start:local`:

```sh
npm run api:start:local:mail
```

Runner mở tunnel chỉ cho trang reset mật khẩu. Giữ terminal chạy khi mở link email; URL tạm thay đổi khi khởi động lại.

## Build Android ký upload

Chủ khóa tự cấu hình bốn `LENS_UPLOAD_*` trong Gradle user properties hoặc môi trường riêng; không in hay commit giá trị. Giữ `google-services.json` đã cấp và đúng OAuth SHA/package. Từ `apps/mobile/android`, dùng JDK Android Studio:

```sh
gradlew.bat :app:assembleRelease :app:bundleRelease --console=plain --max-workers=2
```

Đầu ra: `app/build/outputs/apk/release/app-release.apk` và `app/build/outputs/bundle/release/app-release.aab`. Chạy `npm run release:artifact -- <apk> <aab>` ở gốc repo, kiểm chữ ký/bundle/manifest bằng Android SDK và bundletool. Cấu hình release chặn khóa debug. Trên Windows, script Gradle của Lens đặt `CMAKE_OBJECT_PATH_MAX=240` và staging riêng theo checkout trong `%TEMP%/lens-cxx` để rút ngắn đường dẫn object codegen; không sửa node_modules hoặc tắt new architecture để né lỗi. Đây chỉ là cache build, không chứa khóa ký.

Hai gói phải cùng version/package/source. `release:check` vẫn chặn public store nếu hồ sơ Console/OAuth/provider chưa đạt; build pass không tự mở gate.

## Kiểm thử

Help/FAQ EN/VI nằm trong Hồ sơ, nội dung đóng gói offline. [CLI đánh giá](evaluation/README.md) chỉ kiểm/tổng hợp số đo đã cung cấp, không gọi provider hoặc tạo kết quả giả. Chạy `npm run evaluation:test` để kiểm công cụ.

Policy EN/VI dùng chung nội dung giữa app và Markdown. Sau khi sửa `apps/mobile/src/features/profile/model/policy-content.ts`, chạy `node --experimental-strip-types scripts/quality/policy-docs.mjs --write`, rồi `npm run policy:check`. Trang công khai vẫn phải được host và kiểm riêng.

```sh
npm run verify
npm run release:check
```

`api:test` cần Docker và tự tạo MongoDB replica set/Redis thử riêng. `verify` không thay nghiệm thu Android/provider. Với Node 22.16, `dev:check` cần `NODE_OPTIONS=--experimental-strip-types`; dùng một bản Node 22 được cập nhật cho CI. `release:check` kiểm hồ sơ phát hành, không tự phát hành app.

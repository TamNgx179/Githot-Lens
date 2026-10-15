# Githot Lens

Ứng dụng trợ lý AI dành cho **Android**, hỗ trợ trò chuyện, đọc ảnh/tài liệu và đề xuất lịch. Người dùng kiểm tra, xác nhận trước khi lưu lịch vào điện thoại.

## Tính năng

**Đã có source triển khai:**

- Đăng ký, đăng nhập email và Google native; quên/đổi mật khẩu, quản lý phiên và phân quyền.
- Hồ sơ cá nhân: avatar, tên hiển thị, số điện thoại, địa chỉ.
- Giao diện cam, intro Lottie, chế độ Light/Dark và ngôn ngữ EN/VN.
- Đăng ký token và bộ gửi thông báo FCM; chưa nối vào luồng hoàn tất job.

**Đang ở mức khung/kế hoạch:** chat AI (chạy local dùng Gemini Free; demo giảng viên dùng GPT qua Codex theo cách Hermes Agent, chọn bằng `AI_PROVIDER`), OCR/PDF, RAG, lịch thiết bị và Google Calendar kết nối riêng qua API/webhook, xử lý tài liệu dài bằng Redis/BullMQ, admin và CI/CD. Worker dự kiến chạy riêng, một consumer chung với concurrency 5. Calendar chưa có runtime; Google sign-in hiện tại chỉ xác thực, không cấp quyền lịch.

Project chưa được nghiệm thu bản release hoặc sẵn sàng phát hành Google Play.

## Công nghệ và source

React Native + Expo + TypeScript cho mobile; NestJS + MongoDB cho backend. SQLite dành cho dữ liệu local theo thiết kế; Redis/BullMQ dành cho job server theo kế hoạch.

```text
apps/
  mobile/
    src/app/             # Navigation, providers và runtime
    src/features/        # Màn hình, component và API theo tính năng
    src/shared/          # Component, HTTP client và tiện ích dùng chung
    assets/              # Hình ảnh, icon và animation
    modules/             # Module native của Expo
  backend/
    src/features/        # Module, controller, service, DTO và schema
    src/infrastructure/  # Cấu hình và kết nối database
    test/                # Kiểm thử backend
  worker/                # Khung worker chạy riêng
  admin/                 # Khung giao diện quản trị
packages/                # Khung mã dùng chung
deploy/                  # Khung triển khai
scripts/                 # Công cụ chạy local và kiểm tra
docs/                    # Tài liệu project
```

## Chạy local

### 1. Chuẩn bị

- Node.js 22.13+, npm, Android Studio và Android SDK.
- Cấu hình `ANDROID_HOME`, `JAVA_HOME` phù hợp SDK/JDK của máy; thêm `adb` vào PATH.
- Mở máy ảo có Google Play. Google native cần development build, **không dùng Expo Go**.

Tại thư mục gốc project:

```sh
npm install
```

Tạo các file cấu hình từ mẫu tương ứng:

- `apps/backend/.env`: cấu hình JWT secret ngẫu nhiên, MongoDB và Google/SMTP nếu sử dụng.
- `apps/mobile/.env`: đặt `EXPO_PUBLIC_API_URL=http://127.0.0.1:3000` khi chạy qua `adb reverse`.
- Google: `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` ở mobile phải khớp Web Client ID trong `GOOGLE_CLIENT_IDS` của backend. Android OAuth client đăng ký package `com.githotlens.app` và SHA-1 của bản build; luồng native không dùng Web Client Secret.

Không commit `.env` hoặc khóa bí mật. Dùng các file `.env.example` để xem tên biến.

### 2. Backend + database bằng Docker Compose (mặc định)

Mở Docker Desktop ở chế độ Linux containers, cấu hình backend `.env` như trên rồi chạy:

```sh
npm run stack:up
npm run stack:seed
npm run stack:status
npm run stack:check
```

Compose chạy backend, MongoDB replica set và Redis; chỉ API mở trên `127.0.0.1:3000`. Dữ liệu nằm trong named volumes, giữ khi restart/down. `stack:seed` thêm tối đa 2 profile demo, không ghi đè account cũ: `demo@lens.example` / `LensDemo2026!`. Không dùng dataset này trên production. Worker chưa có processor nên chưa bật.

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
adb reverse tcp:3000 tcp:3000
npm run mobile:android
```

Lệnh build/cài app và mở Metro; lần đầu cần tải dependencies. Những lần sau chỉ cần `npm run mobile:start` nếu không đổi phần native.

Muốn xem điện thoại ngay trong IDE: mở `apps/mobile/android` bằng Android Studio, bật **Settings → Tools → Emulator → Launch in the Running Devices tool window**, rồi mở máy ảo tại Device Manager.

### 4. Email local (tùy chọn)

Cấu hình `SMTP_URL`, `MAIL_FROM` trong backend `.env` và cài [cloudflared](https://developers.cloudflare.com/tunnel/downloads/). Chạy lệnh sau **thay cho** `api:start:local`:

```sh
npm run api:start:local:mail
```

Runner mở tunnel chỉ cho trang reset mật khẩu. Giữ terminal chạy khi mở link email; URL tạm thay đổi khi khởi động lại.

## Kiểm tra và đóng góp

```sh
npm run verify
npm run release:check
```

`verify` chạy kiểm tra source, typecheck, test và build backend; không thay kiểm thử Android thật. `release:check` chặn phát hành khi thiếu bằng chứng nghiệm thu.

Đọc [quy định đóng góp](CONTRIBUTING.md), [rule code/store](docs/store-coding-rules.md) và dùng [mẫu MR](docs/mr-template.md) trước khi gửi thay đổi.

**Mỗi lần vào code phải đọc phần liên quan và làm theo [Spec](docs/product-spec.md) + [Architecture](docs/architecture.md).** Nếu cần đổi thiết kế, thống nhất trước và cập nhật tài liệu trong cùng MR.

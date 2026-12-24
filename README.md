<div align="center">

<img src="deploy/site/icon.png" width="96" alt="Biểu tượng Githot Lens" />

# Githot Lens

**Đọc tài liệu, hỏi AI và biến thông tin thành lịch hẹn.**

**[Tải APK](https://lens.githot.io.vn/download)** · [Trang giới thiệu](https://lens.githot.io.vn) · [Quyền riêng tư](https://lens.githot.io.vn/privacy) · [Điều khoản](https://lens.githot.io.vn/terms)

**Mobile**<br/>
![Android](https://img.shields.io/badge/Android_7.0+-3DDC84?logo=android&logoColor=white)
![React Native](https://img.shields.io/badge/React_Native_0.86-20232A?logo=react&logoColor=61DAFB)
![Expo](https://img.shields.io/badge/Expo_SDK_57-000020?logo=expo&logoColor=white)
![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![Material Design](https://img.shields.io/badge/React_Native_Paper-757575?logo=materialdesign&logoColor=white)
![Lottie](https://img.shields.io/badge/Lottie-00B8A9?logo=lottiefiles&logoColor=white)

**Backend**<br/>
![TypeScript](https://img.shields.io/badge/TypeScript_5.9-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js_22-5FA04E?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS_12-E0234E?logo=nestjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB_7-47A248?logo=mongodb&logoColor=white)
![Mongoose](https://img.shields.io/badge/Mongoose_9-880000?logo=mongoose&logoColor=white)
![Redis](https://img.shields.io/badge/Redis_7.4-FF4438?logo=redis&logoColor=white)
![BullMQ](https://img.shields.io/badge/BullMQ_6-B31B1B)
![JWT](https://img.shields.io/badge/JWT-000000?logo=jsonwebtokens&logoColor=white)

**AI và dịch vụ ngoài**<br/>
![Codex](https://img.shields.io/badge/OpenAI_Codex-412991)
![Gemini](https://img.shields.io/badge/Google_Gemini-8E75B2?logo=googlegemini&logoColor=white)
![ML Kit](https://img.shields.io/badge/ML_Kit_OCR-4285F4?logo=google&logoColor=white)
![Google Calendar](https://img.shields.io/badge/Google_Calendar-4285F4?logo=googlecalendar&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase_FCM-DD2C00?logo=firebase&logoColor=white)
![Zalo](https://img.shields.io/badge/Zalo_Bot-0068FF?logo=zalo&logoColor=white)
![Resend](https://img.shields.io/badge/Resend_SMTP-000000?logo=resend&logoColor=white)

**Admin, kiểm thử và triển khai**<br/>
![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite_8-646CFF?logo=vite&logoColor=white)
![Jest](https://img.shields.io/badge/Jest_30-C21325?logo=jest&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest_5-6E9F18?logo=vitest&logoColor=white)
![Testing Library](https://img.shields.io/badge/Testing_Library-E33332?logo=testinglibrary&logoColor=white)
![Docker](https://img.shields.io/badge/Docker_Compose-2496ED?logo=docker&logoColor=white)
![Caddy](https://img.shields.io/badge/Caddy_2-1F88C0?logo=caddy&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?logo=githubactions&logoColor=white)

</div>

## Mục lục

1. [Giới thiệu](#1-giới-thiệu)
2. [Tải và cài ứng dụng](#2-tải-và-cài-ứng-dụng)
3. [Tính năng](#3-tính-năng)
4. [Kiến trúc](#4-kiến-trúc)
5. [Các luồng chính](#5-các-luồng-chính)
6. [Công nghệ](#6-công-nghệ)
7. [Cấu trúc source](#7-cấu-trúc-source)
8. [API](#8-api)
9. [Giới hạn và rate limit](#9-giới-hạn-và-rate-limit)
10. [Chạy trên máy](#10-chạy-trên-máy)
11. [Triển khai và phát hành](#11-triển-khai-và-phát-hành)

## 1. Giới thiệu

Githot Lens là trợ lý AI trên Android. Người dùng đưa ảnh, PDF hoặc văn bản vào app, kiểm tra nội dung đã đọc được, hỏi đáp theo tài liệu và nhờ AI đề xuất lịch. Lịch cũng có thể tạo bằng cách nhắn cho bot Zalo.

AI chỉ đề xuất. Lịch được lưu vào Google Calendar hoặc lịch trên máy sau khi người dùng xác nhận.

## 2. Tải và cài ứng dụng

| Liên kết | Địa chỉ |
| --- | --- |
| **Tải APK mới nhất** | <https://lens.githot.io.vn/download> |
| Trang giới thiệu | <https://lens.githot.io.vn> |
| Phiên bản đang phát hành (JSON) | <https://api.lens.githot.io.vn/v1/app-release/android> |
| Quyền riêng tư | <https://lens.githot.io.vn/privacy> |
| Điều khoản sử dụng | <https://lens.githot.io.vn/terms> |
| Yêu cầu xóa tài khoản | <https://lens.githot.io.vn/account-deletion> |

**Yêu cầu:** Android 7.0 trở lên, khoảng 150 MB để tải.

1. Mở link tải APK trên điện thoại.
2. Mở file vừa tải. Nếu Android hỏi, cho phép trình duyệt cài ứng dụng.
3. Đăng nhập bằng Google hoặc email.

Có bản mới thì cài đè lên bản cũ, dữ liệu được giữ. Từ bản 0.1.7, app tự nhắc khi có bản cập nhật. App chưa có trên Google Play.

## 3. Tính năng

| Nhóm | Người dùng làm được gì |
| --- | --- |
| **Trò chuyện với AI** | Nhắn tin, đính kèm tệp, chọn tài liệu có sẵn, quản lý hội thoại và project |
| **Đọc tài liệu trên máy** | Nhập ảnh, PDF, văn bản; OCR; kiểm tra từng trang; tiếp tục khi bị gián đoạn |
| **Hỏi đáp theo tài liệu** | Hỏi trên các trang đã chọn, bấm trích dẫn để mở lại trang nguồn |
| **Tài liệu thành lịch** | AI trích lịch thành bản nháp để kiểm tra, sửa rồi xác nhận |
| **Google Calendar và lịch máy** | Tạo, sửa, xóa, lặp lại, tìm trong ngày, cảnh báo trùng giờ |
| **Bot Zalo** | Nhắn riêng hoặc gọi bot trong nhóm để tạo lịch; bot hỏi lại, trả lời `OK` mới lưu |
| **Thông báo** | Nhắc lịch, thông báo đẩy khi có kết quả hoặc bản nháp, danh sách trong chuông |
| **Xuất dữ liệu** | Xuất lịch ra CSV để mở bằng Excel hoặc Google Sheets |
| **Tài khoản** | Email hoặc Google, quản lý phiên, xóa tài khoản, tiếng Việt/Anh, sáng/tối, múi giờ |
| **Báo cáo nội dung AI** | Báo câu trả lời sai hoặc không phù hợp để quản trị viên xem |
| **Trang quản trị** | Bật/tắt tính năng, xem trạng thái và mức dùng, nhật ký, xử lý báo cáo |

Chat, hỏi đáp tài liệu, lịch từ tài liệu, thông báo đẩy và bot Zalo cần được bật và cấu hình trên server.

## 4. Kiến trúc

![Kiến trúc Githot Lens theo tầng: người dùng, proxy HTTPS, API, MongoDB và Redis, worker, AI, dịch vụ ngoài](docs/images/system-architecture.png)

| Thành phần | Vai trò |
| --- | --- |
| **App Android** | Giao diện, OCR/PDF trên máy, SQLite, lịch máy, nhắc lịch |
| **Proxy HTTPS** | Mã hóa TLS, chuyển yêu cầu và webhook tới API |
| **API** | NestJS theo module: xác thực, chat, tài liệu, lịch, thông báo, quản trị |
| **Worker** | Process riêng: đồng bộ lịch, xử lý tài liệu, bot Zalo, gửi thông báo, dọn dữ liệu |
| **MongoDB** | Dữ liệu server và các việc đang chờ (outbox) |
| **Redis** | Hàng đợi BullMQ, rate limit cho AI và Google Calendar, khóa để chỉ một worker chạy |
| **AI Agent** | Hiểu yêu cầu, hỏi lại khi thiếu ngày giờ, soạn bản nháp lịch; không tự ghi lịch |
| **RAG** | Lập chỉ mục tài liệu, tìm đoạn nguồn để trả lời kèm trích dẫn |
| **AiGateway** | Chọn mô hình trả lời, kiểm hạn mức, timeout, thử lại |

Chat đi thẳng từ API tới AI. Việc lâu đi qua hàng đợi Redis để worker xử lý; tin nhắn Zalo chờ trong MongoDB. AI chạy trong API và worker, không phải server riêng.

Google Calendar đi qua API và worker; lịch máy do Android ghi trực tiếp. Hai nguồn không tự sao chép qua lại.

### Luồng tài liệu và AI

![OCR trên Android, lập chỉ mục RAG, chat với AI và duyệt lịch trước khi ghi](docs/images/document-ai-flow.png)

OCR chạy trên điện thoại và kết quả lưu trong SQLite. Chỉ những trang được chọn mới gửi lên server để hỏi đáp hoặc trích lịch.

Chi tiết theo source: [docs/architecture.md](docs/architecture.md).

## 5. Các luồng chính

Nét liền là lời gọi, nét đứt là kết quả trả về, dải cam là điều kiện hoặc rẽ nhánh.

### Đăng nhập và phiên

![Đăng nhập Google hoặc email, làm mới phiên và đặt lại mật khẩu](docs/images/sequence-auth.png)

### Nhập tài liệu và OCR

![Chọn tệp, đọc PDF hoặc OCR trên điện thoại rồi lưu SQLite](docs/images/sequence-ocr.png)

### Chat và hỏi đáp theo tài liệu

![Lập chỉ mục tài liệu, tìm đoạn nguồn và trả lời kèm trích dẫn](docs/images/sequence-rag-chat.png)

### Tài liệu thành lịch

![Trích lịch từ tài liệu, báo có kết quả, người dùng xác nhận rồi ghi lịch](docs/images/sequence-calendar-job.png)

### Kết nối và đồng bộ Google Calendar

![Cấp quyền Google Calendar, đồng bộ qua worker và nhận webhook khi lịch đổi](docs/images/sequence-google-calendar.png)

### Kết nối Zalo

![Bot gửi link dùng một lần, người dùng xác nhận trong app](docs/images/sequence-zalo-link.png)

### Tạo lịch qua bot Zalo

![Nhắn lịch cho bot, bot hỏi lại, người dùng xác nhận rồi lưu vào Google Calendar](docs/images/sequence-zalo-calendar.png)

Chi tiết từng trường hợp: [docs/zalo-bot.md](docs/zalo-bot.md).

## 6. Công nghệ

| Phần | Công nghệ |
| --- | --- |
| Mobile | React Native 0.86, Expo SDK 57, React 19, TypeScript, React Navigation, React Native Paper, Lucide, Lottie |
| Native Android | Kotlin, Expo Modules, ML Kit Text Recognition, PdfRenderer, Calendar Provider, alarm |
| Dữ liệu trên máy | Expo SQLite, SecureStore, File System |
| API | Node.js 22, NestJS 12, Express, class-validator, RxJS, Sharp |
| Xác thực | JWT, Argon2, google-auth-library, RBAC |
| Tác vụ nền | BullMQ 6, ioredis, MongoDB outbox |
| Dữ liệu server | MongoDB 7 (replica set), Mongoose 9, Redis 7.4 |
| AI sinh nội dung | Codex hoặc Gemini theo cấu hình; adapter Groq còn trong code nhưng không dùng |
| Hỏi đáp tài liệu (RAG) | Gemini embedding, xếp hạng cosine, chỉ mục trong MongoDB |
| Trang quản trị | React 19, Vite 8, TypeScript |
| Dịch vụ ngoài | Google OAuth, Google Calendar API, Firebase Cloud Messaging, Zalo Bot, SMTP |
| Kiểm thử | Jest, React Native Testing Library, Vitest, Supertest, JUnit |
| Triển khai | Docker Compose, GHCR, GitHub Actions, Caddy, VPS |

Phiên bản chính xác nằm trong [package-lock.json](package-lock.json).

## 7. Cấu trúc source

```text
githot-lens/
├── apps/
│   ├── mobile/                      App Android
│   │   ├── App.tsx                  Điểm vào giao diện
│   │   ├── modules/
│   │   │   ├── documents/           Kotlin: OCR, đọc PDF, đo pin/nhiệt/RAM
│   │   │   └── lens-calendar/       Kotlin: lịch máy, nhắc lịch
│   │   ├── plugins/                 Expo config plugin
│   │   └── src/
│   │       ├── app/                 Ghép tính năng, provider
│   │       │   └── navigation/      Điều hướng, mở app từ thông báo
│   │       ├── features/
│   │       │   ├── auth/            Đăng nhập, phiên
│   │       │   ├── calendar/        Màn hình lịch, sự kiện, bản nháp
│   │       │   ├── chat/            Hội thoại, stream câu trả lời
│   │       │   ├── document-jobs/   Theo dõi việc xử lý trên server
│   │       │   ├── documents/       Nhập, OCR và xem tài liệu
│   │       │   ├── help/            Trợ giúp, hoạt động khi không có mạng
│   │       │   ├── notifications/   Thông báo đẩy, chuông
│   │       │   ├── profile/         Hồ sơ, cài đặt
│   │       │   ├── reports/         Báo cáo nội dung AI
│   │       │   ├── updates/         Nhắc có bản mới, số phiên bản
│   │       │   └── zalo/            Kết nối bot, bản nháp từ Zalo
│   │       └── shared/              API client, component, tùy chọn, lưu trữ
│   ├── backend/                     NestJS API
│   │   ├── src/
│   │   │   ├── main.ts              Khởi động
│   │   │   ├── configure-app.ts     Prefix /v1, CORS, kiểm dữ liệu, rate limit
│   │   │   ├── features/
│   │   │   │   ├── auth/               Đăng ký, đăng nhập, phiên
│   │   │   │   ├── oauth/              Đăng nhập Google qua trình duyệt
│   │   │   │   ├── users/              Hồ sơ người dùng
│   │   │   │   ├── rbac/               Vai trò và guard
│   │   │   │   ├── ai/                 AiGateway, adapter, hạn mức
│   │   │   │   ├── chat/               Chat qua SSE
│   │   │   │   ├── rag/                Chỉ mục và truy xuất tài liệu
│   │   │   │   ├── document-jobs/      Tải lên và xử lý tài liệu
│   │   │   │   ├── calendar/           Google Calendar
│   │   │   │   ├── zalo-bot/           Bot Zalo
│   │   │   │   ├── notifications/      FCM và chuông
│   │   │   │   ├── mail/               Gửi email
│   │   │   │   ├── platform-admin/     API quản trị, trạng thái, nhật ký
│   │   │   │   ├── feature-flags/      Bật/tắt tính năng
│   │   │   │   ├── reports/            Báo cáo nội dung AI
│   │   │   │   ├── app-release/        Phiên bản APK đang phát hành
│   │   │   │   ├── account-cleanup/    Dọn dữ liệu tài khoản đã xóa
│   │   │   │   └── health/             Liveness, readiness
│   │   │   └── infrastructure/      Cấu hình, kết nối dữ liệu
│   │   └── test/                    Kiểm thử tích hợp
│   ├── worker/                      Tác vụ nền
│   │   ├── src/main.mjs             Khởi động
│   │   ├── src/supervisor.mjs       Giám sát, khởi động lại consumer
│   │   └── src/consumer.mjs         Xử lý hàng đợi, dùng module của backend
│   └── admin/                       Trang quản trị
│       └── src/
│           ├── api/                 Gọi API
│           ├── features/            audit, flags, releases, reports
│           └── shared/              Component và hook chung
├── deploy/                          Dockerfile, Compose, Caddy, script VPS
│   └── site/                        Trang lens.githot.io.vn
├── docs/                            Đặc tả, kiến trúc, vận hành, chính sách
│   ├── evaluation/                  Đánh giá chất lượng
│   ├── images/                      Sơ đồ
│   └── policies/                    Hồ sơ gửi store
├── scripts/
│   ├── admin/                       Cấp vai trò quản trị
│   ├── deploy/                      Deploy, rollback, kiểm cấu hình
│   ├── dev/                         Chạy trên máy, đo hiệu năng
│   ├── evaluation/                  Công cụ đánh giá
│   └── quality/                     Kiểm quy tắc code, store và APK
├── packages/                        Chỗ dành cho code dùng chung, hiện còn trống
├── .github/workflows/               verify, deploy, android-apk
└── compose.yaml                     Stack chạy trên máy
```

## 8. API

- **Địa chỉ:** `https://api.lens.githot.io.vn/v1`; trên máy là `http://127.0.0.1:3000/v1`.
- **Xác thực:** `Authorization: Bearer <access token>`. Các lệnh tài khoản như đăng ký, đăng nhập và làm mới phiên cần thêm `X-Lens-Client: mobile` hoặc `web`.
- **Dữ liệu:** JSON tối đa 256 KB. Trường lạ bị từ chối với mã 400.
- **Lỗi:** các lỗi nghiệp vụ có `code`, ví dụ `CHAT_DAILY_LIMIT`; một số lỗi kèm thời điểm thử lại.

Cột **Quyền**: *Công khai* là không cần đăng nhập; *Người dùng* cần access token; *Xem* cần vai trò `viewer`, `operator` hoặc `owner`; *Sửa* cần `operator` hoặc `owner`.

### Tài khoản

| Method | Đường dẫn | Quyền | Việc |
| --- | --- | --- | --- |
| POST | `/auth/register` | Công khai | Đăng ký bằng email |
| POST | `/auth/login` | Công khai | Đăng nhập |
| POST | `/auth/google` | Công khai | Đăng nhập bằng Google ID token |
| POST | `/auth/google/native/start` | Công khai | Bắt đầu đăng nhập Google trên Android |
| POST | `/auth/google/native` | Công khai | Hoàn tất đăng nhập Google trên Android |
| POST | `/auth/google/start`, `/auth/google/exchange` | Công khai | Đăng nhập Google qua trình duyệt (luồng cũ) |
| GET | `/auth/google/callback` | Công khai | Google trả kết quả của luồng cũ |
| POST | `/auth/verify-email`, `/auth/resend-verification` | Công khai | Xác minh email |
| POST | `/auth/forgot-password`, `/auth/reset-password` | Công khai | Đặt lại mật khẩu |
| POST | `/auth/refresh`, `/auth/logout` | Refresh token | Làm mới hoặc kết thúc phiên |
| POST | `/auth/logout-all`, `/auth/change-password` | Người dùng | Đăng xuất mọi nơi, đổi mật khẩu |
| GET | `/auth/action`, `/auth/account-links` | Công khai | Trang mở từ email, link chính sách |
| GET, PATCH, DELETE | `/users/me` | Người dùng | Xem, sửa hồ sơ; xóa tài khoản |

### Chat và tài liệu

| Method | Đường dẫn | Quyền | Việc |
| --- | --- | --- | --- |
| POST | `/chat/stream` | Người dùng | Gửi câu hỏi, nhận trả lời qua SSE |
| GET | `/document-jobs/capabilities` | Người dùng | Các loại xử lý đang bật |
| POST | `/document-jobs` | Người dùng | Tạo việc: `extract-text`, `calendar-draft` hoặc `rag-index` |
| GET | `/document-jobs?clientRequestId=…` | Người dùng | Tìm lại việc đã tạo |
| PUT | `/document-jobs/:id/input?fileId=…` | Người dùng | Tải tệp lên (`application/octet-stream`) |
| POST | `/document-jobs/:id/submit` | Người dùng | Bắt đầu xử lý |
| GET | `/document-jobs/:id`, `/document-jobs/:id/result` | Người dùng | Trạng thái, kết quả |
| POST | `/document-jobs/:id/cancel` | Người dùng | Hủy |
| DELETE | `/document-jobs/:id` | Người dùng | Xóa |
| GET, DELETE | `/rag/indexes/:documentId` | Người dùng | Xem, xóa chỉ mục hỏi đáp của tài liệu |
| GET | `/integrations/features`, `/integrations/features/worker` | Người dùng | Tính năng đang bật, tình trạng worker |
| POST | `/reports` | Người dùng | Báo cáo nội dung AI |

SSE của `/chat/stream` gồm `accepted`, `sources`, `delta`, `tool_call`, rồi kết thúc bằng đúng một `complete` hoặc `error`.

### Google Calendar

| Method | Đường dẫn | Quyền | Việc |
| --- | --- | --- | --- |
| GET, DELETE | `/calendar/connections` | Người dùng | Xem, ngắt kết nối |
| POST | `/calendar/connections/start`, `/calendar/connections/exchange` | Người dùng | Kết nối Google Calendar |
| POST | `/calendar/calendars/list`, `/calendar/calendars/select` | Người dùng | Liệt kê, chọn lịch |
| GET | `/calendar/events`, `/calendar/events/:id` | Người dùng | Xem sự kiện |
| POST | `/calendar/events`, `/calendar/events/delete` | Người dùng | Tạo, sửa, xóa sự kiện |
| POST | `/calendar/sync` | Người dùng | Yêu cầu đồng bộ |
| GET | `/calendar/operations/:id` | Người dùng | Kết quả một lần ghi |
| POST | `/calendar/operations/:id/retry` | Người dùng | Thử lại lần xóa bị lỗi |
| GET | `/calendar/export`, `/calendar/colors` | Người dùng | Dữ liệu để xuất, màu sự kiện |

### Bot Zalo và thông báo

| Method | Đường dẫn | Quyền | Việc |
| --- | --- | --- | --- |
| GET | `/zalo-bot/status` | Người dùng | Trạng thái kết nối |
| POST | `/zalo-bot/link/preview`, `/zalo-bot/link` | Người dùng | Xem trước, xác nhận kết nối |
| GET | `/public/zalo-link` | Công khai | Trang mở từ link bot gửi |
| DELETE | `/zalo-bot/link` | Người dùng | Ngắt kết nối |
| GET | `/zalo-bot/drafts` | Người dùng | Bản nháp từ Zalo |
| DELETE | `/zalo-bot/drafts/:id` | Người dùng | Bỏ một bản nháp |
| GET | `/notifications/inbox` | Người dùng | Danh sách trong chuông |
| POST | `/notifications/inbox/:id/read` | Người dùng | Đánh dấu đã đọc |
| POST | `/notifications/inbox/jobs/:jobId/read` | Người dùng | Đánh dấu đã đọc theo việc xử lý |
| POST | `/notifications/inbox/zalo/:draftId/read` | Người dùng | Đánh dấu đã đọc bản nháp Zalo |
| POST, DELETE | `/notifications/devices` | Người dùng | Bật, tắt thông báo đẩy cho máy |

### Quản trị

| Method | Đường dẫn | Quyền | Việc |
| --- | --- | --- | --- |
| GET | `/admin/me`, `/admin/status`, `/admin/audit` | Xem | Vai trò, trạng thái hệ thống, nhật ký |
| GET | `/admin/flags`, `/admin/reports` | Xem | Cờ tính năng, báo cáo |
| PATCH | `/admin/flags/:key`, `/admin/reports/:id` | Sửa | Bật/tắt tính năng, xử lý báo cáo |
| POST | `/admin/ai/providers/:provider/resume` | Sửa | Cho provider AI chạy lại |
| POST | `/admin/zalo/retry` | Sửa | Cho bot Zalo thử gửi lại |
| GET | `/admin/mfa` | Xem | MFA cũ, chỉ giữ để tương thích |
| POST | `/admin/mfa/setup`, `/admin/mfa/enable`, `/admin/mfa/verify` | Xem | MFA cũ, không còn quyết định quyền |

### Hệ thống

| Method | Đường dẫn | Quyền | Việc |
| --- | --- | --- | --- |
| GET | `/health/liveness`, `/health/readiness` | Công khai | Kiểm tra server |
| GET | `/app-release/android` | Công khai | Phiên bản APK mới nhất |
| GET | `/public/privacy`, `/public/account-deletion` | Công khai | Trang chính sách |
| POST | `/integrations/google-calendar/webhook` | Token kênh | Google báo lịch thay đổi |
| POST | `/integrations/zalo/webhook` | Khóa webhook | Zalo gửi tin nhắn |

## 9. Giới hạn và rate limit

Vượt giới hạn số lượt thì API trả **429**. Các số dưới đây lấy từ code; biến trong ngoặc cho biết giới hạn đổi được bằng cấu hình.

### Số lượt gọi

| Phạm vi | Giới hạn | Mã lỗi |
| --- | --- | --- |
| Toàn bộ `/v1/auth` | 100 yêu cầu / 15 phút / IP | `AUTH_RATE_LIMIT` |
| Chat, mỗi người | 10 câu / phút | `CHAT_RATE_LIMITED` |
| Chat, mỗi người | 50 câu / 24 giờ | `CHAT_DAILY_LIMIT` |
| Chat, mỗi người | 1 câu trả lời cùng lúc | `CHAT_BUSY` |
| Gọi AI, mỗi người | theo cấu hình (`AI_USER_CALLS_PER_DAY`) | `BUDGET_EXCEEDED` |
| Gọi AI, toàn hệ thống | theo cấu hình (`AI_PROVIDER_CALLS_PER_DAY`) | `BUDGET_EXCEEDED` |
| Xử lý tài liệu | 5 tệp / ngày (UTC), 1 việc đang chờ | `JOB_QUOTA_EXCEEDED` |
| Google Calendar, toàn hệ thống | 120 / phút (`CALENDAR_PROJECT_RPM`) | `RATE_LIMITED` |
| Google Calendar, mỗi kết nối | 30 / phút (`CALENDAR_CONNECTION_RPM`) | `RATE_LIMITED` |
| Báo cáo nội dung AI | 20 / ngày / người | `REPORT_RATE_LIMIT` |

Hạn mức AI tính chung cho app và bot Zalo. Đặt `0` là không giới hạn, chỉ dùng khi phát triển; production bắt buộc lớn hơn 0. Khi provider AI báo quá tải, Lens ngừng gọi ít nhất 60 giây.

Bộ đếm của `/v1/auth` và chat nằm trong bộ nhớ của từng process API. Muốn chạy nhiều API song song thì phải chuyển chúng sang Redis.

### Bot Zalo

| Phạm vi | Giới hạn |
| --- | --- |
| Mỗi người, tin cần AI | 6 / phút, 40 / ngày |
| Mỗi tài khoản Zalo, tin gửi đến | 40 / 10 phút, phần vượt bị bỏ qua |
| Mỗi tài khoản Zalo, bot trả lời | 40 / giờ |
| Người chưa kết nối | 5 link / giờ |
| Mỗi nhóm, bot trả lời | 30 / ngày |
| Bản nháp đang chờ | 50 / người, giữ 7 ngày |
| Tin bot gửi | 3.000 / tháng (`ZALO_BOT_MONTHLY_LIMIT`) |
| Người dùng và nhóm | 50 người, 3 nhóm (`ZALO_BOT_USER_LIMIT`, `ZALO_BOT_GROUP_LIMIT`) |

Ba số cuối là hạn mức gói Basic của Zalo. Từ 80% hạn mức tháng, bot giảm bớt tin trả lời; từ 95%, lịch mới vào thẳng bản nháp trong app. Xem [docs/zalo-bot.md](docs/zalo-bot.md).

### Kích thước

| Đối tượng | Giới hạn |
| --- | --- |
| Tệp đính kèm | 3 tệp / lần, 25 MB / tệp, 75 MB tổng, PDF 50 trang |
| Văn bản một tài liệu | 50.000 ký tự |
| Câu hỏi chat | 12.000 ký tự, kèm tối đa 12 tin nhắn trước |
| Câu hỏi theo tài liệu | 2.000 ký tự, dùng tối đa 5 đoạn nguồn |
| Lịch AI đề xuất | 5 sự kiện / câu trả lời |
| Đầu vào và đầu ra AI | 60.000 ký tự, 4.096 token (`AI_MAX_INPUT_CHARS`, `AI_MAX_OUTPUT_TOKENS`) |
| Trích đoạn báo cáo | 4.000 ký tự, ghi chú 500 ký tự |
| Tài liệu lưu trên máy | 200 tài liệu / tài khoản |

## 10. Chạy trên máy

**Cần có:** Node.js 22.18+, npm, Docker Desktop (Linux containers), Android Studio, JDK, Android SDK. Dùng máy ảo có Google Play nếu cần đăng nhập Google. App có module native nên không chạy bằng Expo Go.

**1. Cài thư viện và tạo file cấu hình**

```powershell
npm ci
if (!(Test-Path apps/backend/.env)) { Copy-Item apps/backend/.env.example apps/backend/.env }
if (!(Test-Path apps/mobile/.env)) { Copy-Item apps/mobile/.env.example apps/mobile/.env }
```

**2. Điền `JWT_ACCESS_SECRET`** trong `apps/backend/.env`. Tạo giá trị bằng:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**3. Chạy server** gồm API, worker, MongoDB và Redis

```powershell
docker compose --profile calendar up -d --build --wait
npm run stack:status
```

**4. Cài app** vào máy ảo đang mở

```powershell
npm run mobile:android
```

Kiểm tra server tại <http://127.0.0.1:3000/v1/health/readiness>. Máy ảo gọi API qua `http://10.0.2.2:3000`. Dừng server bằng `npm run stack:down`, dữ liệu được giữ.

Không tự chạy `expo prebuild --clean`: lệnh này có thể thay khóa debug và làm hỏng đăng nhập Google. Cách cấu hình Google, Firebase, email: [docs/development.md](docs/development.md).

### Lệnh thường dùng

| Lệnh | Việc |
| --- | --- |
| `npm run mobile:start` | Mở Metro |
| `npm run admin:dev` | Chạy trang quản trị |
| `npm run api:build` | Build backend |
| `npm run stack:seed` | Nạp dữ liệu mẫu |
| `npm run stack:check` | Kiểm tra nhanh stack |
| `npm run verify` | Toàn bộ kiểm tra của CI |

## 11. Triển khai và phát hành

![GitHub Actions build và push GHCR, triển khai API/worker trên VPS, HTTPS edge/Caddy và dữ liệu private](docs/images/deployment-cicd.png)

| Workflow | Khi nào chạy | Việc |
| --- | --- | --- |
| [Verify](.github/workflows/verify.yml) | PR và `main` | Test, kiểm cấu hình deploy, build thử image |
| [Deploy backend](.github/workflows/deploy.yml) | Verify trên `main` xanh | Đẩy image lên GHCR, chạy thử bản mới rồi mới thay API và worker |
| [Android APK](.github/workflows/android-apk.yml) | Deploy xong | Build, ký, kiểm APK và đổi link tải |

**Ra bản APK mới:** tăng `versionName` và `versionCode` trong [android-build.json](apps/mobile/src/features/updates/android-build.json) rồi merge vào `main`. Không tăng `versionCode` thì không có APK mới.

**Quay về bản server trước:** chạy workflow Deploy backend với `action=rollback`. APK không cài lùi được, nên bản lỗi phải sửa và phát hành số mới.

Cài đặt VPS: [deploy/README.md](deploy/README.md). Xử lý sự cố: [docs/runbook-su-co.md](docs/runbook-su-co.md).

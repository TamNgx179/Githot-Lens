# Kiến trúc Githot Lens

Đối chiếu source ngày 17/12/2026. Lens dùng monorepo: app Android, web quản trị, API NestJS và worker chung. API/worker dùng cùng các module nghiệp vụ nhưng chạy ở hai process khác nhau. Các sơ đồ mô tả đường tích hợp trong source; cấu hình provider, feature flag và quyền Android quyết định tính năng nào thực sự hoạt động.

## Kiến trúc hệ thống

![Kiến trúc hệ thống Lens](images/system-architecture.png)

[SVG kiến trúc hệ thống](images/system-architecture.svg) | [Nguồn logo và đối chiếu source](images/README.md)

Sơ đồ đọc từ trên xuống: người dùng (app, Zalo, trang quản trị) → proxy HTTPS → API → MongoDB/Redis → worker và AI → dịch vụ ngoài. Tin nhắn Zalo vào API qua webhook, chờ trong MongoDB; worker xử lý rồi trả lời qua Zalo Bot API. Redis giữ rate limit cho AI và Google Calendar; giới hạn đăng nhập và số câu chat mỗi phút nằm trong bộ nhớ của API. Module AI/RAG là code chạy trong API/worker, không phải hai container riêng. Một đường nối vào vùng dữ liệu/dịch vụ biểu thị quan hệ với cả nhóm; chi tiết giao tiếp nằm trong sequence tương ứng.

| Thành phần | Trách nhiệm | Source chính |
| --- | --- | --- |
| Android | UI Chat/Tài liệu/Lịch/Hồ sơ, SQLite theo owner, native bridge, nhận thông báo | `apps/mobile/src/app/`, `apps/mobile/src/features/`, `apps/mobile/modules/` |
| Admin web | Đăng nhập, RBAC, feature flags, audit, provider status và usage | `apps/admin/src/` |
| NestJS API | Authentication, authorization, validation, chat streaming, job intake, Calendar và inbox | `apps/backend/src/app.module.ts`, `apps/backend/src/features/` |
| Worker | Một consumer chung: Calendar, tài liệu/RAG, bot Zalo, cancel/cleanup, FCM completion outbox | `apps/worker/src/main.mjs`, `apps/worker/src/consumer.mjs` |
| Bot Zalo | Nhận webhook, kết nối tài khoản, hỏi xác nhận, lưu lịch hoặc bản nháp | `apps/backend/src/features/zalo-bot/` |
| MongoDB | Users/phiên, jobs/outbox, cache lịch, inbox, RAG index và cleanup | Các schema trong `apps/backend/src/features/` |
| Redis/BullMQ | Queue chung, rate limit/quota và khóa singleton worker | `apps/backend/src/features/calendar/`, `apps/backend/src/features/document-jobs/` |

Controller nhận request đã xác thực, DTO kiểm đầu vào, service giữ quy tắc nghiệp vụ và schema giữ dữ liệu. Worker import module backend trực tiếp; không gọi ngược public API để làm nghiệp vụ và không tạo một worker riêng cho mỗi feature.

## Stack và phạm vi từng phần

| Nhóm | Stack / tích hợp | Phần được bao phủ |
| --- | --- | --- |
| App Android | React Native 0.86, Expo 57, React 19, TypeScript | Chat, Documents, Calendar, Profile, Reports, Inbox và composition root |
| UI và nội dung | Paper, React Navigation, Lucide, SVG, Lottie, Expo Font | Component clay, icon/animation, font tiếng Việt, sáng/tối và VI/EN |
| File và lưu trữ local | SQLite, SecureStore, File System, Document/Image Picker, Image Manipulator, Crypto | Dữ liệu theo owner, tệp/camera, checksum, trang/checkpoint, token phiên và CSV/SAF |
| Native tài liệu | Kotlin, Expo Modules, PdfRenderer/PDF text extraction, ML Kit Text Recognition 16.0.1, ExifInterface | OCR, PDF text/scan, bitmap budget, timeout và phục hồi theo trang |
| Chính sách thiết bị | Native device readings + DevicePolicy | RAM/low-memory, pin/battery-saver, thermal, foreground; điều chỉnh xử lý local |
| Native lịch / Google | Calendar Provider, ContentObserver, alarm/receiver, Play Services Auth, Nitro Google Sign-In | Đọc/ghi lịch, lịch lặp được hỗ trợ, reminder, lifecycle và Google identity |
| API | Node 22, NestJS 12, Express, TypeScript, class-validator/transformer, RxJS | Modules, controller/service/DTO, REST và SSE; Sharp xử lý ảnh backend |
| Auth và quyền | JWT, Argon2, google-auth-library, cookie-parser, express-rate-limit, RBAC | Email/Google login, user/session, refresh/logout, profile, admin theo vai trò, owner và rate limit |
| Mail | Nodemailer + SMTP | Xác minh/reset và liên kết hành động tài khoản |
| AI sinh nội dung | AiGateway, Codex/Gemini adapters; Groq còn source | Chat/đề xuất lịch, provider gate, budget/quota, timeout, tools và fallback opt-in |
| RAG | Gemini embeddings, chunking/retriever, cosine ranking, Mongo index | Version/provenance, citations, model/dimensions, TTL/cleanup; không có vector DB tách riêng |
| Tác vụ nền | BullMQ 6, ioredis, supervisor, singleton, lease, Mongo outbox | Calendar, document.process, rag.index, cancel/retry/resume, cleanup và completion dispatch |
| Dữ liệu server | MongoDB 7 replica set + Mongoose 9; Redis 7.4 | Users/session, jobs/outbox, cache lịch, RAG, inbox, flags/audit/reports, quota và queue |
| Google Calendar | OAuth, Calendar API, watch/webhook, reconcile | Quyền riêng với identity, sync cache, receipt và unknown-result recovery |
| Thông báo | firebase-admin/FCM, Expo Notifications, native alarms | Job-ready push, token thiết bị, inbox/badge/read state; reminder lịch máy riêng |
| Admin web | React 19, Vite 8, TypeScript | Đăng nhập email/mật khẩu, flags, status/release/usage, audit và báo cáo nội dung AI |
| Hạ tầng | VPS, Docker rootless, Compose, GHCR, volumes, host proxy hoặc Caddy 2 | API/worker/private data, TLS/SSE, secret mount và candidate deployment |
| CI / kiểm thử | GitHub Actions, Jest, React Native Testing Library, Vitest, Supertest, JUnit/Kotlin, instrumentation | PR/main checks, Docker test dependencies cô lập, native/artifact checks và smoke |
| Android build / release | Expo prebuild, Gradle, Kotlin, Hermes/native ABI, APK/AAB signing | Manifest, package/version, upload key, ELF/ZIP alignment 16 KB và release gates |

Phiên bản nằm trong [mobile manifest](../apps/mobile/package.json), [backend manifest](../apps/backend/package.json), [admin manifest](../apps/admin/package.json), [lockfile](../package-lock.json) và `build.gradle` của native modules. Thư viện hỗ trợ framework không phải một service mạng độc lập.

### Bao phủ module và scaffold

- **Mobile:** `auth`, `calendar`, `chat`, `document-jobs`, `documents`, `notifications`, `profile`, `reports`; hai module native `documents`, `lens-calendar`. Thư mục `home` hiện trống, không phải một màn hình đã triển khai.
- **Backend:** `auth/users/rbac/oauth/mail`, `ai/chat/rag`, `calendar`, `document-jobs`, `notifications`, `platform-admin/feature-flags/reports`, `account-cleanup/health`. AI/Chat được ghép theo cấu hình qua `FeatureIntegrationModule`.
- **Scaffold:** `features/documents` và `features/tools` hiện là module rỗng. `packages/ai-provider`, `packages/feature-flags`, `packages/job-runtime` hiện chỉ có `.gitkeep`; triển khai tương ứng đang ở feature/backend/worker, không chạy từ các package này.
- **Worker:** consumer chung ghép module backend và đăng ký handler/capability; không có runtime RAG hoặc AI thứ hai chỉ vì xuất hiện một tên thư mục.

Điểm ghép: [AppModule](../apps/backend/src/app.module.ts), [FeatureIntegrationModule](../apps/backend/src/feature-integration.module.ts), [consumer](../apps/worker/src/consumer.mjs). Bản đồ phân biệt source đang ghép, capability có điều kiện và scaffold; không suy trạng thái deploy từ tên folder.

## OCR, tài liệu và AI

![Các luồng OCR, lập chỉ mục RAG, chat và đề xuất lịch](images/document-ai-flow.png)

[SVG luồng xử lý](images/document-ai-flow.svg)

### 1. Trích xuất trên Android

1. App nhận ảnh từ camera/picker, PDF hoặc văn bản dán vào. URI/tệp nguồn được xử lý trên thiết bị.
2. Module `documents` đọc PDF từng trang. Trên Android hỗ trợ PDF text extraction, trang có text dùng đường đọc trực tiếp. Khi cần OCR, PDF được render thành bitmap; ảnh được decode theo giới hạn kích thước/pixel.
3. ML Kit Text Recognition nhận bitmap và trả văn bản. Đường native có timeout và giải phóng recognizer/bitmap; không trộn text trực tiếp với OCR của cùng trang để tránh lặp nội dung.
4. SQLite lưu kết quả theo owner, trang, checksum, trạng thái và checkpoint. Khi tác vụ bị dừng, app có thể yêu cầu chọn lại đúng tệp gốc và tiếp tục từ tiến độ đã lưu.
5. Người dùng xem/sửa nội dung và chọn trang cần dùng. OCR trên máy không tự đưa toàn bộ file gốc lên cloud.

Source: [LensDocumentsModule.kt](../apps/mobile/modules/documents/android/src/main/java/com/githotlens/documents/LensDocumentsModule.kt), `apps/mobile/src/features/documents/` và các adapter trong `apps/mobile/src/app/`.

### 2. Lập chỉ mục RAG

Các trang được chọn được chia thành chunks có nội dung, số trang, checksum và version. API kiểm owner/consent/manifest trước khi tiếp nhận tác vụ. Worker đăng ký `rag.index` khi cấu hình bật và có embedding provider.

Handler kiểm context/lease/generation, tái sử dụng index nếu cùng nội dung, model và version còn hạn; nếu cần thì gọi embedding theo budget/quota. Gemini cung cấp embedding theo cấu hình hiện có. MongoDB giữ chunks, vector, nguồn, model/dimensions và TTL; đây không phải một dịch vụ vector database tách riêng.

Xóa/hủy tài liệu hoặc index phải kiểm owner và writer generation để cleanup không xóa nhầm kết quả của lượt mới. Sweep index hết hạn/model cũ chạy trong worker giữ singleton.

Source: [rag-index.handler.ts](../apps/backend/src/features/rag/rag-index.handler.ts), [rag-index.ts](../apps/backend/src/features/rag/rag-index.ts), [rag-index.store.ts](../apps/backend/src/features/rag/rag-index.store.ts), [rag-retriever.ts](../apps/backend/src/features/rag/rag-retriever.ts).

### 3. Chat thường và hỏi đáp tài liệu

ChatService kiểm phiên, admission, request ID, consent và provider status trước khi mở stream. Chat thường ghép lịch sử được gửi từ client. Chat có RAG xác minh binding tài liệu/version, truy xuất context phù hợp và giữ tham chiếu trang để trả citation.

`AiGateway` là cổng chung cho Chat và handler trong worker: áp dụng provider gate, ngân sách, timeout và allowlist tool. Kết quả được chuẩn hóa thành sự kiện SSE về mobile. ChatService không lưu hoặc log prompt/câu trả lời thông thường trên server; lịch sử Chat do phía thiết bị quản lý theo owner.

Khi truy xuất RAG, retriever đọc index đúng owner/document/version còn hạn, tạo embedding cho câu hỏi bằng cùng model và kiểm dimensions trước khi xếp hạng chunks. Context gửi sang model sinh câu trả lời kèm tham chiếu nguồn; app mở citation về đúng trang. Embedding để tìm nguồn và model viết câu trả lời có thể thuộc hai provider/model khác nhau.

| Vai trò AI | Cách dùng |
| --- | --- |
| Sinh câu trả lời / đề xuất | Codex adapter cho cấu hình demo; Gemini có adapter thay thế theo cấu hình |
| Embedding RAG | Gemini adapter, model embedding riêng được lưu cùng index |
| Dự phòng | Opt-in, chỉ một lần trước khi có nội dung, với nhóm lỗi khả dụng được cho phép và request có consent cho provider dự phòng |

Có adapter không có nghĩa provider đã được bật. Mốc cấu hình được nhóm kiểm ngày 13/12 ghi nhận Codex chính, Gemini embedding và fallback chat chưa bật; thay đổi env cũng chưa đủ nếu caller chưa truyền consent cần thiết. Xem [runbook](runbook-su-co.md) và [deploy guide](../deploy/README.md) trước khi đổi provider.

Source: [chat.service.ts](../apps/backend/src/features/chat/chat.service.ts), [chat-prompt.ts](../apps/backend/src/features/chat/chat-prompt.ts), [ai-gateway.service.ts](../apps/backend/src/features/ai/ai-gateway.service.ts), [ai.module.ts](../apps/backend/src/features/ai/ai.module.ts).

### 4. Tài liệu thành lịch

Worker đăng ký handler `calendar-draft` khi capability/cấu hình cho phép. Nội dung đã chọn đi qua AiGateway; kết quả được kiểm bằng schema và giữ provenance/version/reference time/timezone. Luồng Chat cũng có thể trả tool proposal.

Kết quả chỉ mở bước duyệt: người dùng kiểm tiêu đề, ngày giờ, lặp, nhắc lịch và chọn nguồn. Nếu chưa kết nối nguồn có thể ghi, app yêu cầu kết nối trước. Chỉ sau xác nhận mới gửi thao tác ghi Google hoặc native. Không tự tạo sự kiện khi job hoàn tất, mở thông báo, đọc lại kết quả hoặc mở lại app.

Source: [calendar-document.handler.ts](../apps/backend/src/features/document-jobs/calendar-document.handler.ts), `apps/mobile/src/features/calendar/`, `apps/mobile/src/features/document-jobs/`.

## Calendar và nguồn dữ liệu

| Nguồn | Đọc / ghi | Đồng bộ và nhắc lịch |
| --- | --- | --- |
| Google Calendar | App → API → Mongo job/outbox → worker → Google Calendar API | Webhook đánh dấu thay đổi; worker sync/reconcile; mobile đọc cache. Không cam kết cập nhật tức thì |
| Lịch trên máy | App → native module → Android Calendar Provider | Observer cập nhật khi nguồn thay đổi; alarm/receiver native phục vụ lời nhắc lịch máy |

Google Calendar là nguồn chuẩn của lịch Google; Android Provider là nguồn chuẩn của lịch máy. Không tự sao chép hai chiều hoặc ghi một yêu cầu qua cả hai đường. Nguồn lựa chọn được giới hạn theo tài khoản Lens và lịch cụ thể.

Calendar OAuth riêng với Google sign-in dùng để đăng nhập Lens. Token Calendar được giữ/mã hóa ở backend; app không chứa client secret. Quyền Android được hỏi theo tính năng và kiểm lại khi quay về foreground.

Các invariant khi ghi:

- Người dùng xác nhận trước tạo/sửa/xóa. UI hiển thị đúng nguồn và không coi job pending là đã lưu.
- Khi kết quả chưa rõ hoặc mất mạng, giữ request ID để kiểm tra/khôi phục cùng thao tác. Không đổi ID rồi tạo lại một sự kiện có thể đã được Google lưu.
- Lưu nhiều lịch có receipt riêng; khi tiếp tục chỉ xử lý phần chưa xác nhận, không ghi lại phần đã thành công.
- Múi giờ app là IANA, mặc định theo thiết bị. Đổi múi giờ hiển thị không đổi instant gốc. All-day dùng ngày và end-exclusive tại provider.
- Lịch lặp chỉ nhận subset có validation/roundtrip được hỗ trợ; quy tắc khác giữ chỉ xem hoặc mở nguồn để xử lý.
- Tìm kiếm giới hạn trong ngày đang xem. Cảnh báo chồng giờ là thông tin để người dùng quyết định, không tự gộp/đổi lịch.
- Reminder kiểm owner, quyền, provider state và thời điểm trước khi đặt/gửi; đối chiếu lại sau thay đổi quyền hoặc lifecycle.
- CSV xuất đúng nguồn/phạm vi đã chọn, giữ Unicode, có BOM UTF-8 và chống công thức bảng tính; kết quả cũ bị bỏ sau đổi owner/generation.

Source: `CalendarScreen.tsx`, `useCalendar.ts`, `useDeviceCalendar.ts` trong feature Calendar mobile; [calendar.worker.ts](../apps/backend/src/features/calendar/calendar.worker.ts); [LocalReminderScheduler.kt](../apps/mobile/modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/LocalReminderScheduler.kt).

## Job bền vững và thông báo

MongoDB giữ job, outbox và trạng thái xử lý; Redis/BullMQ vận chuyển công việc. Worker có khóa singleton, heartbeat, lease theo job/connection, checkpoint và giới hạn retry. Các thay đổi trạng thái kiểm owner/generation để kết quả từ lượt xử lý cũ không ghi đè lượt mới. API không khởi động consumer.

Supervisor theo dõi consumer và giới hạn số lần thay thế. Khi hết ngân sách phục hồi, worker giữ trạng thái unhealthy để operator xử lý thay vì tự khởi động vòng lặp vô hạn. Cancel, xóa tài liệu/tài khoản, ngắt Google và TTL sử dụng cleanup bền vững; không suy rằng đóng dialog đã hủy yêu cầu gửi lên server.

Khi job hoàn tất, worker đọc completion outbox và gửi job-ready push nếu cấu hình FCM/flag cho phép. Push lỗi không đổi job thành thất bại. Android nhận thông báo hệ thống, mở đúng job; API inbox giữ trạng thái chưa đọc/đã đọc và badge lấy số chưa đọc. Nhắc lịch máy là luồng alarm native riêng với FCM hoàn tất job.

Source: [consumer.mjs](../apps/worker/src/consumer.mjs), [supervisor.mjs](../apps/worker/src/supervisor.mjs), [job-ready-push.dispatcher.ts](../apps/backend/src/features/notifications/job-ready-push.dispatcher.ts), `apps/backend/src/features/account-cleanup/`.

## Triển khai và an toàn

![GitHub Actions, GHCR và topology VPS với HTTPS edge, API, worker, MongoDB/Redis](images/deployment-cicd.png)

[SVG triển khai](images/deployment-cicd.svg)

Docker Compose chạy API, worker, MongoDB replica set và Redis. Production dùng HTTPS edge/tunnel theo cấu hình VPS; database/Redis không mở công khai. Secret của OAuth, AI, SMTP, Firebase và khóa ký Android nằm ngoài source.

### VPS và lớp HTTPS

| Chế độ | Đường vào | Thành phần |
| --- | --- | --- |
| `host-proxy` trên VPS chia sẻ | Domain HTTPS → reverse proxy của máy → `127.0.0.1:3100` → backend `:3000` | Dùng topology loopback của overlay tunnel; không để Caddy riêng chiếm cổng của hệ thống khác |
| Caddy riêng | Internet `80/443` → Caddy → `backend:3000` qua mạng edge | `deploy/compose.prod.yaml` và `deploy/Caddyfile`; chứng chỉ TLS, HSTS, nén và flush SSE ngay |
| SSH tunnel | Máy quản trị → SSH forwarding → cổng loopback backend | `deploy/compose.tunnel.yaml`; dùng khi không public domain |

Đây là các lựa chọn ingress, không phải ba proxy chạy nối tiếp. MongoDB/Redis ở mạng private; API có mạng outbound để gọi provider. Worker không phục vụ HTTP công khai. API/worker dùng chung image nhưng command và giới hạn bộ nhớ riêng. Named volumes giữ dữ liệu khi thay container; credential provider được mount từ ngoài repo.

### CI/CD từ PR tới production

1. PR chạy `verify`: kiểm mô tả PR/quy tắc, mobile/admin/API/dev checks. Job preflight kiểm topology và deploy tests; job backend-image build image thử, không push registry.
2. Merge `main` chạy lại CI. Workflow CD chỉ chạy khi lượt verify trên `main` thành công, hoặc operator chọn SHA hợp lệ đã nằm trên main.
3. GitHub runner build/push image lên GHCR với tag commit SHA. VPS pull image thay vì build source trên máy dùng chung.
4. SSH deploy key được giới hạn bằng forced command. Pipeline đưa đúng cây code, đăng nhập registry tạm thời, kiểm preflight rồi khởi chạy candidate và chờ readiness.
5. Candidate không nhận xử lý hàng đợi như một worker thứ hai. Sau bước kiểm, pipeline chuyển backend/worker sang image mới; worker giữ quy tắc singleton và lease.
6. Public smoke test kiểm readiness và endpoint cần auth trả 401; pipeline logout registry sau triển khai. Kết quả này chỉ chứng minh phạm vi smoke test, không thay nghiệm thu Google/AI/FCM.

Quy trình rollback và sự cố vẫn được ghi trong [runbook](runbook-su-co.md#3-rollback), không chạy tự ý khi cập nhật tài liệu.

GitHub Actions kiểm PR, rồi chạy lại CI trên `main`. CI đạt mới kích hoạt CD: build image, candidate readiness, chuyển API/worker và public smoke test. Readiness API không chứng minh Google/AI/FCM hoạt động. Pipeline backend không tự nộp APK/AAB lên Play Store.

Admin dùng hệ danh tính chung, phiên đăng nhập và RBAC cho thao tác quản trị, không yêu cầu MFA/step-up. Viewer chỉ đọc; operator/owner được ghi theo quyền của từng API. Endpoint và dữ liệu MFA cũ được giữ để tương thích, không chặn dashboard hoặc thao tác quản trị. Dữ liệu local, server và cloud có phạm vi khác nhau; xem [data inventory](data-inventory.md), [privacy policy](privacy-policy.md) và [store release](store-release.md).

Admin web dùng sidebar/menu mobile và các màn Tổng quan, Feature flags, Báo cáo AI, Audit. Dashboard đọc `/v1/admin/status` định kỳ 15 giây, có pause/manual refresh và giữ số liệu cũ kèm cảnh báo khi lỗi. Biểu đồ AI lấy các bucket 7 ngày UTC thực tế; cloud jobs là các bản ghi còn giữ, FCM là kết quả thông báo tác vụ trong 24 giờ. Không có telemetry tài nguyên máy chủ hoặc điều khiển deploy từ UI.

`CalendarQuota.monitoring()` đọc budget dự án từ Redis mà không reserve request, không thay đổi breaker và không duyệt bucket của từng người dùng. Instrumentation ghi các tổng lỗi rate/quota theo nguồn Lens hoặc Google vào bucket ngày UTC có TTL 8 ngày. Không ghi token, người dùng, nội dung lịch hay lỗi thô của provider. `AdminStatusService` lấy snapshot qua module tùy chọn; chưa cấu hình/lỗi Redis trả trạng thái thiếu dữ liệu. Telemetry không thay đổi thuật toán admission/backoff hoặc tự đoán thời điểm reset Google.

Source: [compose.yaml](../compose.yaml), [deploy guide](../deploy/README.md), [verify.yml](../.github/workflows/verify.yml), [deploy.yml](../.github/workflows/deploy.yml).

## Sequence diagrams

Các sơ đồ dưới đây mô tả thứ tự gọi, dữ liệu trả về và các nhánh cần kiểm. Dải cam là điều kiện/nhánh xử lý; không phải một lời gọi mạng. HTTP streaming, job nền và native Calendar là các ranh giới khác nhau.

### Đăng nhập và phiên Lens

![Sequence Google native identity, Auth API, Mongo session và nhánh SMTP](images/sequence-auth.png)

[SVG sequence Auth](images/sequence-auth.svg)

Source: `apps/backend/src/features/auth/`, `oauth/`, `mail/`, `users/` và native sign-in của mobile. Google identity tạo phiên Lens; cấp quyền Calendar là bước riêng khi kết nối nguồn lịch.

### Nhập tài liệu và OCR

![Sequence nhập ảnh/PDF, OCR trên Android, lưu checkpoint và xem lại trang](images/sequence-ocr.png)

[SVG sequence OCR](images/sequence-ocr.svg)

Source: `LensDocumentsModule.extractPage`, `recognize`, `apps/mobile/src/features/documents/`. PDF có lớp text đi đường đọc trực tiếp nếu hệ điều hành hỗ trợ; scan/ảnh đi qua bitmap và ML Kit. Gián đoạn không tự suy thành đã xử lý hết trang.

### RAG indexing và hỏi đáp

![Sequence lập chỉ mục RAG, embedding câu hỏi, truy xuất nguồn và trả lời qua SSE](images/sequence-rag-chat.png)

[SVG sequence RAG/Chat](images/sequence-rag-chat.svg)

Source: `rag-index.handler.ts`, `rag-index.ts`, `rag-retriever.ts`, `chat.service.ts`, `ai-gateway.service.ts`. Request chat thường bỏ qua indexing/retrieval. Kết quả index đang chờ hoặc lỗi không được coi là đã sẵn sàng hỏi.

### Tài liệu thành lịch, FCM và xác nhận lưu

![Sequence xử lý bản nháp, completion outbox, FCM, xem lại và ghi đúng nguồn lịch](images/sequence-calendar-job.png)

[SVG sequence Calendar/FCM](images/sequence-calendar-job.svg)

Source: `calendar-document.handler.ts`, `consumer.mjs`, `job-ready-push.dispatcher.ts`, `CalendarScreen.tsx`, `calendar.worker.ts` và module `lens-calendar`. Thông báo hoàn tất và đọc bản nháp không tự ghi lịch. Nhắc lịch máy dùng alarm native riêng; FCM trong sơ đồ là thông báo job-ready.

### Kết nối và đồng bộ Google Calendar

![Sequence cấp quyền Google Calendar, đồng bộ qua worker và webhook](images/sequence-google-calendar.png)

[SVG sequence Google Calendar](images/sequence-google-calendar.svg)

Source: `apps/backend/src/features/calendar/` (`calendar.service.ts`, `calendar.worker.ts`, `calendar.webhook.ts`). Token Google được mã hóa trước khi lưu; app chỉ đọc bản lưu qua API.

### Kết nối tài khoản Zalo

![Sequence bot gửi link dùng một lần và người dùng xác nhận trong app](images/sequence-zalo-link.png)

[SVG sequence kết nối Zalo](images/sequence-zalo-link.svg)

Source: `apps/backend/src/features/zalo-bot/zalo-bot.service.ts`. Link chứng minh quyền dùng tài khoản Zalo, phiên đăng nhập chứng minh tài khoản Lens; unique index giữ quan hệ một Zalo với một Lens.

### Tạo lịch qua bot Zalo

![Sequence nhắn lịch, bot hỏi lại, xác nhận và lưu vào Google Calendar](images/sequence-zalo-calendar.png)

[SVG sequence tạo lịch qua Zalo](images/sequence-zalo-calendar.svg)

Source: `apps/backend/src/features/zalo-bot/`, `zalo-calendar.saver.ts`. Bot chỉ báo "Đã lưu" khi Google đã xác nhận. Các trường hợp còn lại: [zalo-bot.md](zalo-bot.md).

## Kiểm chứng

`npm run verify` kiểm source/rules, typecheck, mobile/admin/backend tests và build web/API. Backend tests dùng MongoDB replica set và Redis cô lập qua Docker. Native Kotlin/instrumentation, quyền Android, provider, lời nhắc đúng giờ và artifact release cần kiểm riêng trên đúng build.

Yêu cầu nghiệp vụ: [product spec](product-spec.md). Kiểm RAG: [rag-eval](rag-eval-v1.md). Vận hành: [runbook](runbook-su-co.md). Điều kiện phát hành: [store release](store-release.md) và [release readiness](release-readiness.json).

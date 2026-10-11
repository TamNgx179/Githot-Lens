# Kiến trúc kỹ thuật — Githot Lens

## Auth UI — field feedback và palette

Implemented: `validateAuthFields` trả lỗi theo email/password/confirm/current, `authFieldErrors` ánh xạ lỗi credentials từ API (login vẫn dùng thông báo chung an toàn cho cả hai field). Auth field có label luôn hiện, placeholder gợi ý, viền và helper lỗi theo token theme; validation khi blur/submit và kiểm lại field lỗi khi sửa. Lỗi network/OAuth/rate limit ở cấp form; không thay DTO/schema hay password policy 8–128. Banner/form/nút chính cùng cuộn, không ghim nút. Khi mở IME, tự reveal toàn nhóm field và nút chính nếu vừa hoặc ưu tiên field đang nhập sau native resize; banner có thể ra khỏi viewport. Google/chuyển mode trở lại khi đóng IME. Trên màn rất nhỏ/font lớn không cam kết mọi field cùng hiện một lúc.

`shared/preferences/palette.ts` là nguồn màu Light/Dark dùng chung: cam đậm Light/cam sáng Dark, nền cream/brown và error riêng. Tham khảo [Figma Peach Cream](https://www.figma.com/color-palettes/peach/) cho hướng màu, không sao chép màu peach sáng làm nền nút chữ trắng. Jest kiểm contrast text/placeholder/primary/error ≥4.5 và input outline/focus/error ≥3; không thay native QA/TalkBack hoặc chứng nhận store-ready.

## Hồ sơ và push — cập nhật 09/10/2026

Đường liền có source; đường đứt là hook worker **chưa triển khai**. Không thêm worker thứ hai, không đổi lịch native thành backend sync.

```mermaid
flowchart LR
  A["Android\nPaper + thanh tab"] -->|"HTTPS · bearer"| B["NestJS\nUsers / Notifications"]
  A --> P["SQLite\ntheme / ngôn ngữ"]
  A --> S["SecureStore\nrefresh / installation ID"]
  B --> M[("MongoDB\nUsers / avatar / thiết bị")]
  B -->|"firebase-admin"| F["FCM"]
  F -->|"thông báo chung"| A
  W["Worker duy nhất\nconcurrency 5"] -. "outbox / retry ≤3" .-> B
  A --> I["Android photo picker"]
```

MainNavigator có native stack `MainTabs → EditProfile`; trang chỉnh sửa nằm ngoài thanh tab. Profile/EditProfile dùng useProfile gọi AuthApi qua SessionManager (access memory, refresh SecureStore), đọc lại khi focus; form giữ bản nháp và chặn rời trang chưa lưu. PreferencesProvider quản Light/Dark và EN/VN, AppIcon dùng Lucide chung; PreferenceToggle tôn trọng Reduce Motion, hỗ trợ chạm/kéo và công bố giá trị cho accessibility. Users DTO + session guard kiểm owner, sharp chuẩn hóa ảnh trước lưu. Notifications lưu token private/sessionId, sender kiểm active/opt-in/phiên chưa revoke. FCM delivery thật và processor chưa kiểm; Chat/Tài liệu/Lịch hiện empty-state. MCP diagram chỉ suy ra folder và không đọc được field; sơ đồ này được đối chiếu source, không coi scaffold là dịch vụ chạy thật.


Trạng thái · 08/10/2026: **Auth BE, session và UI mobile đã có code**; AI/lịch/jobs/admin/worker/CD vẫn mục tiêu/khung. Auth có MongoDB/transaction/JWT/RBAC, native Google Credential Manager/nonce challenge và email deep link; chưa native/provider thật/production. Phần mô tả sản phẩm nằm trong [đặc tả](product-spec.md).

## Kiến trúc tổng quan

![Sơ đồ kỹ thuật: mobile, API, AI, queue, worker riêng và dữ liệu tạm](images/kien-truc-job-cloud.png)

Đường xanh dương: chat trực tiếp qua API tới Gemini. Đường cam: job tài liệu qua API/outbox → Redis/BullMQ → worker riêng. Đường xanh lá: xử lý local và lịch native. Nét đứt: dữ liệu/hạ tầng. Hình tách chat trực tiếp khỏi job dài; xem sequence bên dưới để biết thứ tự nhận input, tiếp nhận, xử lý và lấy kết quả.

<details>
<summary>Sơ đồ module Mermaid</summary>

```mermaid
flowchart LR
  subgraph UI["Giao diện"]
    screens["Screens"] --> hooks["Hooks / ViewModel"]
  end
  subgraph CORE["Xử lý trên điện thoại"]
    facade["MobileFacade"]
    coordinator["RequestCoordinator"]
    http["ChatApi / HttpClient"]
    tools["ToolDispatcher"]
    draft["DraftService / CalendarService"]
    doc["DocumentService / DevicePolicy"]
    queue["OfflineQueueRunner"]
    repo["LocalStorage / FileStore"]
    secure["SecureStore"]
    native["NativeAdapters"]
    facade --> coordinator
    coordinator <--> http
    facade --> doc
    coordinator --> tools
    tools --> draft
    draft --> native
    doc --> native
    queue --> coordinator
    queue <--> repo
    coordinator --> repo
    doc --> repo
    draft --> repo
    http --> secure
  end
  subgraph BE["Máy chủ / AI"]
    guards["IntegrityGuard / QuotaGuard / Validation"]
    controller["ChatController / ReportsController"]
    chat["ChatService / ToolSchemaValidator"]
    adapter["GeminiAdapter"]
    security["SecurityService / Mongoose Model"]
    guards --> controller
    controller --> chat
    chat --> adapter
    guards --> security
    controller --> security
    jobs["DocumentJobsController / Service"]
    db["MongoDB: Job / Outbox"]
    files["Volume tệp VPS riêng, TTL"]
    guards --> jobs
    jobs --> db
    jobs --> files
  end
  subgraph WORKER["Worker riêng: process / container"]
    dispatcher["OutboxDispatcher"]
    processor["DocumentAnalysisProcessor"]
    cleanup["Cleanup / đối soát"]
  end
  hooks <-->|"lệnh / sự kiện"| facade
  http <-->|"HTTPS / stream / JSON"| guards
  adapter <-->|"HTTPS"| gemini["Gemini API"]
  native --> os["ML Kit / PDF / Calendar APIs"]
  repo --> sqlite["SQLite / Private Files"]
  db --> dispatcher
  dispatcher --> bull["Redis / BullMQ"]
  bull --> processor
  processor --> files
  processor --> db
  processor --> gemini
  cleanup --> db
  cleanup --> files
```

</details>

## Cách tổ chức kỹ thuật

**Quyết định MVP đã chốt:** lịch native là nguồn chuẩn trên thiết bị; không Google Calendar OAuth/REST/webhook hoặc sync worker lịch server. OCR/PDF thích ứng thiết bị giữ nguyên. Backend NestJS có thêm API tiếp nhận/theo dõi job tài liệu dài; worker BullMQ độc lập, không quản lý lịch cá nhân hoặc ghi lịch server.

| Thành phần | Nội dung | Giao tiếp |
| --- | --- | --- |
| Giao diện | Màn hình chat, tài liệu, bản nháp, cài đặt; component và hook | Lệnh/sự kiện typed qua dịch vụ ứng dụng |
| Dịch vụ mobile | Chat, tài liệu, lịch; consent, generation, hàng đợi và storage service | API client, SQLite/tệp và native adapter |
| Mã nền tảng | Kotlin cho OCR/PDF, lịch, quyền và integrity | API hệ điều hành; xác nhận trước ghi |
| Backend | Controller/service theo tính năng, guard, schema, GeminiAdapter | HTTPS v1; không truy cập lịch/SQLite trên thiết bị |
| Worker tài liệu | Dispatcher outbox, consumer phân tích và cleanup/đối soát | BullMQ/Redis, MongoDB, volume tệp riêng và Gemini; không có API public hoặc Calendar token |
| Hạ tầng | VPS/HTTPS, MongoDB/Redis/volume tệp riêng và giám sát | Chat thường không lưu server; job lưu tạm sau consent |

## Lựa chọn kiến trúc: monorepo và backend chia module

**Đề xuất cho 8 tuần: một repo, một app mobile, một admin web nội bộ, một API NestJS chia module và một ứng dụng worker chạy riêng.** Chat, Documents, DocumentJobs, Tools, Reports, Auth, Quota và AI facade là module trong tiến trình API, không phải tám microservice triển khai riêng. Processor chỉ đăng ký trong worker root, không được import vào API root.

NestJS tổ chức controller/provider theo `@Module`, khai báo `imports/controllers/providers/exports`; các module dùng provider được export qua dependency injection. Đó là cơ sở để tách trách nhiệm mà vẫn deploy một backend. [Tài liệu Modules](https://docs.nestjs.com/modules).

Không dựng thêm platform service registry, service discovery, manifest/instance hoặc HMAC nội bộ. Platform admin được bổ sung là giao diện quản trị, không phải tầng registry đó. Redis/BullMQ là queue cho công việc dài, không phải transport đồng bộ Google hoặc lý do chia mọi feature thành microservice. Trong Nest, mô hình microservice có cơ chế transport/message riêng, không tự xuất hiện chỉ vì có nhiều module/controller. [Tài liệu Microservices](https://docs.nestjs.com/microservices/basics).

Đây là **lựa chọn thiết kế của đề tài**, không phải yêu cầu bắt buộc của NestJS. Lý do: 3 người làm fullstack, phần lớn dữ liệu nằm trên điện thoại, giới hạn 8 tuần và còn kiểm thử/phát hành. Tách microservice lúc này làm tăng vận hành, xác thực liên dịch vụ, retry phân tán và kiểm thử mà chưa giải quyết nhu cầu cụ thể.

Giữ AI adapter trong package dùng chung cho API và worker, mỗi process khởi tạo client/giới hạn riêng qua interface. Không gọi lại route public của backend từ worker. Việc tách worker là tách runtime vì job dài; không cần thêm dịch vụ AI riêng. Nest hỗ trợ producer/consumer trên các process khác nhau qua Redis/BullMQ. [Queues](https://docs.nestjs.com/techniques/queues).

## Cấu trúc project dự kiến

**Cây dưới đây là blueprint đầy đủ, không phải mọi file đã tồn tại.** Auth có nghiệp vụ; các feature khác vẫn folder/module rỗng. Cấu trúc source hiện có được tách riêng ở phần Auth runtime cuối tài liệu. Native/production compatibility vẫn cần thử.

```text
githot-lens/
  apps/
    admin/                 # React/TypeScript: flags, release, audit; Phát sở hữu
    mobile/
      App.tsx
      app.config.ts
      package.json
      src/
        app/
          bootstrap.ts
          AppProviders.tsx
          navigation.tsx
        features/
          chat/
            screens/ChatScreen.tsx
            components/MessageList.tsx
            hooks/useChat.ts
            services/chat.service.ts
            api/chat.api.ts
            storage/chat.storage.ts
            schemas/chat-event.schema.ts
            types/chat.types.ts
            tests/chat.service.spec.ts
            tests/ChatScreen.spec.tsx
          documents/       # local + screens/components/API/storage theo dõi cloud job
          calendar/        # cùng cấu trúc theo tính năng
          reports/         # không cần storage nếu không lưu cục bộ
        shared/
          components/      # Button, Input, Dialog dùng ở nhiều tính năng
          theme/           # token màu, khoảng cách, typography khi triển khai
          facade/          # hợp đồng lệnh/sự kiện dùng chung
          api/             # http-client.ts, parser, abort; không giữ token
          consent/         # phạm vi đồng ý, generation
          queue/           # OfflineQueueRunner, trạng thái yêu cầu trên máy
          storage/
            database.ts
            migrations/
          native/          # interface, không chứa nghiệp vụ UI
          types/
          utils/
      modules/
        documents/         # Expo native module: Kotlin OCR/PDF
        calendar/          # lịch, quyền, xác nhận và nhắc
        integrity/         # bằng chứng bản cài
      test/
        integration/       # SQLite, FileStore, native adapter
        contracts/         # API envelope/schema
        e2e/               # kịch bản đầu-cuối trên máy thật
    backend/
      package.json
      src/
        main.ts
        app.module.ts
        config/
        common/
          guards/
          pipes/
          filters/
          interceptors/
          contracts/
        features/
          chat/
            chat.module.ts
            chat.controller.ts
            chat.service.ts
            dto/
              send-message.dto.ts
            schemas/
              chat-event.schema.ts
            interfaces/
              chat-result.interface.ts
            chat.controller.spec.ts
            chat.service.spec.ts
          documents/
            documents.module.ts
            documents.controller.ts
            documents.service.ts
            dto/analyze-document.dto.ts
            schemas/document-result.schema.ts
            documents.service.spec.ts
          document-jobs/
            document-jobs.module.ts
            document-jobs.controller.ts
            document-jobs.service.ts
            dto/create-document-job.dto.ts
            dto/submit-document-job.dto.ts
            schemas/document-job-result.schema.ts
            document-jobs.service.spec.ts
          tools/
            tools.module.ts
            tools.controller.ts
            tools.service.ts
            dto/continue-tool.dto.ts
            schemas/tool-call.schema.ts
            schemas/calendar-draft.schema.ts
            tools.service.spec.ts
          reports/
            reports.module.ts
            reports.controller.ts
            reports.service.ts
            dto/create-report.dto.ts
            services/report-storage.service.ts
            schemas/report.schema.ts
            reports.service.spec.ts
          auth/            # module/controller/service/dto/schemas/test
          quota/           # module/service/schemas/test
          ai/
            ai.module.ts
            # facade: import package ai-provider, không sao chép adapter
          health/
            health.module.ts
            health.controller.ts
      test/
        integration/
          security-persistence.integration-spec.ts
          quota.integration-spec.ts
        contracts/
          chat-stream.contract-spec.ts
          tool-call.contract-spec.ts
        e2e/
          chat.e2e-spec.ts
          documents.e2e-spec.ts
          tools.e2e-spec.ts
          reports.e2e-spec.ts
        fixtures/          # dữ liệu tổng hợp, không chứa bí mật
    worker/
      package.json
      src/
        main.ts            # bootstrap riêng, không listen API public
        worker.module.ts
        features/
          document-analysis/
            document-analysis.module.ts
            document-analysis.processor.ts
            document-analysis.service.ts
            document-analysis.service.spec.ts
        maintenance/
          outbox-dispatcher.ts
          cleanup-runner.ts
          reconciliation-runner.ts
      test/
        integration/       # DB/outbox/Redis/storage/lease và restart
        contracts/         # payload tham chiếu và resultVersion
        e2e/               # job được giao lại, hủy/xóa/TTL; provider giả
  packages/
    job-runtime/           # hợp đồng/trạng thái, storage service MongoDB/Mongoose, queue producer,
                           # FileJobStore interface, quota lease, fencing; chủ: Tâm
    ai-provider/           # AiModule, interface, GeminiAdapter, test; chủ: Phát
  deploy/                  # API/worker/Redis/MongoDB/storage/TLS, không chứa khóa thật
  docs/
```

Tên thư mục là quy ước tổ chức, không phải yêu cầu cứng của framework. Không tạo kho hội thoại cloud chỉ để đủ mẫu thư mục. JobMetadata/Outbox/lease/tombstone vẫn chưa runtime; nội dung job ở storage tạm sau consent. Auth đã kết nối MongoDB và tạo indexes, không phải đã có toàn bộ DB/job migration. Chat thường vẫn không lưu nội dung server.

## NestJS: trách nhiệm của từng lớp

| Phần | Trách nhiệm | Không làm |
| --- | --- | --- |
| `*.module.ts` | Ghép imports, controller, provider và public exports | Không xử lý request hoặc chứa nghiệp vụ |
| `*.controller.ts` | Route HTTP, nhận DTO đã kiểm, gọi service, trả response/stream | Không trực tiếp gọi SDK Gemini hoặc query DB |
| `*.service.ts` | Điều phối nghiệp vụ, consent/phạm vi, kết quả, timeout | Không phụ thuộc UI hoặc ghi lịch thiết bị |
| `dto/*.dto.ts` | Lớp dữ liệu đầu vào HTTP và validation decorators | Không phải model DB, không chứa secret |
| `schemas/*.schema.ts` | Schema persistence MongoDB/Mongoose của feature có dữ liệu lưu | Không đưa model DB vào DTO public; runtime AI contract đặt riêng `contracts/` |
| `interfaces/*.interface.ts` | Kiểu nội bộ và interface adapter/storage service | Không thay validation dữ liệu từ mạng |
| `services/*-storage.service.ts` (khi cần) | Provider dữ liệu nội bộ cho feature lớn; giao dịch và conditional commit | Không gọi UI; không thêm lớp này nếu service hiện tại đã đủ gọn |
| `contracts/*.schema.ts` | Runtime Zod/schema kiểm đầu ra AI/tool/event khi triển khai | Không thay bằng TypeScript interface hoặc bỏ kiểm dữ liệu mạng |
| `*.spec.ts` | Test đơn vị gần lớp sở hữu | Không tự gọi provider trả phí mặc định |

`dto/` và schema Zod kiểm hợp đồng/runtime; `schemas/*.schema.ts` của storage service server là schema MongoDB/Mongoose, tách riêng model persistence khỏi DTO public. MongoDB là lựa chọn đề xuất bổ sung cho job/outbox; phiên bản driver/Mongoose và deployment replica set cần POC tuần 1. Có unique compound index theo owner + clientRequestId, không chỉ kiểm bằng code. Drizzle mobile/TanStack Query là đề xuất trước đó chưa tự động trở thành dependency đã cài.

Luồng request chi tiết: **middleware/giới hạn request → Guard → ValidationPipe(DTO) → Controller → Service → AI adapter hoặc Mongoose Model**. Tách kiểm output AI bằng runtime schema trước phát về mobile. Thứ tự Guard/Pipe theo vòng đời Nest. [Request lifecycle](https://docs.nestjs.com/faq/request-lifecycle).

DTO dùng class thay interface để validation runtime có thông tin; dự kiến `ValidationPipe` bật `whitelist` và `forbidNonWhitelisted`, kiểm giới hạn trường/nội dung và cấu trúc lồng. Transform chỉ dùng với kiểu đã định nghĩa và kiểm tra, không ép kiểu tùy ý. [Validation](https://docs.nestjs.com/techniques/validation).

Public exports tối thiểu: các feature backend dùng `AiModule`, `AuthModule`, `QuotaModule` qua provider/interface; không import service nội bộ hoặc storage service của feature khác. Mobile giữ nguyên feature UI/service/client/storage service, không dùng NestJS controller/DTO decorator trên giao diện.

## Tổ chức test và tiêu chí ghép

| Loại | Vị trí | Các ca cần có |
| --- | --- | --- |
| Backend unit | Cạnh controller/service/adapter, `*.spec.ts` | DTO/schema sai, tool ngoài danh sách, timeout, normalization; mock provider |
| Backend integration | `backend/test/integration/` | Kho thật dành riêng test, quota đồng thời/replay/restart; không dùng production |
| API contract | `test/contracts/` cả hai app | Envelope v1, stream bị chia nhỏ, partial/complete/error, schema tool |
| Backend HTTP e2e | `backend/test/e2e/` | Route + guard + pipe + service; proof sai, 429, reports; fake Gemini |
| Worker integration/e2e | `worker/test/` và `job-runtime` tests | Hai process, MongoDB/outbox/Redis/storage/lease, publish crash/stalled/retry/cancel/delete/TTL; fake Gemini |
| Mobile unit/UI | Feature tests | Render/trạng thái, gọi service, cancel/revoke/generation, bản nháp revision |
| Mobile integration | `mobile/test/integration/` | SQLite migration/claim queue, FileStore cleanup và native adapter |
| Mobile đầu-cuối | `mobile/test/e2e/` | Máy thật: ảnh → chữ → chat → bản nháp → xác nhận → mở lịch; offline/thiếu quyền/unknown |

Backend dự kiến Jest và `@nestjs/testing`; HTTP e2e dùng Supertest. Đây là hướng kiểm thử được tài liệu Nest hỗ trợ, chưa phải bộ test đã cài hoặc đã chạy. [Testing](https://docs.nestjs.com/fundamentals/testing).

Không coi test mock native hoặc HTTP e2e là bằng chứng ghi lịch thật. Kiểm provider thật dùng dữ liệu tổng hợp, có giới hạn chi phí và sự cho phép; tách khỏi test mặc định. Mỗi feature phải có UI/mobile/backend tests trước ghép, không chỉ có controller spec.

Chỉ khai báo script/package/CI thực tế khi scaffold tồn tại. Kiểm job cần MongoDB/Redis/storage test riêng và hai process API/worker; mock unit không chứng minh tiếp tục sau khi app đóng. Không chạy test phá hạ tầng production.

### Ranh giới tác vụ và worker

Yêu cầu cập nhật 08/10/2026: một instance consumer duy nhất, tách khỏi API, BullMQ `concurrency: 5` (tối đa 5 job đồng thời, không giới hạn tổng 5 job). Queue dư giữ waiting; không bulk dequeue rồi `Promise.all`. Maintenance giới hạn cùng process, không mở worker thứ hai. Replicas=1 và lease/fencing độc quyền chặn instance trùng; worker candidate chưa claim trước khi worker cũ drain/stop. Global queue cap 5 là phòng vệ bổ sung, không bảo đảm singleton. Chi tiết và fault tests ở [spec](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules); runtime chưa triển khai.

| Thành phần dự kiến | Nơi chạy | Trách nhiệm / giới hạn |
| --- | --- | --- |
| `OfflineQueueRunner` | Trong app mobile, kích hoạt khi foreground + online | Claim SQLite, gửi AI chưa gửi, kiểm consent/expiry/generation và backoff; không chạy CPU nặng, không đồng bộ Google |
| `CalendarRefreshCoordinator` | Feature lịch trên mobile | Đọc lại kho lịch OS, cập nhật snapshot màn hình và đối chiếu journal/nhắc do app quản lý; không gọi Google REST |
| Bộ thực thi native OCR/PDF | Kotlin, ngoài luồng giao diện | Xử lý trang tuần tự, hủy, checkpoint, giới hạn bộ nhớ; Promise/async ở JS không tự chuyển CPU sang luồng khác |
| Bộ đồng bộ tài khoản | Hệ thống/tài khoản đã cấu hình trên điện thoại | Trao đổi Google ↔ lịch OS, có lịch chạy/độ trễ riêng; không phải worker Lens sở hữu |
| Worker cloud tài liệu | Process/container riêng trên server | Phân tích tài liệu dài, dispatcher, cleanup và đối soát; không ghi lịch, không thay bộ chạy AI offline trên máy |

`OfflineQueueRunner` là bộ chạy hàng đợi mobile, không phải Node worker thread/process. Không dùng từ worker để hứa mobile tiếp tục chạy sau khi bị đóng. Worker cloud đã nhận job có thể tiếp tục độc lập với app/API; cùng VPS vẫn chung rủi ro host, cần giới hạn CPU/RAM, restart, shutdown và queue/DB/storage bền vững. Không gắn hủy job vào việc đóng HTTP connection.

## Hợp đồng giao tiếp

### UI → core

| Lệnh dự kiến | Sự kiện / kết quả |
| --- | --- |
| `sendMessage(input)`, `cancelRequest(id)` | `ChatEvent`: pending, delta, complete, interrupted, error |
| `importDocument(uri)`, `cancelDocument(id)` | `DocumentEvent`: progress, text, paused, error |
| `updateDraft(id, revision, fields)`, `confirmDraft(id, revision)` | `DraftEvent`, `CalendarResult`: saved, failed, unknown |
| `readHistory()`, `deleteConversation(id)`, `deleteAll()` | Snapshot hoặc sự kiện xóa/đổi generation |
| `submitReport(selectedContent)` | Mã tiếp nhận hoặc lỗi |
| `createDocumentJob(manifest)`, `uploadJobInput(id)`, `submitDocumentJob(id)` | uploading, accepted/dispatch_pending, queued; không trộn phần trăm upload với xử lý |
| `refreshDocumentJob(id)`, `fetchDocumentJobResult(id)` | Snapshot có version/expiry, kết quả hoàn chỉnh; kiểm owner và generation |
| `cancelDocumentJob(id)`, `deleteDocumentJob(id)` | cancel_requested/cancelled hoặc deletion_pending/deleted; offline là chờ gửi |

UI không gọi HTTP, SQLite hoặc native trực tiếp. Core phát sự kiện qua `subscribe()`; UI hook chỉ chuyển sự kiện thành trạng thái hiển thị. Xác nhận trong UI vẫn phải qua kiểm bản nháp và cổng native cuối.

### Core → backend

| API dự kiến | Dữ liệu / trách nhiệm |
| --- | --- |
| `POST /v1/chat/stream` | requestId, generation, nội dung đã đồng ý; trả luồng chuẩn hóa |
| `POST /v1/documents/analyze` | Nội dung/ảnh được chọn và đồng ý; kiểm giới hạn, phân tích AI, không mặc định upload tệp gốc |
| `POST /v1/chat/continue` | turnId, toolCallId, kết quả đọc công cụ tối thiểu; có xác thực/phạm vi |
| `POST /v1/reports` | Nội dung người dùng chọn, lý do; trả mã tiếp nhận |
| Nhóm API xác thực bản cài | Challenge/proof/credential; chi tiết giao thức chốt khi thử nền tảng |

### API job tài liệu dự kiến

| Route | Hợp đồng tối thiểu |
| --- | --- |
| `POST /v1/document-jobs` | owner từ credential, clientRequestId, fingerprint, consentVersion, mục đích, manifest/khoảng trang, referenceTime/timezone; tạo phiên uploading, không enqueue |
| `PUT /v1/document-jobs/:id/input` | Input text/tệp qua stream, giới hạn bytes/checksum; bytes immutable khi đã submit; MVP không upload tiếp nối |
| `POST /v1/document-jobs/:id/submit` | Kiểm tệp hoàn chỉnh, quota/budget; DB job + outbox cùng giao dịch; trả 202 với accepted/dispatch_pending hoặc queued, statusUrl/deadline |
| `GET /v1/document-jobs?clientRequestId=...` | Tra theo owner/mã yêu cầu hoặc list job của user đã xác thực; phân trang, không list của người khác |
| `GET /v1/document-jobs/:id` | status, phase, progress hợp lệ, attemptCount, stateVersion, deadline/expiresAt, mã lỗi đã lọc; không raw stack/provider response |
| `GET /v1/document-jobs/:id/result` | Chỉ succeeded còn TTL/owner; resultVersion/checksum/schema; 409 chưa sẵn sàng, 410 hết hạn |
| `POST /v1/document-jobs/:id/cancel` | Idempotent; cờ bền vững và cooperative cancellation; không remove active job mù |
| `DELETE /v1/document-jobs/:id` | Tombstone/đổi generation/khóa đọc trước dọn, trả 202 deletion_pending hoặc trạng thái deleted đã xác minh |

Client không gửi owner tùy ý, đường dẫn tệp server, Redis config hoặc URL tải tùy ý. 401: auth; 404: không tồn tại/không có quyền để tránh dò; 409: version/đầu vào/trạng thái; 410: hết hạn được kiểm owner; 413/422: đầu vào; 429: quota; 503: hạ tầng chưa tiếp nhận. Chỉ lỗi dữ liệu/phiên bản xác định mới hiện lỗi vĩnh viễn; mất response cần tra clientRequestId trước tạo lại. Proof một lần không được lưu trong queue rồi replay mỗi lần retry; worker tin việc đã tiếp nhận trong DB và kiểm consent/cancel/deadline/budget hiện hành.

App lưu `CloudJobRefs`, `CloudResultImports`, `PendingRemoteDeletions` trong storage service feature tương ứng qua hợp đồng xóa chung. Status polling chỉ khi foreground/online, gộp theo jobId và dừng terminal; QueueEvents không là nguồn trạng thái duy nhất. Không thêm websocket/push bắt buộc.

Khóa Gemini chỉ ở backend. Mọi API nội dung đều qua kiểm cấu trúc, xác thực và hạn mức. Luồng chat dùng envelope có mã yêu cầu/lượt, loại sự kiện và kết thúc rõ; framing, credential và mã lỗi cụ thể phải được chốt trong schema v1, không suy từ hình.

## Luồng 1 — Chat và API streaming

![Sequence kỹ thuật UI đến core, backend, Gemini và chiều phản hồi](images/luong-api-tro-chuyen.png)

`UI → MobileFacade → RequestCoordinator → ChatApi/HttpClient → Guard → Controller → ChatService → GeminiAdapter`.

Core kiểm consent/generation và lưu trạng thái. Backend chuẩn hóa đầu ra provider; parser core phát ChatEvent. Chỉ tool-call hoàn chỉnh, hợp schema mới được dispatch. Hủy/xóa/thu hồi đồng ý: abort và vô hiệu generation; phần trả lời gián đoạn không tự gửi lại.

## Luồng 2 — Tool-call và ghi lịch

![Sequence kỹ thuật kiểm công cụ, bản nháp, xác nhận, nhật ký và ghi native](images/luong-cong-cu-lich.png)

`complete tool_call → ToolDispatcher → DraftService → UI → confirm(revision) → CalendarService → journal → NativeAdapters → OS Calendar`.

Hình gom DraftService vào cột CalendarService để gọn. Xác nhận phải gắn với revision hiện tại. Nếu OS đã ghi nhưng app chưa lưu journal, trả/khôi phục trạng thái unknown; đối chiếu lịch khi có quyền hoặc kiểm thủ công, không tự insert lại.

Công cụ đọc lịch: `ToolDispatcher → Permission → CalendarAdapter.read(range) → busy/free → ChatApi.continue()`, chỉ gửi phần đã đồng ý. Server/AI không có quyền ghi lịch; đồng bộ Google/iCloud do hệ điều hành.

## Luồng 3 — Ảnh/PDF trên máy

![Sequence DocumentService, native OCR/PDF và storage service](images/luong-du-lieu-tren-may.png)

`UI → MobileFacade → DocumentService → DevicePolicy → Native OCR/PDF → LocalStorage → DocumentEvent`.

Kiểm loại/kích thước trước đọc; PDF theo trang, checkpoint và giải phóng tài nguyên. Máy yếu giảm kích thước/lượt trang, nóng thì tạm dừng. UI cho sửa và chọn chữ; gửi AI là lệnh riêng có consent, không mặc định upload tệp gốc.

## Luồng 4 — Hàng đợi AI trên máy và phục hồi

![Sequence worker foreground, claim hàng đợi, kiểm hiệu lực và cập nhật kết quả](images/luong-hang-doi-phuc-hoi.png)

`foreground + online → OfflineQueueRunner → claim pending → consent/expiry/generation → RequestCoordinator/ChatApi → terminal/backoff/interrupted`.

Hình rút gọn RequestCoordinator trong cột ChatApi. Worker chỉ lấy yêu cầu chưa gửi; claim có giao dịch, tuần tự để tránh hai tác vụ lấy cùng yêu cầu. App bị đóng thì không cam kết tiếp tục chạy; khi mở lại, phục hồi trạng thái đang chạy về trạng thái cần kiểm, không suy đoán chưa gửi.

Lịch unknown dùng journal recovery riêng, không đưa vào queue AI hoặc tự ghi lại. Không có worker đồng bộ chat cloud.

## Luồng 5 — Google thay đổi và Lens cập nhật lịch

![Hai tầng: Google đồng bộ về lịch OS, Lens đọc lại kho lịch trên máy](images/luong-cap-nhat-lich.png)

```mermaid
sequenceDiagram
  participant G as Google Calendar
  participant S as Bộ đồng bộ tài khoản
  participant O as Kho lịch hệ điều hành
  participant C as CalendarRefreshCoordinator
  participant U as Giao diện Lens
  G->>S: Thay đổi sự kiện (phụ thuộc cấu hình/mạng)
  S->>O: Đưa thay đổi về thiết bị
  Note over G,O: Không có SLA cloud; Lens không ép đồng bộ
  U->>C: Foreground / vào lịch / kéo làm mới
  C->>O: Kiểm quyền, đọc khoảng đang xem ngoài luồng UI
  O-->>C: Snapshot hoặc lỗi quyền/đọc
  C-->>U: Dữ liệu trên máy + thời điểm đọc / chưa xác minh
```

`calendar/` dự kiến có `services/calendar-refresh-coordinator.ts`, `services/reminder-reconciliation.service.ts`, `native/calendar-change-source.ts` và tests riêng; tất cả thuộc Tâm, cùng hợp đồng vòng đời app và tính năng lịch. Không tạo module sync phía backend.

- Mốc bắt buộc: khởi động/quay lại foreground, vào lịch, làm mới, trước đọc bận/rảnh và trước xác nhận nếu có quyền đọc. Luôn kiểm quyền ghi/lịch đích/revision trước ghi; chỉ có quyền ghi thì không giả đã kiểm xung đột.
- Tín hiệu native chỉ đánh dấu snapshot cần đọc lại: Android có thể dùng `ContentObserver`. Không giả thư viện Expo đã có listener dùng được; cố định phiên bản/thử bản thật tuần 1. Listener là tối ưu có điều kiện, không thay mốc làm mới bắt buộc. [ContentObserver](https://developer.android.com/reference/android/database/ContentObserver), [Expo Calendar](https://docs.expo.dev/versions/latest/sdk/calendar/).
- Gộp tín hiệu dồn, chỉ một lần đọc đang chạy/khoảng; nếu có tín hiệu mới thì đánh dấu cần đọc lại. Loại kết quả cũ bằng generation khi đổi khoảng, thu hồi quyền hoặc rời feature. Không polling liên tục. Lỗi đọc tạm thời retry tối đa 2 lần trong phiên active, không retry lỗi quyền; người dùng vẫn có nút làm mới.
- Snapshot ở bộ nhớ, không sao chép toàn bộ lịch vào SQLite. Không thấy sự kiện trong khoảng đọc không đủ kết luận đã xóa: đối chiếu eventId/journal bằng lookup khi có quyền, kể cả khi sự kiện đã dời ngoài khoảng.
- Nhắc OS để hệ thống quản lý. Với nhắc riêng của Lens, chỉ sửa/hủy sau khi xác minh sự kiện đổi/xóa; lỗi quyền/đọc giữ trạng thái chưa xác minh. Không sửa nhắc của app khác, không tự ghi đè bản nháp hoặc tái tạo sự kiện.
- Nhãn UI: “Đọc lịch trên máy lúc …”, “Chưa xác minh”, “Đã lưu trên thiết bị”; không báo “Google đã đồng bộ”. Nút làm mới Lens không ép cloud sync. Tài khoản tắt sync/mất mạng/lịch local dùng hướng dẫn cài đặt hoặc mở ứng dụng Lịch. [Calendar Provider](https://developer.android.com/identity/providers/calendar-provider).

Khi Lens bị đóng, bộ đồng bộ tài khoản có thể tiếp tục làm việc theo chính sách hệ thống; bản thân Lens không chạy coordinator. Mở lại app mới đối chiếu. Vì vậy nhắc riêng có thể chưa phản ánh sự kiện sửa bên ngoài lúc app đóng; ưu tiên nhắc hệ thống, công bố giới hạn thay vì hứa realtime.

## Luồng 6 — Tài liệu dài, thoát app và lấy kết quả

![Upload, tiếp nhận và worker riêng; đóng app không hủy job đã được tiếp nhận](images/luong-job-tai-lieu.png)

```mermaid
sequenceDiagram
  participant M as App và SQLite
  participant A as API NestJS
  participant D as MongoDB và storage tạm
  participant W as Dispatcher và worker riêng
  participant Q as Redis / BullMQ
  participant G as Gemini
  M->>M: Lưu clientRequestId, consent và generation
  M->>A: Tạo phiên, tải input, submit
  A->>D: Kiểm input; commit job accepted + outbox
  A-->>M: 202 + jobId + trạng thái tiếp nhận
  Note over M,A: App có thể đóng; mất response thì tra mã cũ
  W->>D: Lấy outbox đã commit
  W->>Q: Publish tham chiếu, queueJobId ổn định
  Q->>W: Consumer lấy job
  W->>D: Claim lease/runVersion; kiểm TTL, cancel và budget
  W->>G: Nội dung đã được đồng ý
  G-->>W: Kết quả
  W->>D: Kiểm schema; lưu result; commit có điều kiện
  M->>A: Mở lại, lấy status/result có xác thực
  A->>D: Kiểm owner, state và expiresAt
  A-->>M: Kết quả hoàn chỉnh + resultVersion
  M->>M: Kiểm generation, nhập một lần; lịch vẫn phải xác nhận
```

### Tiếp nhận bền vững, retry và chống xử lý trùng

- MongoDB là nguồn chuẩn cho trạng thái nghiệp vụ, ownership, outbox và quyền xử lý; Redis giữ queue/lock, không là kho duy nhất cho kết quả. Unique owner + clientRequestId/fingerprint chống submit trùng.
- Tệp đầu vào phải đóng/kiểm hoàn chỉnh trước submit. Job + outbox + giữ chỗ quota/budget được ghi trong một giao dịch. Commit rồi Redis chưa nhận: accepted/dispatch_pending, không queued giả.
- Dispatcher trong worker quét outbox qua lease ngắn, publish bằng queueJobId ổn định tới deadline. Nếu chết sau publish thì gửi lại cùng mã và kiểm DB. Consumer có thể chạy trước khi publisher ghi queued: cập nhật queued có điều kiện, không ghi đè processing/terminal.
- `DocumentAnalysisProcessor` với `@nestjs/bullmq` chỉ đăng ký ở worker root. BullMQ lấy job, không tự pop Redis thủ công. Parser/CPU nặng dùng subprocess giới hạn CPU/RAM/timeout để không nghẽn event loop gia hạn lock.
- Claim DB tăng runVersion, kiểm cancel/deleted/expired và budget, tổng lần thực thi tối đa 3. Mất lease/lock thì không được commit. Checkpoint an toàn giúp tái dùng bước đã hoàn tất; provider nhận việc rồi timeout chưa có checkpoint vẫn có thể bị gọi lại/tính phí. Không hứa exactly-once. [Idempotent jobs](https://docs.bullmq.io/patterns/idempotent-jobs).
- `attempts/backoff` và retry SDK không được nhân vượt tổng giới hạn DB/deadline. `stalled` là sự kiện có thể dẫn tới giao lại, không là state nghiệp vụ. [Stalled](https://docs.bullmq.io/guide/jobs/stalled), [Retry](https://docs.bullmq.io/guide/retrying-failing-jobs).
- Chỉ succeeded sau tệp kết quả hợp lệ và conditional commit khi runVersion/generation còn hiệu lực. BullMQ returnvalue chỉ mã/tham chiếu; failedReason/raw provider error phải được lọc, không chứa văn bản AI hoặc bí mật.

### Hủy, xóa, hết hạn và đối soát

![Trạng thái nghiệp vụ cloud job, các nhánh lỗi/hủy/xóa và hạn xử lý](images/vong-doi-job-tai-lieu.png)

Cancel/delete ghi DB trước, không chỉ remove queue job. Cancel hợp tác từng bước; delete khóa read/publish rồi dọn input/checkpoint/provider file/result, tombstone thắng writer cũ. Không hủy chỉ vì HTTP disconnect hoặc app đóng.

Reconciliation kiểm outbox chưa publish, lease hết hiệu lực, job mất trong Redis, nonterminal tới deadline và tệp mồ côi. Chỉ tái publish nếu DB cho phép và không còn active lease; terminal không chạy lại. Cleanup idempotent có lease chống hai replica dọn cùng mục. Vòng quét DB giới hạn chạy trong worker để kiểm TTL khi Redis hỏng; queue `document-maintenance` có thể thực hiện đơn vị dọn nhưng không là trigger duy nhất. Không đặt cron nặng trong API.

Xóa/thu hồi offline dùng PendingRemoteDeletions không chứa nội dung, giữ credential tối thiểu và gửi trước submission mới. Tâm ghép hợp đồng xóa chung; Tâm sở hữu gửi/xác nhận delete job cloud; Thanh chỉ dọn tài liệu local của mình. UI phân biệt đã xóa local, chờ gửi cloud, đang dọn và đã dọn; không hồi sinh khi tải kết quả lại.

Thời hạn theo spec: upload 15 phút, job deadline 15 phút từ accepted, input/derived text ≤24 giờ từ nhận và dọn khi terminal, result 24 giờ từ succeeded nhưng ≤48 giờ từ accepted, metadata tối thiểu ≤30 ngày. API/worker chặn quá hạn dù cleanup chưa chạy. không backup raw content dài hạn và phải xét tệp upload dở/provider file nếu có.

### Deploy và giới hạn lỗi

| Runtime | Được phép | Không được phép |
| --- | --- | --- |
| API NestJS | Chat, auth/quota/reports, upload/submit/status/result/cancel/delete | Consumer hoặc parse/cleanup PDF nặng |
| Worker riêng | Dispatcher, consumer phân tích, cleanup/đối soát; health nội bộ | API public, Google token hoặc ghi lịch điện thoại |
| Redis | Queue tham chiếu, lock và queue state | Raw content, secret, public port hoặc eviction tùy ý |
| MongoDB | Security metadata, JobMetadata/Outbox/lease/tombstone | Kho hội thoại cloud/raw result trong metadata |
| Volume tệp VPS | Input/checkpoint/result tạm, quyền filesystem | Tệp public, URL client tùy ý hoặc lưu vô hạn |

Redis cần persistence/AOF đã kiểm, `maxmemory-policy=noeviction` và cảnh báo đầy; không âm thầm xóa job. API fail nhanh khi hạ tầng chưa tiếp nhận; worker reconnect phù hợp. Không cam kết không mất dữ liệu khi host/volume hỏng. [Production BullMQ](https://docs.bullmq.io/guide/going-to-production).

API/worker có entrypoint, health, resource limits, restart và graceful shutdown riêng. Cùng VPS vẫn chung rủi ro host. Cần kế hoạch phục hồi, backup metadata có thời hạn, metrics heartbeat/queue age/failed/stalled/storage/deletion backlog và chi phí. Worker sống không đồng nghĩa job tiến triển. Dashboard queue quản trị phải private/có auth; log không chứa nội dung/tên tệp/URL có quyền truy cập.

## Khởi tạo và bảo mật

`App entrypoint → migrations → storage service → recover journal/queue → Facade Provider → UI`.

Khi dùng AI: `consent → network → challenge/proof → backend verify → quota → AI`. Xác thực production không đạt thì AI bị chặn; cục bộ vẫn dùng được. Android dùng hướng Play Integrity.

## Dữ liệu và nguồn chuẩn

| Nơi lưu | Dữ liệu | Không được suy diễn |
| --- | --- | --- |
| SQLite / tệp riêng | Conversations, Messages, Attachments, Pages, Drafts, AiRequests, OperationJournal | Riêng ứng dụng không đồng nghĩa đã mã hóa |
| SQLite job local | CloudJobRefs, CloudResultImports, PendingRemoteDeletions | Tham chiếu không đồng nghĩa đã tiếp nhận; cần state server và credential |
| SecureStore | Thông tin xác thực bản cài dung lượng nhỏ | Không lưu tài liệu/hội thoại lớn hoặc khóa provider |
| OS Calendar | Sự kiện và cơ chế nhắc được chọn | Ghi thành công trên máy không đồng nghĩa đã sync cloud |
| MongoDB phía server | Xác thực/challenge/counter/quota/reports, JobMetadata/Outbox/lease/tombstone | Không raw input/result; không thay volume tệp riêng |
| Redis/BullMQ | Payload tham chiếu và queue lock/state | Không raw input/result, secret hoặc quyền truy cập API |
| Volume tệp riêng trên VPS | Input/checkpoint/result của job cloud đã consent | Tạm theo TTL; không phải đồng bộ/sao lưu hội thoại |

Các tên trên là mô hình khái niệm, chưa phải schema thật. Xóa Lens không tự xóa sự kiện OS Calendar; thu hồi consent không thu hồi nội dung đã gửi. Nhật ký SQLite và OS Calendar không có giao dịch chung, không cam kết exactly-once tuyệt đối.

## Các nhánh lỗi bắt buộc

| Điều kiện | Core / backend | UI |
| --- | --- | --- |
| Offline, chưa gửi | Lưu pending, gửi khi foreground/còn hiệu lực | Hiện yêu cầu chờ |
| Timeout/429/AI lỗi | Phân loại transient; retry hữu hạn, dừng khi hết budget | Lỗi và lựa chọn tiếp tục |
| Stream bị ngắt | interrupted; không thực thi partial tool-call | Giữ phần đã nhận, không báo hoàn tất |
| Cancel/delete/revoke | Abort + generation invalidation + dọn queue/tệp phù hợp | Không hồi sinh nội dung đã xóa |
| Thiếu quyền | Chặn thao tác tương ứng; phương án hệ thống/thủ công | Giải thích và cho lựa chọn |
| Calendar unknown | Journal reconcile hoặc kiểm thủ công; không auto-write | Mở lịch kiểm, không báo giả đã lưu |
| PDF hỏng/thiếu RAM/dung lượng | Dừng an toàn, giải phóng, checkpoint hợp lệ | Chọn lại/nhập tay; cloud chỉ nếu đồng ý |
| Tool-call sai/ngoài danh sách | Chặn dispatch; không tải/chạy mã plugin | Thông báo không hỗ trợ |
| Job upload/submit chưa rõ | Tra owner/clientRequestId; chưa commit không 202, không tạo lại mù | Upload chưa xong/đang xác minh tiếp nhận |
| Redis/worker/storage lỗi | Outbox/lease/đối soát trong deadline, fail rõ khi hết hạn | Trạng thái chờ/phục hồi; local/chat không bị ép cloud |
| Job cancel/delete/expiry | Cờ DB/tombstone chặn output muộn, cleanup có retry | Offline là chờ gửi, không giả đã xóa server |
| Job succeeded hoặc result expired | Owner/schema/TTL/resultVersion, import SQLite có giao dịch | Kết quả hoàn chỉnh hoặc hết hạn, lịch vẫn phải xác nhận |

## Triển khai dự kiến

Mobile: Expo development build có module native; Chỉ Android. API NestJS và worker độc lập trên VPS; MongoDB/Redis/volume tệp riêng, HTTPS và giám sát lỗi/chi phí. Chưa chốt phiên bản driver/Mongoose, cổng, reverse proxy, cấu hình volume tệp hoặc lệnh deploy; không coi là đã cấu hình. `deploy/**` phải biểu diễn resource limits/volumes/private networking, không chứa credential thật.

Kiểm phiên bản/SDK, quyền, chữ ký và 16 KB theo [checklist phát hành](store-release.md). Môi trường thử và production tách riêng; không dùng mock integrity hoặc khóa phát triển cho bản thật.

Căn cứ công nghệ: [nghiên cứu](research.md). Phân công fullstack theo tính năng và tiến độ: [kế hoạch 8 tuần](implementation-plan.md).

## Lựa chọn lưu trữ đề xuất sau rà soát

SQLite trên điện thoại vẫn là nguồn dữ liệu chính cho lịch sử chat, tài liệu local, bản nháp và hàng đợi offline; không chuyển các dữ liệu này lên MongoDB. MongoDB là **đề xuất bổ sung phía server** để giữ metadata xác thực/job/outbox/lease/tombstone, không bắt buộc bởi PDF 1.1; package Mongoose đã cài nhưng DB chưa kết nối. Redis/BullMQ giữ hàng đợi tham chiếu, không thay database hay kho tệp.

Không dùng S3, MinIO hoặc dịch vụ object storage. Input/checkpoint/result cloud tạm ở volume filesystem riêng trên VPS, ngoài web root; API và worker mount cùng volume, API kiểm owner trước đọc/ghi. Dùng mã tệp do server sinh, không nhận đường dẫn tùy ý; chống path traversal/symlink, giới hạn dung lượng, ghi tệp tạm rồi rename nguyên tử và kiểm checksum. MongoDB chỉ giữ tham chiếu tệp và metadata, không nhét PDF/ảnh/base64 vào document.

Job + outbox + reservation quota/budget cần giao dịch nhiều document: MongoDB phải cấu hình replica set, không dùng standalone rồi giả định transaction hoạt động. Replica set một node đủ cho POC transaction nhưng **không tạo HA**; chọn write concern phù hợp và kiểm phục hồi. DB commit và ghi filesystem không có giao dịch chung: input phải đóng hoàn chỉnh trước accepted; result chỉ succeeded sau ghi bền vững và conditional DB commit. Cleanup đối soát tệp mồ côi/thiếu tệp, không báo thành công trước commit.

TTL MongoDB chỉ hỗ trợ dọn metadata đã tới purgeAt sau khi xử lý xong; không xóa tệp trên volume, không bảo đảm xóa đúng từng giây. API/worker vẫn kiểm expiresAt, cleanup chủ động xóa nội dung, sau đó giữ tombstone tối thiểu theo thời hạn spec. Không TTL-xóa job/outbox còn chạy hoặc biên nhận xóa chưa hoàn tất. Volume/DB hỏng có thể làm mất job/kết quả; tách process chỉ cách ly một phần, không cách ly lỗi host. MVP một VPS, không hứa scale worker sang máy khác khi chưa có cách truy cập tệp tương ứng.

## Quản trị, dữ liệu và triển khai bổ sung

Chi tiết: [admin/flags](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules), [CD/rollback](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules). Admin web → API quản trị → flags/audit/metadata chỉ đọc release; CD manual job → deployer host → rollback. Hai đường độc lập, không tầng registry/microservice platform hoặc API rollback trên admin.

| Vùng source dự kiến | Trách nhiệm |
| --- | --- |
| apps/admin/src/features/flags, releases, audit | UI flags/audit/metrics; releases chỉ đọc, không nút rollback hoặc Docker command |
| backend/src/features/auth (admin session/MFA) | Login/MFA/session/RBAC/CSRF, tách installation auth |
| backend/src/features/feature-flags | DTO/schema/controller/service/storage service MongoDB, revision/audit transaction |
| backend/src/features/platform-admin | Metrics/release/status chỉ đọc và audit; không rollback route hoặc Docker socket |
| packages/feature-flags | Reader/contracts/default/freshness cho API/worker; không UI/admin mutation |
| deploy/deployer | CD runner gọi host: lock/journal/digest/mount/health/routing/retention/rollback |

API/worker từ cùng image release nhưng entrypoint/resource/health riêng; admin static build trong image. Deployer ngoài API/AI consumer, có recovery không phụ thuộc admin. MongoDB/Redis/proxy không rollback/prune cùng image ứng dụng. Flags stale chặn paid work mới nhưng không tắt cleanup/consent/owner. DB/queue/result/flag compatibility kiểm trước cả deploy/rollback; mount và DB commit không atomic.

Flow admin và CD nằm trong hai mục tương ứng của spec; không tạo PNG trùng lặp. Sơ đồ tổng quan tách CD/deployer khỏi đường admin API.

## Ranh giới source hiện có và mục tiêu

Hiện có npm workspaces apps/mobile và apps/backend. Auth có nghiệp vụ và UI login/register/verify/forgot/reset/profile/change/delete, IntroAnimation/LensIllustration, AuthProvider/session/API/SecureStore và Google native adapter. Guard đối chiếu session/user MongoDB. Admin/worker/deploy/packages và AI/lịch/tài liệu vẫn khung, không nhận đã triển khai.

Quy ước NestJS gọn: mỗi feature có feature.module.ts, controller/service tại root feature khi chỉ một controller/service; dto/ cho request validation, schemas/ cho Mongoose persistence và tests/. Không dùng thư mục repositories; service inject Mongoose Model và giữ nguyên transaction/index/ownership. Feature lớn có thể tách provider dữ liệu trong services/ nhưng không thêm abstraction rỗng. Không tạo controller/service giả cho feature chưa làm hoặc ép module stateless có collection.

Google identity: mobile → BE challenge/nonce → Credential Manager chọn account → ID token về app → BE kiểm claims/nonce → user/session, không Calendar API. Admin web → admin/session/RBAC → flags/audit/release chỉ đọc. Rollback: người có quyền CD → manual job → deployer host; không qua admin API. Backend không đọc SQLite mobile.

<a id="auth-runtime-hien-co"></a>
## Auth runtime hiện có

Sơ đồ này ánh xạ code đang có; browser là contract cookie BE đã test, chưa có app admin UI.

```mermaid
flowchart LR
  subgraph Mobile["React Native"]
    UI["React / AuthProvider"] --> SM["SessionManager"]
    SM --> MEM["Access token: memory"]
    SM --> SS["Refresh: SecureStore"]
    SM --> API["Auth API adapter"]
  end
  API -->|"HTTPS · JSON / Bearer"| CTRL["NestJS controller + DTO"]
  WEB["Browser: access memory"] -->|"HTTPS · HttpOnly cookie"| CTRL
  CTRL --> AUTH["AuthService / SessionService"]
  AUTH --> DB["MongoDB replica set"]
  AUTH --> G["Google ID-token verifier"]
  AUTH --> SMTP["SMTP qua TLS"]
  GUARD["AccessTokenGuard + RolesGuard"] --> AUTH
  CTRL --> GUARD
```

Luồng login: validate DTO → kiểm password Argon2id/Google identity → session transaction có authVersion fence → mobile nhận access + refresh, web chỉ nhận access và Set-Cookie. Mobile ghi refresh vào SecureStore thành công rồi mới công bố access/user trong memory. Cookie host-only, Secure/HttpOnly/Strict, path /v1/auth; web Origin chính xác + X-Lens-Client:web, mobile X-Lens-Client:mobile và không Origin. Hai loại session không đổi transport cho nhau.

Luồng request bảo vệ: Bearer → verify chữ ký/HS256/iss/aud/exp/type → kiểm session expiry/revoked và user active/authVersion → role lấy DB → controller. Email chưa xác minh không chặn phiên tài khoản active; emailVerified vẫn phản ánh bằng chứng thật. Không query user/role từ body. Access 5 phút; refresh opaque có expiry tuyệt đối 30 ngày.

Luồng refresh: mobile đọc SecureStore, web browser gửi cookie → atomic CAS hash hiện tại → thêm hash cũ vào usedHashes và xoay secret → trả token mới. Reuse token cũ revoke session kể cả access chưa hết hạn. Session tối đa 2000 rotations, không gia hạn vô hạn. FE single-flight, retry request 401 đúng một lần; generation chặn response user cũ. Không tự retry refresh sau timeout mất response: server có thể đã xoay, lần sau có thể cần login lại.

Luồng password: register → DTO/rate limit → Argon2id → transaction tạo user active/emailVerified=false + session → commit → tokens/profile → SecureStore/memory → signed-in. Không mail/verification/login thứ hai; duplicate 409 không ghi đè, session lỗi rollback account. Route verify/resend còn cho dữ liệu pending legacy, không thuộc đăng ký mới. Forgot generic accepted; reset transaction cập nhật hash, tăng authVersion và revoke. Change/DELETE cần Bearer và currentPassword hoặc Google reauth proof một lần 2 phút, gắn user/version. Google-only dùng proof tạo password. Logout dùng refresh credential; logout-all dùng Bearer và tăng authVersion. DELETE transaction xóa dữ liệu auth; jobs/file cleanup toàn sản phẩm chưa có.

### Luồng Google native Android

```mermaid
sequenceDiagram
  participant M as App Android
  participant N as Credential Manager
  participant B as API NestJS
  participant D as MongoDB
  M->>B: POST google/native/start (purpose)
  B->>D: Challenge hash + nonce + hạn 5 phút
  B-->>M: challengeId + nonce
  M->>N: Hiện bảng chọn tài khoản (Web Client ID, nonce)
  N-->>M: Google ID token hoặc hủy/lỗi
  M->>B: POST google/native (challengeId, ID token)
  B->>D: Claim challenge một lần, kiểm owner/session/expiry
  B->>B: Xác minh chữ ký, issuer, audience, expiry, nonce, verified email
  B-->>M: Login: access + refresh; reauth: proof một lần; link: ok
  M->>M: Access memory, refresh SecureStore
```

Không mở browser qua Expo WebBrowser; không Calendar scope, offline grant, client secret hoặc callback BE cho mobile. Nonce claim phải khớp nonce BE cấp; ID token chỉ đi qua HTTPS, không log/lưu SQLite. Link/reauth dùng Bearer và challenge gắn session/user/version. SDK provider session được signOut sau lấy token; phiên Lens do SessionManager quản lý. Hủy/lỗi không cấp phiên, không fallback browser. Android không có Play Services dùng email.

Các route browser cũ còn code/test tương thích nhưng UI không gọi; để GOOGLE_OAUTH_CLIENT_ID/SECRET trống. Endpoint ID-token không challenge bị khóa mặc định; chỉ test compatibility override, không có env bật.

Email: SMTP gửi HTTPS `/v1/auth/action#purpose=...&token=...` → bridge CSP → người dùng bấm mở scheme app → explicit POST verify hoặc reset. GET không consume token, bridge không reflect query. Callback/bridge no-store/no-referrer; proxy phải redaction query code/state, không analytics. Quy tắc email và trường hợp lỗi trong [spec](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules).

```text
apps/backend/src/
  main.ts / app.module.ts / configure-app.ts
  infrastructure/
    config/       # kiểm cấu hình, không secret mặc định
    database/     # kết nối replica set và indexes
  features/
    auth/         # module/controller/service, controllers/, services/, dto/, schemas/, security/
    users/        # profile/controller/service/schema
    oauth/        # Google adapter + identity/attempt/grant schema
    rbac/         # enum, access/roles guards và decorator
    mail/         # SMTP adapter
    health/       # liveness/readiness auth scope
    ...           # feature AI/jobs/admin chưa nghiệp vụ
apps/mobile/
  src/app/        # khởi tạo một session manager
  src/features/auth/
    screens/      # AuthScreen: bố cục và điều phối trạng thái màn hình
    components/   # GoogleButton, icons, hero, IntroAnimation và Lottie
    context/      # AuthProvider, đăng ký trạng thái phiên
    api/          # auth.api.ts: endpoint và request/response của Auth
    services/     # session manager, Google native, validation/deep link
    storage/      # refresh-token.storage.ts: SecureStore, không access token
    types/ · tests/
  src/shared/
    api/          # HTTP client: HTTPS, timeout, bearer per-request, lỗi; không tự retry
    components/   # chỉ component thật sự dùng chung, hiện còn khung
    storage/      # kết nối SQLite dùng chung khi triển khai; hiện còn khung
  assets/auth/    # ảnh, logo, animation, giấy phép; require đường dẫn tĩnh
  modules/        # chỉ local Expo native module Kotlin cho OCR/lịch
```

FE modules/ là vị trí autolinking local native của Expo, không phải code React trùng với src/. src/shared/native chứa interface/adapter gọi native khi triển khai; logic/UI vẫn trong src/features. Hiện modules chỉ .gitkeep, chưa implementation Kotlin. BE features vẫn dùng Nest @Module, không đổi sang microservice. AuthPersistenceModule chia sẻ model cho Auth/Users; SecurityModule chia sẻ SessionService; không copy schema giữa feature. apps/backend là tên thư mục/package mới, vai trò API backend không thay đổi. Các feature FE khác giữ cùng quy ước screens/components/api/services/storage/types/tests; schemas chỉ dành cho kiểm dữ liệu runtime khi cần, không phải schema MongoDB trên FE. Không bắt buộc tạo mọi folder cho feature đơn giản.

Luồng FE: App → AppProviders → màn hình → service/SessionManager → API theo feature → shared/api/http-client → HTTPS backend. Adapter SecureStore chỉ thuộc Auth; shared không import ngược feature. Component trình bày không tự giữ token hoặc gọi fetch. HTTP client không tự refresh/retry; SessionManager giữ single-flight refresh và retry có giới hạn như trước. Chỉ đưa code sang shared khi nhiều tính năng thật sự dùng; không import implementation riêng của feature khác.

Responsive đã có source: `shared/layout/responsive.ts` + hook đọc kích thước cửa sổ/font scale khi resize. Auth giữ banner lớn như mẫu tham chiếu (ảnh `cover`, cao khoảng 30% cửa sổ, giới hạn 155–280dp), thu gọn khoảng cách trên máy nhỏ; banner và form cùng cuộn, không tắt font scaling. Profile/Edit giới hạn chiều rộng 600dp. BottomTabs phủ full ngang, chiếm vùng riêng sát đáy và tô nền theme qua safe area; 5 vùng chạm đều nhau, dấu cộng ngang icon và không nhãn, tab chọn chỉ đổi màu (không chấm/nâng). Các tab luôn giữ nhãn dưới icon, chữ lớn được wrap và bar tăng theo nội dung. Dialog nội dung cuộn, actions tách khỏi vùng cuộn và xếp dọc khi hẹp. Màn quá thấp/bàn phím mở/font lớn không bắt buộc mọi nội dung vừa một viewport; mọi thao tác phải tiếp cận được bằng cuộn. Test policy/source không thay kiểm bàn phím/TalkBack/thiết bị thật.

Tab surface dùng SVG có sẵn, path lõm quanh Create và phủ cả bottom inset (trắng ấm Light, dark surface Dark); background không nhận touch/accessibility. Padding top 22dp đặt icon bên trong surface bắt đầu ở 14dp; icon/nhãn cách 2dp, target ≥48dp. Profile/Edit compact dùng avatar 56dp/gap 10dp, input dense/button ≥48dp; camera không đè lên avatar. Hàng settings đặt nhãn trái, toggle phải; Light/Dark là mặt trời/mây–mặt trăng/sao dựng lại từ tham chiếu [Figma toggle](https://www.figma.com/design/0QZ0zq6eO7NfgAGJ8VDmzL/TOGGLE-BUTTON--LIGHT-AND-DARK-MODE---Community-?node-id=0-1), EN/VN dùng cờ SVG. Chỉ tham khảo canvas nhìn được, không tuyên bố export đầy đủ component/variable Figma. Không đổi API/persistence hay thêm dependency.

Kiểm từ root repo: npm install → npm run verify. Backend test Jest ESM/ts-jest và MongoMemoryReplSet (binary 7.0.24 tải lần đầu), HTTP thật qua Supertest; Google/SMTP boundary được mock. Mobile test SessionManager với storage/transport adapter giả. Test không emit dist-test; build mới sinh dist. Node VM modules warning của Jest không phải test failure.

Runtime: cấp env theo apps/backend/.env.example, MongoDB replica set/mongos; không tự đọc .env. npm run api:build → npm run api:start. Startup kiểm config, replica set và createIndexes, không drop index/data; duplicate index phải xử lý có kiểm soát. Readiness kiểm MongoDB/ping, scope auth-api; không chứng minh SMTP/Google/admin/worker/store ready. Backend vẫn loopback, deployment cần HTTPS reverse proxy. Mobile API URL là origin (không thêm /v1), HTTP chỉ cho development; production bắt buộc HTTPS.

Giới hạn: SMTP đồng bộ, accepted không đảm bảo delivered; người dùng resend, chưa mail queue bền vững. Limiter local cần shared/per-account và proxy trust theo topology trước production. UI/native Google/link/Google-only password đã có code nhưng chưa native build/Google-SMTP thật; admin MFA chưa làm. Custom scheme cần đánh giá verified links trước production. SecureStore không bảo vệ tuyệt đối trên máy root/jailbreak. Không requireAuthentication cho silent refresh; biometric là tính năng riêng.

Tâm sở hữu Auth/Profile, lịch native và cloud job/worker runtime. Thanh sở hữu chat, tài liệu local/OCR/PDF, DeviceInfo/DevicePolicy và ingestion/UI nguồn RAG. Phát sở hữu AI adapter, embedding/retrieval RAG, báo cáo nội dung, admin/flags và toàn bộ push FCM; ưu tiên CI/CD/deploy, không triển khai rollback trong admin. Handler RAG export từ package riêng để Tâm đăng ký, không có worker thứ hai. Admin dùng danh tính Auth exported, không có hệ password thứ hai. Root tích hợp chỉ Tâm sửa, feature chỉ chủ feature sửa; giao tiếp qua contract/mock theo [kế hoạch triển khai](implementation-plan.md). Vai trò user/viewer/operator/owner không tự cấp từ request body.

## RAG tài liệu được chọn — thiết kế đề xuất, chưa triển khai

```mermaid
flowchart LR
  D["Mobile: chọn tài liệu, OCR/chia đoạn"] -->|"HTTPS + consent"| A["API: owner/version/quota"]
  A --> O["MongoDB: job/outbox"]
  O --> Q["Redis/BullMQ"]
  Q --> W["Worker duy nhất · tổng concurrency 5"]
  W --> I["Handler index RAG"]
  I --> E["Embedding provider"]
  I --> M["MongoDB: chunk/vector tạm"]
  C["Mobile: câu hỏi"] --> H["API chat"]
  H --> R["Retriever: owner/version/TTL · top-k ≤5"]
  M --> R
  R --> H
  H --> L["AI provider"]
  L --> H
  H -->|"Stream + nguồn hợp lệ"| U["Mobile: trả lời/mở trang hoặc đoạn"]
```

MVP một tài liệu text ≤50.000 ký tự/≤100 đoạn; không kho dài hạn/vector DB riêng. Adapter đối sánh có giới hạn trên tập vector nhỏ trong MongoDB hiện có; không giả định VPS hỗ trợ Atlas Vector Search. POC phải đo latency/RAM/budget. API chat điều phối truy xuất rồi gọi AI, kiểm citation theo tập nguồn; truy xuất thất bại/không đủ nguồn báo rõ, không tự đổi chế độ. Không raw PDF upload ngầm hoặc URL fetch tùy ý.

Index dài chạy trong singleton hiện có cùng job tài liệu; handler và runtime tách code nhưng không thêm consumer. Owner/consent/version/generation/TTL được kiểm trước index, truy xuất và phát kết quả. Chunk/embedding/cache là dữ liệu dẫn xuất riêng tư, áp dụng hạn input ≤24 giờ, chặn đọc ngay khi xóa/hết hạn và cleanup có biên nhận. Khi index hết hạn, user cần consent mới để tạo lại; lịch sử local không làm sống lại chỉ mục server. Đây là mục tiêu cần xây/test, không mô tả source RAG đã có.

## Design pattern — trạng thái source

### Runtime development Docker Compose và DB

`compose.yaml` có backend NestJS → MongoDB replica set `rs0` và Redis riêng. Android trên máy ảo gọi host qua `adb reverse` cổng 3000. Backend bind `0.0.0.0` bên trong container; Docker chỉ publish `127.0.0.1:3000`. MongoDB/Redis không publish port; mạng private nội bộ, backend có mạng outbound cho Google/SMTP/FCM. Mongo init idempotent, backend chờ primary/Redis healthy. Đây là development stack chưa có DB credentials/TLS/backup, không dùng nguyên trạng trên VPS.

MongoDB/Redis dùng named volume, Redis AOF + `noeviction` để không tự đẩy job ra khi thiếu RAM. Redis đã có hạ tầng, nhưng API chưa dùng queue/cache/rate limiter Redis; worker vẫn Scaffolded, không bật consumer giả. Dataset demo opt-in qua `stack:seed`, chỉ thêm 2 Users tổng hợp bằng `$setOnInsert`, không tạo collection mới, admin hay Google identity giả.

DB đã áp dụng: pool tối đa 20/API, maxConnecting 2, timeout đợi pool 5 giây, bỏ buffer command khi mất kết nối; truy vấn kiểm phiên chỉ lấy `_id/roles/authVersion` và dùng `exists` cho session, tránh kéo avatar/PII vào mọi request. Index unique identity/email và TTL giữ nguyên; thêm index `userId` phục vụ reset/verification/OAuth cleanup khi xóa account. Index được tạo bằng `createIndexes`, không drop/rebuild mù hoặc `syncIndexes` trên dữ liệu thật.

Quy tắc phát triển: collection theo nghiệp vụ, không theo user/job/ngày; không gộp token vào Users chỉ để giảm số collection vì vòng đời/TTL khác nhau. Profile nhỏ và ≤5 push devices embedded trong Users; hội thoại vẫn local theo spec. Với list API tương lai: owner filter + projection + cursor pagination ≤100, compound index theo truy vấn đã đo bằng `explain`; tránh skip lớn, regex tìm kiếm không giới hạn và N+1. Không thêm index mọi field; index tăng chi phí ghi/disk. Kiểm expiry trong request vì TTL không xóa tức thời. Không cache auth/owner để né DB rồi làm chậm revoke; cache nội dung không nhạy cảm chỉ khi có đo tải và invalidation/TTL.

Khi tải tăng: đo p95/p99, scanned/returned, pool wait và CPU/RAM; kiểm quota/rate limit trước tăng pool/replicas. Rate limit hiện tại trong memory chỉ phù hợp một API instance; cần shared limiter Redis trước scale nhiều API. Không dùng Redis queue chung làm cache eviction, không tuyên bố cấu hình dev hiện chịu được số user chưa đo. Xem [MongoDB TTL](https://www.mongodb.com/docs/manual/core/index-ttl/), [Compose readiness](https://docs.docker.com/compose/how-tos/startup-order/) và [Redis eviction](https://redis.io/docs/latest/develop/reference/eviction/).

Xóa account: email dùng current password; Google-only dùng Google native `reauth` lấy proof 120 giây, owner/identity/authVersion và single-use được BE kiểm. UI chỉ logout sau DELETE thành công, hủy picker/lỗi giữ session. Auth/Profile/avatar/push binding và OAuth/session/token hiện có được xóa trong transaction; không xóa lịch hệ điều hành. Jobs/RAG chưa runtime; phải bổ sung cleanup hooks trước khi các feature đó có dữ liệu. Web deletion và nghiệm thu Google trên thiết bị vẫn là release gate riêng.

Implemented = có implementation và caller thật trong source, không đồng nghĩa đã nghiệm thu provider thật. Scaffolded = module/thư mục khung, chưa có nghiệp vụ. Planned = thiết kế cần triển khai sau, không được tính là pattern đã dùng.

| Pattern / thành phần | Trạng thái | Quyết định và bằng chứng |
| --- | --- | --- |
| Adapter Google identity | Implemented, giữ nguyên | Mobile `features/auth/services/google-sign-in.ts` chuẩn hóa SDK/native errors; BE `features/oauth/services/google-oauth.service.ts` bao SDK/token verification. Không đổi sign-in, nonce hoặc API. |
| Adapter SMTP | Implemented, refactor | `features/mail/adapters/mail-delivery.ts` khai báo interface/token; `SmtpMailAdapter` dùng Nodemailer; MailModule bind qua NestJS DI. MailService giữ eligibility config, người nhận, link fragment/template và lỗi chung. Không queue/retry SMTP mới. |
| Adapter FCM | Implemented, refactor | `features/notifications/adapters/push-delivery.ts` + `FcmPushAdapter`, bind trong NotificationsModule. Service giữ owner/opt-in/session/version/device freshness và cleanup token; adapter chuẩn hóa payload/provider errors. Không endpoint gửi public hoặc retry tự động. |
| Observer SessionManager | Implemented, giữ nguyên | `apps/mobile/src/features/auth/services/session-manager.ts`: `subscribe` đăng ký Set listener/trả hàm unsubscribe; `update` đổi snapshot rồi báo listeners; AuthProvider dùng external-store subscription cập nhật UI. Đây là observer trong một process, không bus sự kiện worker/server. |
| AI/document-jobs module, worker/packages | Scaffolded | Các module rỗng/thư mục khung không chứng minh có Gemini Adapter, processor hoặc queue consumer runtime. |
| Adapter Gemini/OCR, Strategy document processing | Planned | Khi có các thuật toán trích nội dung thật, dùng interface và registry provider qua DI; không subclass factory chỉ để chọn MIME. |
| State machine job lifecycle | Planned | Bảng transition đơn giản trước State classes; MongoDB conditional update phải kiểm state/owner/lease/generation. State trong memory không thay outbox/idempotency/fencing. |
| Observer sự kiện job liên process | Planned | Chỉ publish sau commit qua outbox/queue bền vững; EventEmitter trong memory không vượt process hoặc đảm bảo delivery. |
| Factory Method / Command | Chưa áp dụng | Chưa có nhu cầu; không thêm lớp tạo processor hoặc command object vào skeleton. BullMQ tự nó không chứng minh GoF Command. |

Luồng hiện có sau refactor: caller Auth → MailService → MAIL_DELIVERY → SMTP; caller nội bộ → NotificationsService (quyền/phiên) → PUSH_DELIVERY → FCM. Interface không export SDK types hoặc giữ token trong storage mới. DI token chỉ cho test/configuration thay implementation, không cho client chọn provider. Không thay UI, API contract, DB schema hoặc thêm dependency.

Tests: `apps/backend/test/mail-adapter.spec.ts` kiểm TLS/timeouts, recipient/link/error và DI override; `notifications.spec.ts` kiểm payload/lỗi adapter; `push-policy.spec.ts` kiểm wiring và owner/session/device gates; suite Auth tiếp tục kiểm API/reset. External SMTP/FCM/Google mocked trong suites, chưa là chứng cứ delivery thật. SessionManager đã có suite refresh/stale-session; lượt refactor không đổi mobile source.

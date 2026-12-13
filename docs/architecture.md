# Kiến trúc kỹ thuật — Githot Lens

### Mở rộng form lịch 17/10/2026

Dropdown dùng structured recurrence bổ sung `monthDay` (-1 hoặc1–31) hoặc cặp `ordinal` (-1,1–5)/`weekday` (ISO1–7), chỉ cho monthly và phải khớp DTSTART. Mobile/backend/native cùng allowlist và roundtrip BYMONTHDAY/numeric BYDAY. Không nhận RRULE tùy ý. Weekly weekday/weekend vẫn kiểm ngày bắt đầu. Giao diện chỉ đề nghị đổi ngày phù hợp và chờ xác nhận, không tự ghi nguồn. Quy tắc ngoài tập hỗ trợ giữ read-only. Hash/worker canonical matching giữ nguyên toàn bộ trường recurrence, không thêm job cho từng lần lặp.

`CalendarScreen → CalendarDraft/RepeatRule → useCalendar hoặc useDeviceCalendar → Google outbox/worker hoặc DeviceEventOptions`. Một nguồn ghi duy nhất. Review contract v1 giữ nguyên và v2 nhận allDay/endDate/recurrence/colorKey, chỉ mở bước xác nhận. Ngày kết thúc all-day loại trừ ở nguồn, UI hiển thị ngày cuối được bao gồm. Timed có ngày kết thúc riêng.

Google dùng colors.get qua GET /v1/calendar/colors có xác thực và cache bảng màu không chứa PII. Kiểm tra generation/calendarId khi trả kết quả; colorKey phải thuộc bảng hỗ trợ. GET /v1/calendar/events/:id đọc lại master đúng nguồn trước thao tác cả chuỗi. Worker gửi RRULE một lần, không tạo nhiều job tương lai; metadata `_lens` chỉ dùng nội bộ để kiểm scope/anchor, không gửi Google. Projection giữ colorId/eventLabelId; không xóa nhãn hiện có hoặc sửa calendar metadata. Unknown-result đối chiếu ngày/lặp/màu và ID cũ trước retry. Sau ghi chuỗi, tải lại view có giới hạn, không trộn master thành occurrence.

Native DeviceEventOptions đọc Instances trong khoảng và palette Colors đúng account/type; ghi bằng EVENT_COLOR_KEY, không ghi EVENT_COLOR hoặc giả sync adapter. Sự kiện cả ngày là UTC midnight, chuỗi dùng DURATION+RRULE. Sửa/xóa thường dùng conditional collection predicate; exception dùng assert-query và insert trong applyBatch. Nhật ký chỉ giữ hash/receipt, không lưu bản sao nội dung mới. Quy tắc phức tạp không roundtrip được giữ chỉ xem. Native/provider E2E phần mở rộng cần bằng chứng riêng, compile/source guard không thay kiểm thử thực trên nguồn.

## Kiến trúc tổng quan

![Kiến trúc tổng quan Githot Lens: ứng dụng, API và worker chung, dữ liệu và dịch vụ bên ngoài](images/kien-truc-job-cloud.png)

Sơ đồ mô tả thiết kế tổng thể, không phải bằng chứng mọi module đã chạy; giới hạn runtime nằm ở phần chi tiết.

API và worker là hai process, không tách microservice theo tính năng. Calendar OAuth riêng với Google sign-in; Google Calendar dùng API/webhook, lịch thiết bị dùng native observer. Chi tiết contract và luồng ở các phần bên dưới.

## Cách tổ chức kỹ thuật

**Quyết định MVP chốt 12/10/2026:** Google Calendar là nguồn chuẩn cho lịch Google kết nối trực tiếp; Calendar Provider là nguồn chuẩn cho lịch thiết bị. Calendar authorization riêng với identity; BE tạo sự kiện Google sau xác nhận, worker chung sync/gia hạn/đối soát. Không sao chép hai chiều Google ↔ native, không ghi Google qua cả hai đường. OCR/PDF, chat, Auth và document jobs giữ ranh giới hiện có.

| Thành phần | Nội dung | Giao tiếp |
| --- | --- | --- |
| Giao diện | Màn hình chat, tài liệu, bản nháp, cài đặt; component và hook | Lệnh/sự kiện typed qua dịch vụ ứng dụng |
| Dịch vụ mobile | Chat, tài liệu, lịch; consent, generation, hàng đợi và storage service | API client, SQLite/tệp và native adapter |
| Mã nền tảng | Kotlin cho OCR/PDF, lịch, quyền và integrity | API hệ điều hành; xác nhận trước ghi |
| Backend | Controller/service theo tính năng, guard, schema, AiProvider (GeminiAdapter local, CodexAdapter demo) | HTTPS v1; không truy cập lịch/SQLite trên thiết bị |
| Worker chung | Dispatcher outbox, document/RAG/Calendar handlers và maintenance | BullMQ/Redis, MongoDB, provider adapters; chỉ Calendar handler được lấy token giải mã qua dịch vụ có quyền, không token trong queue hoặc API public |
| Hạ tầng | VPS/HTTPS, MongoDB/Redis/volume tệp riêng và giám sát | Chat thường không lưu server; job lưu tạm sau consent |

## Lựa chọn kiến trúc: monorepo và backend chia module

**Đề xuất cho 8 tuần: một repo, một app mobile, một admin web nội bộ, một API NestJS chia module và một ứng dụng worker chạy riêng.** Chat, Documents, DocumentJobs, Calendar, Tools, Reports, Auth, Quota và AI facade là module trong API, không phải microservice riêng. Processor chỉ đăng ký trong worker root, không được import vào API root.

NestJS tổ chức controller/provider theo `@Module`, khai báo `imports/controllers/providers/exports`; các module dùng provider được export qua dependency injection. Đó là cơ sở để tách trách nhiệm mà vẫn deploy một backend. [Tài liệu Modules](https://docs.nestjs.com/modules).

Không dựng thêm platform service registry, service discovery, manifest/instance hoặc HMAC nội bộ. Platform admin là giao diện quản trị. Redis/BullMQ giữ job tài liệu và tham chiếu Calendar sync, không thay dữ liệu chuẩn Google hay là lý do chia feature thành microservice. [Tài liệu Microservices](https://docs.nestjs.com/microservices/basics).

Đây là **lựa chọn thiết kế của đề tài**, không phải yêu cầu bắt buộc của NestJS. Lý do: 3 người làm fullstack, phần lớn dữ liệu nằm trên điện thoại, giới hạn 8 tuần và còn kiểm thử/phát hành. Tách microservice lúc này làm tăng vận hành, xác thực liên dịch vụ, retry phân tán và kiểm thử mà chưa giải quyết nhu cầu cụ thể.

Giữ AI adapter trong package dùng chung cho API và worker, mỗi process khởi tạo client/giới hạn riêng qua interface. Không gọi lại route public của backend từ worker. Việc tách worker là tách runtime vì job dài; không cần thêm dịch vụ AI riêng. Nest hỗ trợ producer/consumer trên các process khác nhau qua Redis/BullMQ. [Queues](https://docs.nestjs.com/techniques/queues).

## Cấu trúc project dự kiến

### Ranh giới tích hợp đang export

Contract tuần 1 nằm trong feature sở hữu, không thêm package build chung hoặc dịch vụ mới. Các đường dẫn import và ví dụ chạy fixture nằm ở [kế hoạch bàn giao](implementation-plan.md#bàn-giao-contract-tuần-1-cho-thanh-và-phát).

Mobile `features/calendar/index.ts` export `CalendarDraft`, `CalendarDraftRequest` và `CalendarAction` v1. `createCalendarAction({ currentSession, openReview })` nhận callback từ host đã xác thực. `openDraft` kiểm version/UUID/ngày/giờ/tiêu đề, tạo bản sao bất biến có `requiresConfirmation: true`, gọi callback xem lại và kiểm session còn khớp khi trả về. Nó không gọi Google/native và không coi mở màn hình là đã lưu. Callback tích hợp navigation do consumer cung cấp, chưa nối sẵn từ màn Chat. Host phải bỏ bản nháp cũ khi session đổi; callback chỉ mở UI, không tự ghi provider. Chưa có callback thật thì dùng `unavailableCalendarAction` để trả lỗi rõ ràng.

Mobile `features/document-jobs/index.ts` export cổng client `CloudJobAction` v1: create/uploadInput/submit/lookup/status/result/cancel/remove. Manifest chỉ nhận danh sách field cho phép, cần consent version, confirmed intent, reference time UTC hợp lệ, timezone và ID/hash khai báo. Tối đa 3 tệp, 25.000.000 bytes/tệp, PDF tối đa 50 trang; URI local chỉ được dùng ở uploader mobile, không trở thành đường dẫn hoặc URL tải tùy ý ở backend. Server thật vẫn phải tự xác thực owner và kiểm bytes/hash khi stream. `unavailableCloudJobAction` không gửi mạng và không nhận job giả. Result hiện có envelope văn bản trích xuất; schema cho output Calendar/RAG phải bổ sung theo handler thực, không gán nhầm mọi output thành văn bản.

Backend `features/document-jobs/index.ts` export `DocumentJobHandler` v1 với parse/run/parseResult/cleanup và registry chỉ nhận `document.process`/`rag.index`. Không có handler production đăng ký mặc định. Worker tương lai cấp `JobExecutionContext` từ dữ liệu server với owner/job/generation/lease/deadline/fingerprint/abort cùng `assertCurrent` và checkpoint bền vững. Registry kiểm context trước/sau xử lý và checkpoint, nhưng không thay thế transaction/lease trong DB. Giá trị trả về từ `execute` chưa có nghĩa job đã commit thành công. Cleanup có context lease/ownership riêng để vẫn dọn được sau khi hủy hoặc quá deadline.

`jobCompletedFromReceipt` chỉ chiếu biên nhận commit do server tin cậy thành `{ ownerId, jobId, resultVersion }`; không nhận `committed=true` từ client để cấp quyền. `JobCompletedPort.enqueueAfterCommit` cần implementation outbox bền vững và dedupe theo owner/job/resultVersion khi ghép sau này, không dùng EventEmitter trong API để giả gửi liên process. Registry hiện không tự persist kết quả, publish sự kiện hay gọi FCM. Mọi factory trong thư mục `fixtures/` chỉ được import rõ ràng ở test/demo, không export qua barrel production và không bind vào app/worker root.

Ví dụ ghép một handler do Phát cung cấp, các import tính từ `apps/backend/src`. Đây là hàm composition, chưa tự khởi động consumer hay đăng ký handler production:

```ts
import { DocumentJobHandlerRegistry, type DocumentJobHandler,
  type JobExecutionContext } from './features/document-jobs/index.js';

export function attachRagHandler<Input, Result>(registry: DocumentJobHandlerRegistry,
  handler: DocumentJobHandler<Input, Result>) {
  if (handler.kind !== 'rag.index') throw new Error('Expected rag.index handler');
  registry.register(handler); // trùng kind hoặc sai version bị từ chối
  return (input: Input, context: JobExecutionContext) =>
    registry.execute('rag.index', input, context);
}
```

Phát triển độc lập có thể thay `handler` bằng factory trong `fixtures/` ở test. Context phải do worker cấp từ lease/owner thực khi tích hợp, không lấy từ JSON phía mobile. Callback checkpoint cần lưu DB và kiểm lại lease, không chỉ cập nhật biến RAM. Khi đăng ký handler thật, Tâm ghép tại composition root của worker hiện có và bổ sung test outbox/lease thực, không mở thêm consumer.

### Blueprint các thư mục

**Cây dưới đây là blueprint đầy đủ, không phải mọi file đã tồn tại.** Auth/Profile và Calendar đã có nghiệp vụ, các contract bàn giao được mô tả phía trên; Chat/OCR/RAG và xử lý tài liệu vẫn còn phần chưa triển khai. Cấu trúc source hiện có được tách riêng ở phần Auth runtime cuối tài liệu. Native/production compatibility vẫn cần kiểm thử riêng.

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
          calendar/        # UI connect/select/drafts, api, services, storage, types/tests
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
        calendar/          # chỉ Calendar Provider/observer/quyền/nhắc thiết bị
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
          calendar/        # CalendarModule/controller/service, không đổi Auth OAuth
            adapters/google-calendar.adapter.ts
            services/calendar-connection.service.ts
            services/calendar-sync.service.ts
            services/calendar-write.service.ts
            dto/           # chọn lịch, sync request, confirmed draft
            schemas/       # connection, sync-state, event-cache; không chia collection/user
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
          calendar-scheduler.ts   # due metadata, không consumer mới
        handlers/
          calendar-sync.handler.ts # job sync/renew/reconcile trong dispatcher chung
      test/
        integration/       # DB/outbox/Redis/storage/lease và restart
        contracts/         # payload tham chiếu và resultVersion
        e2e/               # job được giao lại, hủy/xóa/TTL; provider giả
  packages/
    job-runtime/           # hợp đồng/trạng thái, storage service MongoDB/Mongoose, queue producer,
                           # FileJobStore interface, quota lease, fencing + Calendar job refs; chủ: Tâm
    ai-provider/           # AiModule, interface, GeminiAdapter (local), CodexAdapter (demo giảng viên), test; chủ: Phát
  deploy/                  # API/worker/Redis/MongoDB/storage/TLS, không chứa khóa thật
  docs/
```

Tên thư mục là blueprint, không phải file đã tạo. Calendar mobile/native/worker hiện là vị trí khung; backend CalendarModule chưa có source. Không tạo thêm package Calendar/microservice/consumer hoặc file rỗng chỉ để đủ cây; chỉ tạo khi implement caller/test thật. JobMetadata/Outbox/lease/tombstone/Calendar cache vẫn chưa runtime. Auth đã kết nối MongoDB; chat thường vẫn không lưu nội dung server.

## NestJS: trách nhiệm của từng lớp

| Phần | Trách nhiệm | Không làm |
| --- | --- | --- |
| `*.module.ts` | Ghép imports, controller, provider và public exports | Không xử lý request hoặc chứa nghiệp vụ |
| `*.controller.ts` | Route HTTP, nhận DTO đã kiểm, gọi service, trả response/stream | Không trực tiếp gọi SDK/endpoint AI provider hoặc query DB |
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
| Backend HTTP e2e | `backend/test/e2e/` | Route + guard + pipe + service; proof sai, 429, reports; fake AI provider |
| Worker integration/e2e | `worker/test/` và `job-runtime` tests | Hai process, MongoDB/outbox/Redis/storage/lease, publish crash/stalled/retry/cancel/delete/TTL; fake AI provider |
| Mobile unit/UI | Feature tests | Render/trạng thái, gọi service, cancel/revoke/generation, bản nháp revision |
| Mobile integration | `mobile/test/integration/` | SQLite migration/claim queue, FileStore cleanup và native adapter |
| Mobile đầu-cuối | `mobile/test/e2e/` | Máy thật: ảnh → chữ → chat → bản nháp → xác nhận → mở lịch; offline/thiếu quyền/unknown |

Backend dự kiến Jest và `@nestjs/testing`; HTTP e2e dùng Supertest. Đây là hướng kiểm thử được tài liệu Nest hỗ trợ, chưa phải bộ test đã cài hoặc đã chạy. [Testing](https://docs.nestjs.com/fundamentals/testing).

Không coi test mock native hoặc HTTP e2e là bằng chứng ghi lịch thật. Kiểm provider thật dùng dữ liệu tổng hợp, có giới hạn chi phí và sự cho phép; tách khỏi test mặc định. Mỗi feature phải có UI/mobile/backend tests trước ghép, không chỉ có controller spec.

Chỉ khai báo script/package/CI thực tế khi scaffold tồn tại. Kiểm job cần MongoDB/Redis/storage test riêng và hai process API/worker; mock unit không chứng minh tiếp tục sau khi app đóng. Không chạy test phá hạ tầng production.

### Ranh giới tác vụ và worker

Yêu cầu cập nhật 16/10/2026: một instance consumer duy nhất, tách khỏi API, BullMQ `concurrency: 3` (tối đa 3 job đồng thời, không giới hạn tổng số job trong hàng đợi). Queue dư giữ waiting; không bulk dequeue rồi `Promise.all`. Maintenance giới hạn cùng process, không mở worker thứ hai. Replicas=1 và lease/fencing độc quyền chặn instance trùng; worker candidate chưa claim trước khi worker cũ drain/stop. Global queue cap 3 là phòng vệ bổ sung, không bảo đảm singleton. Chi tiết và fault tests ở [spec](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules).

| Thành phần dự kiến | Nơi chạy | Trách nhiệm / giới hạn |
| --- | --- | --- |
| `OfflineQueueRunner` | Trong app mobile, kích hoạt khi foreground + online | Claim SQLite, gửi AI chưa gửi, kiểm consent/expiry/generation và backoff; không chạy CPU nặng, không đồng bộ Google |
| `CalendarRefreshCoordinator` | Feature lịch trên mobile | Google qua Calendar API client tới BE; thiết bị qua native. Đọc cache đúng owner, freshness và đối chiếu journal; không giữ Google refresh token |
| Bộ thực thi native OCR/PDF | Kotlin, ngoài luồng giao diện | Xử lý trang tuần tự, hủy, checkpoint, giới hạn bộ nhớ; Promise/async ở JS không tự chuyển CPU sang luồng khác |
| Bộ đồng bộ tài khoản | Hệ thống/tài khoản đã cấu hình trên điện thoại | Trao đổi Google ↔ lịch OS, có lịch chạy/độ trễ riêng; không phải worker Lens sở hữu |
| Worker chung | Process/container riêng trên server | Document/RAG và Calendar sync/renew/reconcile, tổng ≤3 active. Không ghi lịch điện thoại, không tự tạo sự kiện từ AI/draft |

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

UI không gọi HTTP, SQLite hoặc native trực tiếp. Core phát sự kiện qua `subscribe()`; UI hook chuyển thành trạng thái hiển thị. Xác nhận kiểm revision/nguồn đích rồi đi đúng provider: Google BE/API hoặc native, không ghi cả hai.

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

Khóa Gemini và credential Codex chỉ ở backend. Mọi API nội dung đều qua kiểm cấu trúc, xác thực và hạn mức. Luồng chat dùng envelope có mã yêu cầu/lượt, loại sự kiện và kết thúc rõ; framing, credential và mã lỗi cụ thể phải được chốt trong schema v1, không suy từ hình.

## Luồng 1 — Chat và API streaming

![Sequence kỹ thuật UI đến core, backend, AI provider (Gemini/Codex) và chiều phản hồi](images/luong-api-tro-chuyen.png)

`UI → MobileFacade → RequestCoordinator → ChatApi/HttpClient → Guard → Controller → ChatService → AiProvider (GeminiAdapter local; CodexAdapter khi demo)`.

Hình ghi "Gemini / Codex": cùng luồng, provider chọn bằng `AI_PROVIDER` theo mục AI provider theo môi trường bên dưới.

Core kiểm consent/generation và lưu trạng thái. Backend chuẩn hóa đầu ra provider; parser core phát ChatEvent. Chỉ tool-call hoàn chỉnh, hợp schema mới được dispatch. Hủy/xóa/thu hồi đồng ý: abort và vô hiệu generation; phần trả lời gián đoạn không tự gửi lại.

## Luồng 2 — Tool-call và ghi lịch

`complete tool_call → ToolDispatcher → DraftService → UI → confirm(revision, target) → CalendarService → operation journal → provider đã chọn`.

- Google: Calendar API client → BE owner/connection/consent/revision → operation + outbox bền vững → GoogleCalendarAdapter tạo event → xác minh kết quả → cache/UI. Yêu cầu live có thể thực thi ngay qua cùng write service; outbox chỉ phục hồi thao tác đã xác nhận, không tự gửi draft offline.
- Thiết bị: NativeCalendarAdapter → Calendar Provider. Không có lịch ghi được thì giữ draft/hướng dẫn, không tự chọn Google.
- clientRequestId unique/owner và Google event ID ổn định đúng định dạng provider phục vụ lookup sau timeout. Request retry tra operation cũ, unknown đối chiếu trước tạo; generation/revocation chặn thao tác chờ. Provider side-effect có thể đã xảy ra trước disconnect, không hứa transaction xuyên Google/DB hoặc hoàn tác tự động.
- Công cụ đọc lịch chỉ xuất dữ liệu đã consent tối thiểu (mặc định busy/free). AI không có route/tool ghi trực tiếp; Calendar write chỉ qua thao tác user-confirmed. Native Google sync vẫn do OS, không phải Lens.

## Luồng 3 — Ảnh/PDF trên máy

![Sequence DocumentService, native OCR/PDF và storage service](images/luong-du-lieu-tren-may.png)

`UI → MobileFacade → DocumentService → DevicePolicy → Native OCR/PDF → LocalStorage → DocumentEvent`.

Kiểm loại/kích thước trước đọc; PDF theo trang, checkpoint và giải phóng tài nguyên. Máy yếu giảm kích thước/lượt trang, nóng thì tạm dừng. UI cho sửa và chọn chữ; gửi AI là lệnh riêng có consent, không mặc định upload tệp gốc.

## Luồng 4 — Hàng đợi AI trên máy và phục hồi

### DevicePolicy và attachment admission

Giới hạn chung FE/BE: 3 tệp/tin nhắn, ≤25.000.000 bytes/tệp, tổng ≤75.000.000 bytes; PDF ≤50 trang. UI hiện giới hạn, slot còn lại, bytes/lỗi từng attachment; đủ3 khóa thêm nhưng cho bỏ/thay. Cloud quota cạn khóa upload + lý do/retryAt, không khóa local. Server preflight/reservation theo user dùng chung thiết bị trước body, kiểm streamed bytes/MIME/signature; reject413/422/429 rõ, abort/dọn temp. Không tin filename/Content-Length; giới hạn decoded pixels/time/disk, không giữ cả3 tệp trong RAM. Batch manifest tối đa3 refs immutable, file-jobs tuần tự và atomic reserve đủ quota; trạng thái từng file/partial rõ, không batch silently split hoặc thêm consumer. 5 file-jobs/ngày và 1 batch pending/user theo spec, không 5 tin nhắn x3 tự tăng quota.

DevicePolicy dùng capability/API version, total/available RAM/lowMemory, pin/sạc/saver, thermal, disk/network và lifecycle; không thu model máy/identifier để profiling hoặc gửi AI. Tier khởi điểm yếu ≤4GB, trung >4–8GB, mạnh >8GB; guard lowMemory/pin<20%/saver/nóng luôn thắng tier. OCR yếu downsample, PDF từng trang/checkpoint; trung tuần tự; mạnh tối đa2 page tasks chỉ sau POC. Severe/critical thermal pause/giải phóng, sensor thiếu fallback tiết kiệm, charging không bỏ guard. Cloud chỉ đề nghị sau consent và eligibility; Gemini Free không phải fallback cho file cá nhân. Hysteresis/cooldown chuyển tier cần đo, không dao động tải liên tục.

Native metrics qua DeviceInfo/DevicePolicy adapter hiện có trong thiết kế, không package/service mới. [MemoryInfo](https://developer.android.com/reference/android/app/ActivityManager.MemoryInfo), [Thermal](https://developer.android.com/games/optimize/adpf/thermal). Đo time/page, peak RAM, pin lô, bytes local/text/raw, draft latency và baseline trên ≥1 máy/tier; ngưỡng là giả thuyết, không dựa total RAM để cam kết tốc độ.

![Sequence worker foreground, claim hàng đợi, kiểm hiệu lực và cập nhật kết quả](images/luong-hang-doi-phuc-hoi.png)

`foreground + online → OfflineQueueRunner → claim pending → consent/expiry/generation → RequestCoordinator/ChatApi → terminal/backoff/interrupted`.

Hình rút gọn RequestCoordinator trong cột ChatApi. Worker chỉ lấy yêu cầu chưa gửi; claim có giao dịch, tuần tự để tránh hai tác vụ lấy cùng yêu cầu. App bị đóng thì không cam kết tiếp tục chạy; khi mở lại, phục hồi trạng thái đang chạy về trạng thái cần kiểm, không suy đoán chưa gửi.

Lịch unknown dùng journal recovery riêng, không đưa vào queue AI hoặc tự ghi lại. Không có worker đồng bộ chat cloud.

## Luồng 5 — Calendar Google trực tiếp và lịch thiết bị

Source-blue creation uses `defaultSourceBlue` to choose an existing palette key, preferring #90CAF9 then supported blue; no invented provider RGB. Create palette snapshots are scoped to source/request/Google calendar-generation/device target identities; child-picker transitions do not cancel palette completion. User-selected colors, edited events and frozen batch requests are not defaulted again. `useCalendar.loadColors` returns only a validated current-source palette. Loading/error/no shared palette blocks new colored creation with guidance, while absent blue requires explicit supported color. `ColorPicker` removes default-reset action and uses measured-width/font-scale equal percentage cells with48dp controls. Main device label omits email, but management/event/target provenance remains. This supersedes prior unselected-affordance and source-default new-create behavior; synthetic checks do not establish provider or native-pixel acceptance.

Google → CalendarModule → worker → Lens có source trong `apps/backend/src/features/calendar`, consumer entry `apps/worker/src/main.mjs`, native grant trong `apps/mobile/modules/lens-calendar`. CalendarProvider/observer còn riêng chưa nối. Local dùng foreground/manual sync và đối soát, không đăng ký watch nếu chưa có HTTPS public.

```mermaid
sequenceDiagram
  participant G as Google Calendar
  participant B as NestJS CalendarModule
  participant D as MongoDB / Outbox
  participant W as Worker chung qua Redis
  participant U as Lens Calendar
  G->>B: POST webhook: channel/resource/token, không event body
  B->>D: Kiểm binding/generation, lưu syncRequested bền vững
  B-->>G: ACK nhanh sau commit
  D->>W: Dispatcher publish job tham chiếu idempotent
  W->>G: Lấy thay đổi bằng syncToken, đủ pagination
  W->>D: Commit cache rồi nextSyncToken / sync revision
  U->>B: Foreground / vào lịch / làm mới: yêu cầu sync và đọc cache
  B-->>U: Cache + revision + lastSuccessfulSync / pending / stale
```

### Kết nối và phạm vi OAuth

- Google sign-in hiện có giữ identity-only. Calendar authorization riêng cho mọi account Lens, Google email có thể khác email Lens; không auto-link identity, không biến email account thành Google-only.
- MVP một connection và một lịch sở hữu được chọn. Scope dự kiến `calendar.calendarlist.readonly` + `calendar.events.owned`; không xin full calendar/ACL/Gmail/Drive. OAuth scopes cho phép rộng hơn UI tạo event, disclosure phải mô tả quyền thực tế; shared calendar/multiple accounts để ngoài MVP. [Scopes](https://developers.google.com/workspace/calendar/api/auth).
- Android ưu tiên AuthorizationClient riêng: xin server auth code/offline access, gửi code qua HTTPS tới BE exchange; Credential Manager vẫn chỉ sign-in. BE tạo connection attempt single-use gắn session/owner/expiry/generation, không giả định SDK echo OAuth state. POC kiểm bridge Expo/native, Google account được chọn, granted scopes, server client ID và code replay. Browser flow chỉ là lựa chọn dự phòng cần POC riêng với state/redirect allowlist; không embedded WebView hoặc token URL. Grant/refresh mã hóa server, khóa ngoài DB/repo; response không có refresh token mới không được xóa token còn hợp lệ. Partial scope/revoke/invalid_grant → reconnect_required; local vẫn dùng được. [Android authorization](https://developer.android.com/identity/authorization), [offline access](https://developers.google.com/identity/protocols/oauth2/web-server#offline).
- Ngắt Calendar khóa generation và job trước cleanup: dừng watch, revoke/xóa token/cache, không xóa Google/OS events. Kiểm tác động revoke trên OAuth clients/grant của cùng project trước chốt topology; không hứa revoke Calendar không ảnh hưởng Google grant khác nếu chưa thử. Account deletion mở rộng hooks khi Calendar có runtime.

### API và đồng bộ Google

Routes: GET/DELETE `/v1/calendar/connections`, POST `/connections/start` và `/connections/exchange`, POST `/v1/calendar/calendars/list` (pageToken) và `/select`, GET/POST `/v1/calendar/events` (create/edit confirmed + clientRequestId), POST `/v1/calendar/sync`, GET `/v1/calendar/operations/:clientRequestId`. Exchange có attempt single-use gắn Lens session. Webhook `/v1/integrations/google-calendar/webhook` kiểm channel binding thay Bearer. Các route user dùng AccessTokenGuard và owner server-side. Mongo job là outbox, queue chỉ job ID. Consumer riêng và global concurrency 3 có Redis singleton lease; checkpoint Mongo và fencing generation chặn result cũ.

API Google chọn cho MVP (không tương đương route Lens):

| Google API v3 | Mục đích / giới hạn |
| --- | --- |
| `calendarList.list` / `calendarList.get` | Chọn và kiểm lại lịch owner, timezone/accessRole; list có pagination, `minAccessRole=owner` cho list chọn lịch, không dùng bộ lọc này với calendarList syncToken. |
| `events.list` / `events.get` | Sync hoặc đọc khoảng xem; lookup event ID khi create unknown. Hai loại list có query/cache khác nhau. |
| `events.insert` | Tạo event thường sau confirm, ID cố định đúng base32hex; operation journal vẫn cần, không hứa exactly-once. Không attendees/Meet/attachments trong MVP. |
| `events.patch` | GET kiểm loại/etag rồi PATCH If-Match chỉ title/start/end. Tính 3 quota units, không PUT thiếu field làm mất metadata. Conflict refetch/xác nhận lại; không sửa series/attendees. |
| `events.watch` / `channels.stop` | Watch một lịch đã chọn; dừng bằng channel ID + resourceId với đúng OAuth client/user đã tạo. |

[API reference](https://developers.google.com/workspace/calendar/api/v3/reference), [calendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list), [events.insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert), [channels.stop](https://developers.google.com/workspace/calendar/api/v3/reference/channels/stop).

Không gọi ACL, calendars insert/delete, events import/move/update/delete trong MVP. `calendars.get` cần scope khác nên dùng calendarList metadata; không tự xin thêm scope freebusy. Busy/free chỉ từ lịch đã chọn và cần freshness/recurrence, không coi là mọi lịch Google. [Calendars.get](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/get), [Freebusy.query](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query).

Runtime local: profile Compose `calendar` thêm một worker chung, không consumer trong API. Tick ~60s chỉ due/retry metadata; đối soát ~15 phút ±25% jitter cho connection được dùng trong 7 ngày gần đây. Mongo pageToken/checkpoint resume sau crash, nextSyncToken/revision chỉ commit sau đủ trang. Retry mỗi HTTP page tối đa 3 lần phục hồi, delay 60/120/240s cộng jitter dương và không dưới Retry-After; BullMQ attempts=1 tránh nhân retries. Redis admission atomic project + hash Google account, PATCH cost 3. Daily quota mở breaker không tự reset theo 60s. Cache giới hạn 5.000 event/snapshot, chỉ giữ revision mới + staging cần phục hồi, TTL 7 ngày và cleanup connection sau 90 ngày không dùng. Khi token/cache quá cũ, rebuild full thay delta thiếu metadata. Unknown write lookup stable ID/etag trước resend, hết budget không giả thành công.

Native module được autolink từ source, không sửa trực tiếp folder android bị ignore. Local HTTP chỉ môi trường debug như Auth hiện tại, production bắt buộc HTTPS. Token AES-256-GCM trong Mongo, khóa env riêng không trong DB/Git. Disclosure Calendar không gửi dữ liệu AI. Khi ngắt hoặc xóa Lens, job/generation/cache/channel binding được dọn trong transaction và không gọi events.delete. Không gọi revokeAccess toàn grant để tránh phá identity Google; người dùng có thể quản lý quyền app tại Google. Channel đã ngắt bị từ chối và tự hết hạn nếu stop không thực hiện được.

- Webhook HTTPS kiểm channelId/resourceId/token bằng binding lưu trước watch, xử lý initial `sync` có thể đến trước watch response; token không chứa PII/credentials. ACK sau DB/outbox commit; DB lỗi không giả tiếp nhận. Chỉ nhận tín hiệu, không parse event body hoặc gọi provider dài trong handler. [Push notifications](https://developers.google.com/workspace/calendar/api/guides/push).
- Dispatcher/outbox và handler dùng worker singleton chung. Coalesce theo connection/calendar; nếu đang sync, giữ dirty revision để đọc lượt nữa, không làm mất tín hiệu. Lock/lease/generation chặn hai sync cho cùng lịch và kết quả sau disconnect; retry lỗi tạm hữu hạn/backoff theo quota, không retry revoke/lỗi quyền. Queue chỉ IDs/revision, không event content/token.
- Sync lưu event gốc/recurring master/exception với `singleEvents=false`, không bung toàn bộ recurrence. Query cố định, incremental `syncToken` không đi với timeMin/timeMax/orderBy/q/iCalUID/privateExtendedProperty/sharedExtendedProperty/updatedMin; không đặt showDeleted=false. Trang rỗng vẫn phải đọc nextPageToken; commit nextSyncToken sau đủ trang + dữ liệu bền vững. `410 fullSyncRequired` rebuild cache đúng connection/calendar, giữ draft/journal. Giới hạn pages/bytes/event và staging theo generation; vượt cap giữ trạng thái chưa đầy đủ, không ready/cursor giả. [Events.list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list), [sync](https://developers.google.com/workspace/calendar/api/guides/sync).
- Viewport là query khác: `events.list(singleEvents=true,timeMin,timeMax)` tối đa 31 ngày/lượt theo spec, đủ pagination; không dùng syncToken của luồng sync. Google bung instance cho khoảng xem, Lens không thêm thư viện recurrence chỉ để tự bung toàn lịch. Cache instance cùng CalendarEventCache có recordKind/range/revision/expiry, tách khóa master với instance và invalidate khi sync thay đổi; không tạo collection theo user/tháng. Vắng trong range không là deleted. Nếu lịch lớn vượt cap sync, cho đọc snapshot khoảng xem có nhãn trạng thái riêng, không công bố toàn lịch đã sync. [Recurring events](https://developers.google.com/workspace/calendar/api/guides/recurringevents).
- Scheduler maintenance trong worker kiểm due metadata mỗi 60 giây: channel sắp hết hạn, reconciliation tới hạn hoặc retry tới hạn; không sync mọi user mỗi tick. Lưu nextRenewAt/nextReconcileAt, index due, batch/cooldown/jitter và distributed lease; ngưỡng/budget theo POC/quota. Gia hạn trước expiration provider trả, xử lý channel overlap; cleanup orphan channel nếu watch thành công nhưng lưu DB lỗi. Không consumer/scheduler service mới; Calendar jobs không starvation document jobs, tổng ≤3 active.
- Mobile đọc cache/revision qua HTTPS: kiểm metadata mỗi 15 giây chỉ khi tab Lịch foreground, thay đổi generation/calendar/lastSyncedAt/status mới tải lại cache; thao tác pending kiểm hữu hạn riêng. Không gọi Google hay request sync trên mỗi tick UI. FCM optional metadata invalidate do Phát sở hữu; không push nội dung lịch, không lấy push làm nguồn chuẩn, không thêm WebSocket. Mở/vào lịch/làm mới yêu cầu sync thực, nếu lỗi giữ cache stale; `lastSuccessfulSync` chỉ tiến khi provider sync commit thành công, không chỉ đọc MongoDB.

### Quota, watch và lỗi provider

- Watch chỉ báo thay đổi, không event body và không bảo đảm delivery. TTL `events.watch` mặc định 604800 giây; gia hạn theo expiration thực trả về, không hard-code ngày hết hạn. Initial sync có thể đến trước watch response; message number không liên tiếp, không dùng gap để suy ra mất event. HTTPS public/certificate hợp lệ; loopback Compose không đủ nhận webhook. [Watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch), [push](https://developers.google.com/workspace/calendar/api/guides/push).
- Tick 60 giây chỉ due metadata; cấu hình đối soát khởi điểm 15 phút ±25% jitter cho connection đang hoạt động, chỉnh theo quota/POC, không SLA. Mở app/manual refresh có coalesce/cooldown; giới hạn theo project và Google connection ngoài quota user Lens. Một consumer tổng ≤5, sync chia trang/checkpoint và reschedule để không giữ slot vô hạn.
- Dùng fields projection có đủ ID/status/recurrence/timezone/cursor cho correctness; events.list mặc định 250, tối đa 2500/trang, không lấy max lớn bằng cách tải mọi thứ vào RAM. Batch N request vẫn tính N quota, không cần batch trong MVP. [List](https://developers.google.com/workspace/calendar/api/v3/reference/events/list), [performance](https://developers.google.com/workspace/calendar/api/guides/performance), [batch](https://developers.google.com/workspace/calendar/api/guides/batch).
- Phân loại HTTP + error reason: 401 refresh single-flight có giới hạn; 403 rateLimitExceeded/userRateLimitExceeded và 429 backoff+jitter hữu hạn; 403 thiếu scope/quyền không retry mù. 404 kiểm quyền/đích và operation trước kết luận deleted; 409 duplicate lookup ID và đối chiếu operation, không đổi ID; 410 cursor invalid mới rebuild, event already-deleted không rebuild. 5xx/timeout của write → unknown + lookup. Nếu sau này có update, 412 If-Match conflict phải refetch/confirm, không ghi đè. [Errors](https://developers.google.com/workspace/calendar/api/guides/errors).
- Backend đã khai báo google-auth-library 11.1.0: ưu tiên REST qua auth client trong Calendar adapter, chưa thêm toàn bộ googleapis. Tách retry của SDK với job retry để không nhân số lần gọi; chỉ retry write theo journal. Scoped client/credentials theo connection, không global auth dùng chung các owner. [Google Auth Library](https://github.com/googleapis/google-auth-library-nodejs).

### Lịch thiết bị và chống trùng

- Native Calendar Provider là nguồn chuẩn; ContentObserver chỉ đánh dấu dirty khi active, đọc ngoài UI thread. Gộp tín hiệu, bỏ response cũ khi đổi owner/range/quyền. Foreground/vào lịch/làm mới/prior confirm vẫn đọc lại; không scheduler mobile hoặc hứa app chạy khi đóng. [ContentObserver](https://developer.android.com/reference/android/database/ContentObserver), [Calendar Provider](https://developer.android.com/identity/providers/calendar-provider).
- Lens không copy Google events sang native. Với lịch Google đã kết nối, chỉ hiển thị bản API; bản native cùng lịch bị loại khi mapping account/calendar chắc chắn. Không tự match theo title/time; mapping không rõ thì cho chọn một nguồn để xem, không gộp hai bản như hai sự kiện độc lập.
- Sửa Google trong app Lịch Android vẫn phải chờ OS upload; webhook chỉ phản ánh thay đổi đã đến Google. Nút Google làm mới gọi API, không ép OS sync. Nhãn tách “Google: sync thành công lúc…”, “Thiết bị: đọc lúc…”, stale/pending/unknown; không SLA realtime.
- Offline: cache SQLite tối thiểu đúng owner, draft và freshness; logout/switch xóa cache theo owner. Không tự gửi draft Google khi có mạng; xác nhận lại. Không tự chuyển Google write sang local. Native snapshot chỉ khoảng xem, không mirror toàn bộ lịch; event vắng trong range chưa chứng minh deleted, lookup khi cần.
- Nhắc Google dùng cơ chế Google/OS đã chọn; nhắc local ưu tiên OS. Không thêm FCM/calendar push thành reminder thứ hai. Nhắc riêng Lens chỉ sửa/hủy sau đối chiếu có bằng chứng, công bố giới hạn lúc app đóng, không ghi đè nhắc app khác hoặc hồi sinh deleted event.

### Contract riêng của lịch thiết bị

UI CalendarScreen dùng một nguồn đang xem, không trộn Google API với bản sao cùng lịch qua CalendarProvider. Nút nguồn full chiều ngang đổi từ Thêm sang Lịch trên máy/email Google sau liên kết, mở quản lý đổi/ngắt có xác nhận. Tạo công việc nằm trong khung ngày; tháng-năm mở picker điều hướng 2026–2100. `useCalendarSource` lưu adapter chọn theo owner Lens; email Google lấy từ primary calendar metadata, không dùng tên lịch phụ làm email, không thêm scope hay gọi provider mỗi lần đọc status. `useDeviceCalendar` giữ binding theo owner Lens trong SecureStore, bỏ response cũ theo source/range epoch; observer debounce 500ms chỉ active và refetch khi resume. Native `DeviceCalendars` trong module `lens-calendar` kiểm READ/WRITE độc lập, đọc Calendars/Instances ngoài UI queue, giới hạn 100 lịch/2.000 occurrence và không đổi sync metadata. Ghi cần confirmed/owner/request ID, recheck quyền/lịch writable/timezone, journal metadata tối đa 128 mục/7 ngày và fail-closed khi chưa biết kết quả. Sửa event thường kiểm fingerprint và predicate optimistic, không sửa series. Không tạo lịch/account mới hoặc đồng bộ chéo. Disconnect chỉ xóa binding/cache/observer Lens. Build native thành công không thay cho nghiệm thu permission/work-profile/thiết bị thật.

NativeCalendarAdapter không là sync adapter. Chỉ đọc lịch user đã chọn; READ/WRITE kiểm độc lập từng operation, catch revoke/auto-reset, dừng observer/chặn cache dùng để lách quyền. Denied không chặn chat/local draft. Intent INSERT là fallback khi phù hợp, không cần WRITE, nhưng launched/returned không chứng minh saved; nếu không có handler giữ draft. Không tạo local calendar/account mới, sửa sync metadata/VISIBLE/SYNC_EVENTS hoặc vượt work-profile policy trong MVP. [Provider](https://developer.android.com/identity/providers/calendar-provider), [runtime permissions](https://developer.android.com/training/permissions/requesting).

“Thiết bị” là đường truy cập, không bảo đảm offline-only: lịch Google/Exchange có thể được OS sync. UI ghi source/account/đích trước confirm; offline-only chỉ khi có lịch local thật. Recheck calendar ID/account type/access trước write; account bị gỡ/restore/ID stale phải chọn lại, không ghép theo tên. User Lens mới không tự kế thừa lựa chọn/cache user cũ; deletion không xóa provider events.

Instances query khoảng ≤31 ngày, projection/cap/async/cursor close; recurring occurrence khác master. All-day domain là date/end exclusive, Android direct-write encode UTC midnight; không chuyển ngày thành timed event. Reminder kiểm allowed method/max count; event saved/reminder failed báo partial không insert lần hai. Observer callback có thể thiếu URI, chỉ dirty/coalesce + foreground refetch; response stale bị bỏ, không hứa app kill vẫn nhận mọi thay đổi. [Instances](https://developer.android.com/reference/android/provider/CalendarContract.Instances), [Events](https://developer.android.com/reference/android/provider/CalendarContract.Events), [Calendars](https://developer.android.com/reference/android/provider/CalendarContract.Calendars), [Observer](https://developer.android.com/reference/android/database/ContentObserver). E-60–64/AC-23 là gate native thật, chưa runtime.

### Ranh giới xử lý lỗi lịch

Các ca bắt buộc và tiêu chí test nằm ở [spec E-18–21, E-36–64 và AC-18–23](product-spec.md#5-tình-huống-biên-edge-cases). Phân trách nhiệm để không xử lý lặp ở nhiều tầng:

| Tầng | Trách nhiệm |
| --- | --- |
| UI / Calendar service | Validate thời gian/timezone/all-day, giữ draft, hủy confirmation khi draft/đích đổi; reveal lỗi đúng field. Cache stale không được báo đã sync hoặc rảnh chắc chắn. |
| Calendar write / operation journal | Recheck owner/quyền/đích, unique clientRequestId, giữ event ID qua retry; lookup trước xử lý unknown. Không fallback provider hoặc tự xóa event để bù lỗi. |
| Connection / OAuth | State single-use + session/owner/generation; phân loại permanent/retryable, reconnect có consent. Callback/job cũ không hồi sinh connection mới. |
| Webhook / sync handler | Pending binding/overlap, lease + dirty revision; pagination đủ mới commit cursor. Response write cũ không ghi đè sync mới; tombstone/recurring instance đúng nguồn. |
| Scheduler / cleanup | Chỉ due metadata; backoff/jitter/budget, dọn orphan channel và token/cache đúng generation. TTL không xóa draft/journal hoặc dữ liệu provider. |
| Native adapter / reminders | Lifecycle/quyền/dirty observer, đọc ngoài UI thread; không đoán duplicate theo title/time, không hứa sync nền hoặc delivery khi OS chặn. |

### Cache, store và pattern

- MongoDB dự kiến CalendarConnections, CalendarSyncStates, CalendarEventCache (collection theo nghiệp vụ, không theo user/lịch); unique owner/connection và connection/calendar/event, projection + owner + pagination ≤100. Sync state embed channel hiện tại/overlap có giới hạn. Cache tối thiểu, mã hóa dữ liệu nhạy cảm; không attachments/attendees/note mặc định. Trần nội bộ 7 ngày không dùng và cleanup connection 90 ngày không thay quyền lưu theo điều khoản/quyền nội dung/cache directive. Chưa xác minh thì không bật persistent cache production; hết hạn chặn đọc ngay, đóng watch và rebuild hợp lệ, không chờ TTL monitor. Token không nằm trong cache/outbox; backup restore phải áp tombstone/generation trước phục vụ. [API Terms §5](https://developers.google.com/terms).
- Calendar disclosure trong luồng kết nối, trước consent: dữ liệu, server/background sync, thời hạn, bên nhận, export và disconnect/delete; dismiss không là đồng ý. Privacy công khai có tuyên bố Limited Use; native permission chỉ nhánh native. Export dữ liệu Google đang lưu theo owner/phạm vi thật, báo partial, không gọi thêm API khi hết budget. Disconnect/delete dọn token/cache/dữ liệu dẫn xuất, không xóa sự kiện Google/OS. [Workspace policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy).
- Calendar không gửi AI/RAG mặc định; busy/free tính trong code. Không dùng dữ liệu Workspace hoặc dữ liệu dẫn xuất để training/cải thiện model chung. Nếu mở AI sau này phải kiểm provider, mục đích và consent riêng; không gửi lịch cá nhân vào Gemini API unpaid; demo Codex chỉ dùng lịch demo của nhóm. Paid API cần project billing và review riêng, không đồng nghĩa zero retention. Không cho admin đọc lịch đại trà; runbook sự cố, audit metadata không nội dung. [Gemini terms](https://ai.google.dev/gemini-api/terms), [User Data Policy](https://developers.google.com/terms/api-services-user-data-policy).

### Admission, cooldown và phục hồi quota

Đây là contract cần triển khai/test, không phải limiter runtime hiện có; xem spec BR-33–37, E-54–59, AC-20–22.

- Refresh thủ công/foreground tối thiểu 60 giây theo connection/calendar, atomic server và dùng chung các thiết bị. Shared Redis gate theo Lens owner + Google principal đã xác minh + OAuth project; mọi HTTP call, trang và retry đều tính budget. Đổi account Lens không né quota Google. Giới hạn lấy từ Console thực tế với headroom; không hard-code quota công bố. Cache GET hợp lệ không gọi provider.
- Lưu nextEligibleAt/blockedUntil/dirty revision trong SyncStates hiện có. Webhook vẫn được ghi bền vững rồi ACK khi cooldown; coalesce một pending sync, không một webhook/một job. Scheduler 60 giây chỉ xét due metadata. Job chờ được reschedule, không ngủ chiếm slot worker; tạo/lookup/renew/cleanup có ưu tiên nhưng cùng project budget, không starvation document jobs.
- Chưa tiếp nhận refresh bị giới hạn: 429 + Retry-After/retryAt. Đã accepted thì trả cùng request/status và next eligibility, không tạo job mới hoặc báo chưa nhận. Redis limiter lỗi: fail closed call mới, giữ DB/outbox/dirty, không fallback memory/reset counter. Local, cache còn hợp lệ và yêu cầu disconnect/delete vẫn dùng được; stop/revoke chưa hoàn tất báo pending.
- Rate-limit tạm thời: lịch retry Lens 60 → 120 → 240 → tối đa 300 giây, cộng jitter, không sớm hơn Retry-After hợp lệ. Tối đa 3 attempts cho một HTTP request lỗi trong một recovery cycle, không giới hạn pagination ở 3 trang; hết attempts chuyển paused/error, không tạo vòng job mới reset budget. Permission/revoke không retry quota.
- Project quota/ngân sách ngày cạn: breaker chặn provider calls mới; quota_paused, chỉ hiển thị retryAt nếu biết. Không hứa một phút là quota hồi phục, không coi billing threshold là quota hard stop và không đổi project/token/account để né giới hạn. Hồi phục có ramp-up/fairness; draft chưa gửi phải confirm lại. Write đã confirm chỉ recover journal cũ trong deadline/generation bằng lookup ID cố định, không gửi payload draft mới.

60 giây/backoff/budget dự phòng là quyết định Lens cần đo POC, không yêu cầu Google hay SLA. [Quota/backoff](https://developers.google.com/workspace/calendar/api/guides/quota).
- Adapter + DI cho Google/native; Strategy nhỏ chọn nguồn đích; Observer native/UI; bảng state transition cho connection/sync/write, outbox + idempotency cho recovery. Không Factory/Command/State subclass chỉ để đủ pattern. Không sửa Auth adapter hay token contract hiện có.

## Luồng 6 — Tài liệu dài, thoát app và lấy kết quả

![Upload, tiếp nhận và worker riêng; đóng app không hủy job đã được tiếp nhận](images/luong-job-tai-lieu.png)

```mermaid
sequenceDiagram
  participant M as App và SQLite
  participant A as API NestJS
  participant D as MongoDB và storage tạm
  participant W as Dispatcher và worker riêng
  participant Q as Redis / BullMQ
  participant G as AI provider (Gemini/Codex)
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
| Worker riêng | Dispatcher, document/RAG/Calendar handlers, cleanup/đối soát; token qua Calendar connection service có quyền | API public, token trong queue/log, tự gửi draft chưa xác nhận hoặc ghi lịch điện thoại |
| Redis | Queue tham chiếu, lock và queue state | Raw content, secret, public port hoặc eviction tùy ý |
| MongoDB | Security metadata, JobMetadata/Outbox/lease/tombstone | Kho hội thoại cloud/raw result trong metadata |
| Volume tệp VPS | Input/checkpoint/result tạm, quyền filesystem | Tệp public, URL client tùy ý hoặc lưu vô hạn |

Redis cần persistence/AOF đã kiểm, `maxmemory-policy=noeviction` và cảnh báo đầy; không âm thầm xóa job. API fail nhanh khi hạ tầng chưa tiếp nhận; worker reconnect phù hợp. Không cam kết không mất dữ liệu khi host/volume hỏng. [Production BullMQ](https://docs.bullmq.io/guide/going-to-production).

API/worker có entrypoint, health, resource limits, restart và graceful shutdown riêng. Cùng VPS vẫn chung rủi ro host. Cần kế hoạch phục hồi, backup metadata có thời hạn, metrics heartbeat/queue age/failed/stalled/storage/deletion backlog và chi phí. Worker sống không đồng nghĩa job tiến triển. Dashboard queue quản trị phải private/có auth; log không chứa nội dung/tên tệp/URL có quyền truy cập.

## Khởi tạo và bảo mật

### AI provider: GPT qua Codex là chính, Gemini Free qua API là dự phòng

Chốt 12/10/2026, cập nhật theo runtime 13/12/2026. Đây là đồ án môn học: giữ AiProvider interface/DI và worker chung; provider chọn bằng cấu hình server, đổi provider không đổi contract chat/job/RAG hay mobile.

| Vai trò | Biến | Provider | Ghi chú |
| --- | --- | --- | --- |
| **Chính** (VPS demo) | `AI_PROVIDER=codex` | GPT qua Codex (CodexAdapter), cách làm theo Hermes Agent | Chat, trả lời RAG, trích bản nháp lịch trong worker. Model theo `CODEX_MODEL`, chat dùng `CODEX_REASONING_EFFORT=low` |
| **Dự phòng chat** | `AI_FALLBACK_PROVIDER=gemini` | Gemini API Free (GeminiAdapter, `GEMINI_MODEL`) | Chỉ chuyển một lần khi Codex 429/hết lượt/cooldown/5xx/timeout **trước khi có nội dung**, và request có consent cho `gemini` (BR-44) |
| **Embedding RAG** | `GEMINI_EMBEDDING_MODEL` | Gemini API Free | Codex không có embedding; index ghi provider/model, không đổi ngầm |
| Local/dev | `AI_PROVIDER=gemini` hoặc `codex` | | Dữ liệu tổng hợp/công khai |
| Không dùng | `groq` | GroqAdapter | Code và test còn giữ, không cấu hình trên VPS và không nằm trong phương án chốt |

Trạng thái VPS ngày 13/12/2026: `AI_PROVIDER=codex`, `GEMINI_API_KEY` + `GEMINI_EMBEDDING_MODEL` đã đặt (embedding chạy thật), `AI_PROVIDER_CALLS_PER_DAY=300`, `AI_USER_CALLS_PER_DAY=30`. **`AI_FALLBACK_PROVIDER` chưa đặt** và hiện chưa luồng nào gửi `consentedProviders`, nên dự phòng Gemini cho chat chưa chạy trên production; khi Codex hết lượt thì cổng provider tạm dừng và báo lỗi. Bật dự phòng cần cả hai: env trên VPS và màn hình/luồng consent ở mobile (xem [week8-phat.md](week8-phat.md#ai-provider)).

**Cách Hermes Agent dùng Codex:** provider `openai-codex` đăng nhập tài khoản ChatGPT bằng OAuth device code (hoặc nhập credential Codex CLI `~/.codex/auth.json`), lưu token, tự refresh và gọi model Codex qua chế độ Responses (`codex_responses`), tính vào lượt plan ChatGPT thay vì API key. Refresh lỗi vĩnh viễn (4xx/invalid_grant/revoked) thì dừng và yêu cầu đăng nhập lại. CodexAdapter của Lens làm tương tự trên server demo:

- **Đăng nhập:** thành viên phụ trách đăng nhập tài khoản ChatGPT của nhóm một lần trên server demo (device code hoặc copy credential Codex CLI), adapter tự refresh. Credential chỉ nằm trên server, không commit/log/queue/mobile/ảnh MR; `.env.example` chỉ ghi tên biến/đường dẫn.
- **Chỉ là model provider:** CodexAdapter gọi model, chuẩn hóa stream/tool-call về schema Lens. Không chạy Codex agent/CLI shell, sandbox hay tool của Codex trên server; không thêm worker thứ hai. Tool-call vẫn qua allowlist/schema Lens và user confirm.
- **Lỗi và lượt dùng:** 429 hết lượt plan → cổng provider tạm dừng (dùng chung API + worker qua Redis), không retry vòng lặp; có consent thì chuyển một lần sang Gemini, không thì báo lỗi. Token chết → báo cần đăng nhập lại. Đường lui toàn hệ thống: đổi `AI_PROVIDER=gemini` rồi recreate backend + worker. Luồng này dựa trên cách Hermes làm, không phải API công khai có SLA.
- **Embedding RAG:** Codex không có embedding, nên embedding luôn ở Gemini (`gemini-embedding-001` trên VPS) và ghi model/version, không đổi index ngầm khi đổi provider chat.
- **Phạm vi:** Quyết định của chủ dự án ngày 13/12/2026: bản phát hành chính thức trên CH Play dùng nguyên cấu hình này và chấp nhận rủi ro tài khoản ChatGPT của nhóm bị giới hạn/khóa (điều khoản ChatGPT dành cho người dùng cá nhân). Đường lui khi tài khoản bị khóa: `AI_PROVIDER=gemini`; phương án bền vững là API trả phí (Gemini trả phí dùng lại GeminiAdapter, không cần sửa code).

Gemini (dự phòng/embedding/local): model ID cấu hình server từ model stable có Free tier thực; API key chỉ server; không đưa private history, account, Calendar hoặc file cá nhân vào prompt/embedding/file upload.

Limiter shared user + provider/model tính lượt, embeddings/tools/retries; quota thật từ plan ChatGPT/AI Studio và response hints, không hard-code bảng public hoặc quay key/tài khoản. Rate-limit cooldown ≥60s với jitter/retry hint, daily/plan pause theo reset biết được; không nhận upload cloud mới khi provider hết budget, vẫn cho local. Accepted operation giữ journal/deadline, không đổi dữ liệu khi retry. Calendar quota và AI quota là hai budget riêng.

Chỉ chuyển sang provider dự phòng theo BR-44 (một lần, có consent, trước nội dung đầu tiên). Stream partial không nối model khác; một request tổng ≤3 executions/job; không fallback safety/policy/auth/invalid input. Files API URI Gemini không chuyển provider khác. Không calendar write qua AI.

Phát sở hữu AiProvider/CodexAdapter/GeminiAdapter, cấu hình provider/limiter/model registry và checklist đăng nhập Codex trước demo; Thanh UI chat/OCR/input consent; Tâm admission/outbox/worker wiring.

Xem [Hermes Agent providers](https://hermes-agent.nousresearch.com/docs/integrations/providers), [Codex với ChatGPT plan](https://help.openai.com/en/articles/11369540-use-codex-with-a-chatgpt-plan), [Gemini terms](https://ai.google.dev/gemini-api/terms), [limits](https://ai.google.dev/gemini-api/docs/rate-limits), [Groq data controls](https://console.groq.com/docs/your-data), [Groq limits](https://console.groq.com/docs/rate-limits). Theo dõi lượt dùng/quota trên VPS: `scripts/deploy/quota-status.mjs` ([runbook](runbook-su-co.md#5-hết-quota--tạm-dừng-provider-ai)).

`App entrypoint → migrations → storage service → recover journal/queue → Facade Provider → UI`.

Khi dùng AI: `consent → network → challenge/proof → backend verify → quota → AI`. Xác thực production không đạt thì AI bị chặn; cục bộ vẫn dùng được. Android dùng hướng Play Integrity.

## Dữ liệu và nguồn chuẩn

| Nơi lưu | Dữ liệu | Không được suy diễn |
| --- | --- | --- |
| SQLite / tệp riêng | Conversations, Messages, Attachments, Pages, Drafts, AiRequests, OperationJournal | Riêng ứng dụng không đồng nghĩa đã mã hóa |
| SQLite job local | CloudJobRefs, CloudResultImports, PendingRemoteDeletions | Tham chiếu không đồng nghĩa đã tiếp nhận; cần state server và credential |
| SecureStore | Thông tin xác thực bản cài dung lượng nhỏ | Không lưu tài liệu/hội thoại lớn hoặc khóa provider |
| OS Calendar | Nguồn chuẩn lịch thiết bị và nhắc được chọn | Không phải nguồn chuẩn Google kết nối API; không ghi thêm bản Google native |
| Google Calendar | Nguồn chuẩn lịch Google đã chọn qua grant riêng | Không biết OS upload xong hay chưa, không đồng bộ realtime tuyệt đối |
| MongoDB phía server | Auth/jobs metadata; Calendar connection mã hóa, sync state, event cache tối thiểu | Calendar cache riêng không phải kho chat/document; không raw input/result hoặc token plaintext |
| Redis/BullMQ | Payload tham chiếu và queue lock/state | Không raw input/result, secret hoặc quyền truy cập API |
| Volume tệp riêng trên VPS | Input/checkpoint/result của job cloud đã consent | Tạm theo TTL; không phải đồng bộ/sao lưu hội thoại |

Các tên trên là mô hình khái niệm, chưa phải schema thật. Ngắt/xóa Lens không tự xóa sự kiện Google/OS; dọn credential/cache/job app. Google/SQLite/MongoDB/OS không có giao dịch chung, không cam kết exactly-once tuyệt đối.

## Các nhánh lỗi bắt buộc

| Điều kiện | Core / backend | UI |
| --- | --- | --- |
| Offline, chưa gửi | Lưu pending, gửi khi foreground/còn hiệu lực | Hiện yêu cầu chờ |
| Timeout/429/AI lỗi | Phân loại transient; retry hữu hạn, dừng khi hết budget | Lỗi và lựa chọn tiếp tục |
| Stream bị ngắt | interrupted; không thực thi partial tool-call | Giữ phần đã nhận, không báo hoàn tất |
| Cancel/delete/revoke | Abort + generation invalidation + dọn queue/tệp phù hợp | Không hồi sinh nội dung đã xóa |
| Thiếu quyền | Chặn thao tác tương ứng; phương án hệ thống/thủ công | Giải thích và cho lựa chọn |
| Calendar unknown | Tra operation/provider event ID hoặc journal native trước retry | Chưa xác minh, không saved giả/tạo lại mù |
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

Luồng password: register → DTO/rate limit → Argon2id → transaction tạo user active/emailVerified=false + session → commit → tokens/profile → SecureStore/memory → signed-in. Không mail/verification/login thứ hai; duplicate 409 không ghi đè, session lỗi rollback account. Route verify/resend còn cho dữ liệu pending legacy, không thuộc đăng ký mới. Forgot generic accepted; reset transaction cập nhật hash, tăng authVersion và revoke. Change password cần Bearer/currentPassword và bị chặn với Google identity. DELETE account có password vẫn kiểm mật khẩu hoặc proof legacy hợp lệ; Google-only không có password dùng phiên Lens hợp lệ và hộp xác nhận, không Google reauth. Google-only không tạo password. Logout dùng refresh credential; logout-all dùng Bearer và tăng authVersion. DELETE kiểm session/owner/authVersion và transaction xóa dữ liệu auth; jobs/file cleanup toàn sản phẩm chưa có.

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

Riêng luồng Google sign-in hiện có: không mở browser qua Expo WebBrowser; không Calendar scope, offline grant, client secret hoặc callback BE cho mobile. Nonce claim phải khớp nonce BE cấp; ID token chỉ đi qua HTTPS, không log/lưu SQLite. Link/reauth dùng Bearer và challenge gắn session/user/version. SDK provider session được signOut sau lấy token; phiên Lens do SessionManager quản lý. Hủy/lỗi không cấp phiên, không fallback browser. Android không có Play Services dùng email. Calendar authorization là luồng riêng tại Luồng 5, không áp dụng hạn chế callback này.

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

Tâm sở hữu Auth/Profile, Calendar Google/local end-to-end (authorization/API/webhook/sync/native) và cloud job/worker runtime. Thanh sở hữu chat, tài liệu local/OCR/PDF, DeviceInfo/DevicePolicy và ingestion/UI nguồn RAG. Phát sở hữu AI adapter (Gemini local, Codex demo), embedding/retrieval RAG, báo cáo nội dung, admin/flags và toàn bộ push FCM; ưu tiên CI/CD/deploy, hỗ trợ HTTPS/OAuth deployment chứ không sửa Calendar feature của Tâm. Handler RAG export từ package riêng để Tâm đăng ký, không có worker thứ hai. Admin dùng danh tính Auth exported, không có hệ password thứ hai. Root tích hợp chỉ Tâm sửa, feature chỉ chủ feature sửa; giao tiếp qua contract/mock theo [kế hoạch triển khai](implementation-plan.md).

## RAG tài liệu được chọn — thiết kế đề xuất, chưa triển khai

```mermaid
flowchart LR
  D["Mobile: chọn tài liệu, OCR/chia đoạn"] -->|"HTTPS + consent"| A["API: owner/version/quota"]
  A --> O["MongoDB: job/outbox"]
  O --> Q["Redis/BullMQ"]
  Q --> W["Worker duy nhất · tổng concurrency 3"]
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

MongoDB/Redis dùng named volume, Redis AOF + `noeviction` để không tự đẩy job ra khi thiếu RAM. Redis đã có hạ tầng, nhưng API chưa dùng queue/cache/rate limiter Redis; worker vẫn chưa có runtime, không bật consumer giả. Dataset demo opt-in qua `stack:seed`, chỉ thêm 2 Users tổng hợp bằng `$setOnInsert`, không tạo collection mới, admin hay Google identity giả.

DB đã áp dụng: pool tối đa 20/API, maxConnecting 2, timeout đợi pool 5 giây, bỏ buffer command khi mất kết nối; truy vấn kiểm phiên chỉ lấy `_id/roles/authVersion` và dùng `exists` cho session, tránh kéo avatar/PII vào mọi request. Index unique identity/email và TTL giữ nguyên; thêm index `userId` phục vụ reset/verification/OAuth cleanup khi xóa account. Index được tạo bằng `createIndexes`, không drop/rebuild mù hoặc `syncIndexes` trên dữ liệu thật.

Quy tắc phát triển: collection theo nghiệp vụ, không theo user/job/ngày; không gộp token vào Users chỉ để giảm số collection vì vòng đời/TTL khác nhau. Profile nhỏ và ≤5 push devices embedded trong Users; hội thoại vẫn local theo spec. Với list API tương lai: owner filter + projection + cursor pagination ≤100, compound index theo truy vấn đã đo bằng `explain`; tránh skip lớn, regex tìm kiếm không giới hạn và N+1. Không thêm index mọi field; index tăng chi phí ghi/disk. Kiểm expiry trong request vì TTL không xóa tức thời. Không cache auth/owner để né DB rồi làm chậm revoke; cache nội dung không nhạy cảm chỉ khi có đo tải và invalidation/TTL.

Khi tải tăng: đo p95/p99, scanned/returned, pool wait và CPU/RAM; kiểm quota/rate limit trước tăng pool/replicas. Rate limit hiện tại trong memory chỉ phù hợp một API instance; cần shared limiter Redis trước scale nhiều API. Không dùng Redis queue chung làm cache eviction, không tuyên bố cấu hình dev hiện chịu được số user chưa đo. Xem [MongoDB TTL](https://www.mongodb.com/docs/manual/core/index-ttl/), [Compose readiness](https://docs.docker.com/compose/how-tos/startup-order/) và [Redis eviction](https://redis.io/docs/latest/develop/reference/eviction/).

Xóa account (cập nhật19/11/2026 theo yêu cầu chủ dự án): mọi loại account dùng Bearer của phiên Lens đang hoạt động và xác nhận thao tác, không nhập mật khẩu hoặc mở Google login lại; đổi mật khẩu vẫn xác minh như cũ. BE tự kiểm Google identity/password và session/owner/authVersion, không tin cờ provider hoặc userId từ client. Proof legacy 120 giây vẫn được kiểm nếu client cũ gửi, proof sai không được bỏ qua. UI chỉ logout sau DELETE thành công, hủy xác nhận/lỗi giữ session. Auth/Profile/avatar/push binding và OAuth/session/token hiện có được xóa trong transaction; không gỡ tài khoản Google khỏi điện thoại, không gọi API xóa tài khoản Google, không xóa lịch hệ điều hành hoặc sự kiện Google. Thiết kế này không có lớp fresh reauth cho Google-only: cần bảo vệ phiên và xác nhận thao tác rõ ràng. Jobs/RAG/Calendar chưa runtime; phải bổ sung cleanup hooks trước khi các feature đó có dữ liệu. Calendar cleanup phải vô hiệu generation, dừng watch/revoke grant và dọn token/cache/jobs theo Luồng 5. Web deletion và nghiệm thu trên thiết bị vẫn là release gate riêng.


| Pattern / thành phần | Quyết định và bằng chứng |
| --- | --- |
| Adapter Google identity | Mobile `features/auth/services/google-sign-in.ts` chuẩn hóa SDK/native errors; BE `features/oauth/services/google-oauth.service.ts` bao SDK/token verification. Không đổi sign-in, nonce hoặc API. |
| Adapter SMTP | `features/mail/adapters/mail-delivery.ts` khai báo interface/token; `SmtpMailAdapter` dùng Nodemailer; MailModule bind qua NestJS DI. MailService giữ eligibility config, người nhận, link fragment/template và lỗi chung. Không queue/retry SMTP mới. |
| Adapter FCM | `features/notifications/adapters/push-delivery.ts` + `FcmPushAdapter`, bind trong NotificationsModule. Service giữ owner/opt-in/session/version/device freshness và cleanup token; adapter chuẩn hóa payload/provider errors. Không endpoint gửi public hoặc retry tự động. |
| Observer SessionManager | `apps/mobile/src/features/auth/services/session-manager.ts`: `subscribe` đăng ký Set listener/trả hàm unsubscribe; `update` đổi snapshot rồi báo listeners; AuthProvider dùng external-store subscription cập nhật UI. Đây là observer trong một process, không bus sự kiện worker/server. |
| Adapter AI provider | BE `features/ai`: `ai.types.ts` (AiProvider/EmbeddingProvider contract v1), `GeminiAdapter` (REST SSE + embedding), `CodexAdapter` + `CodexCredentialStore` (Responses API qua credential `codex login`, refresh/rotate, dead-token stop), `FakeAiAdapter`; `AiModule` chọn theo `AI_PROVIDER`, `AiGateway` áp ProviderGate cooldown/timeout 30/90/20 s/tool allowlist. Test `test/ai-provider.spec.ts` dùng fetch giả; chưa có bằng chứng provider thật, chưa import vào AppModule (chat caller của Thanh sẽ import). Code nằm trong backend thay vì `packages/ai-provider` vì root workspaces chưa gồm packages. ProviderGate đang in-memory, phải chuyển Redis trước khi worker gọi provider. |
| RAG retrieval POC | BE `features/rag`: kiểm RagChunks v1 (checksum/≤100 đoạn/≤50.000 ký tự), index embedding trong memory, cosine top-k ≤5, owner/version/TTL/model check và citation allowlist; test `test/rag-retrieval.spec.ts`. Chưa lưu MongoDB, chưa handler worker, chưa đo latency/RAM thật. |
| Document-jobs module, worker/packages | Các module rỗng/thư mục khung không chứng minh có processor hoặc queue consumer runtime. |
| Adapter Calendar Google/native, Strategy nguồn lịch | CalendarModule/NativeCalendarAdapter qua DI; chọn provider theo lịch đích đã xác nhận, không fallback ghi hai nguồn; chưa tạo source. |
| Calendar observer/state/outbox | Observer native/UI; bảng transition connection/sync/write và conditional update; outbox/idempotency qua worker chung. Webhook là external signal, không Observer trong memory vượt process. |
| Adapter AI provider (Codex/Gemini)/OCR, Strategy document processing | Khi có các thuật toán trích nội dung thật, dùng interface và registry provider qua DI; không subclass factory chỉ để chọn MIME. |
| State machine job lifecycle | Bảng transition đơn giản trước State classes; MongoDB conditional update phải kiểm state/owner/lease/generation. State trong memory không thay outbox/idempotency/fencing. |
| Observer sự kiện job liên process | Chỉ publish sau commit qua outbox/queue bền vững; EventEmitter trong memory không vượt process hoặc đảm bảo delivery. |
| Factory Method / Command | Chưa có nhu cầu; không thêm lớp tạo processor hoặc command object vào skeleton. BullMQ tự nó không chứng minh GoF Command. |

Luồng hiện có sau refactor: caller Auth → MailService → MAIL_DELIVERY → SMTP; caller nội bộ → NotificationsService (quyền/phiên) → PUSH_DELIVERY → FCM. Interface không export SDK types hoặc giữ token trong storage mới. DI token chỉ cho test/configuration thay implementation, không cho client chọn provider. Không thay UI, API contract, DB schema hoặc thêm dependency.

Tests: `apps/backend/test/mail-adapter.spec.ts` kiểm TLS/timeouts, recipient/link/error và DI override; `notifications.spec.ts` kiểm payload/lỗi adapter; `push-policy.spec.ts` kiểm wiring và owner/session/device gates; suite Auth tiếp tục kiểm API/reset. External SMTP/FCM/Google mocked trong suites, chưa là chứng cứ delivery thật. SessionManager đã có suite refresh/stale-session; lượt refactor không đổi mobile source.
# Device multi-account selection

New-create discovery reads the full Android CalendarProvider catalog separately from watched calendars. Only explicitly checked concrete identities enter the frozen create batch and native preflight; successful targets join the agenda without opting unrelated catalog accounts into reads/writes. Edit/delete keep immutable event origins. Missing color destination, palette errors and incompatible palettes have separate recovery; shared RGB maps to real per-source keys, never raw RGB writes.

The labeled refresh button honors status retryAt/serverNow plus monotonic elapsed time, including latest waiting RATE_LIMITED job deadlines. Worker persists max connection pauseUntil independently of job TTL/terminal state and checks it before provider calls. Unknown quota reset overrides stale rate deadlines; changing viewport cannot bypass active backoff or enqueue another manual job. Deferred webhook hints remain coalesced and scheduled no earlier than backoff. Cache/background metadata reads remain available. Native refresh reads local CalendarProvider, not direct Google API quota. Worker concurrency3 and bounded retries remain unchanged. Synthetic tests are not native/cloud acceptance.

Color recovery: `DeviceEventColors` resolves an event key against the validated source account's TYPE_EVENT palette, once per range read or master inspection, falling back only to actual raw ARGB. Read/inspect revalidate the source; palette-query failure does not bypass permission/identity checks. It does not write raw RGB or impersonate a sync adapter. `eventCardAppearance` adds a low-alpha source tint and solid stripe while keeping theme text colors. Pure Kotlin tests verify projection; provider persistence and actual device appearance still require user acceptance.

The management account picker is a collapsed multi-select dropdown with account-level checked/mixed state and child-calendar choices; its separate single-select default only seeds the creation form. Draft source changes are saved explicitly. The create form uses CreateDestinations: multi-account checkboxes plus one concrete writable-calendar radio per ambiguous account. Recurring scope selection has a contextual title/date/time/source card, header X and explanatory scope options; selecting a scope does not mutate, and final deletion confirmation remains mandatory. Controls and dismissal are blocked while reading a series master. Existing idempotency, permission and source-origin mutation fences are unchanged.

The Android calendar bridge returns accountName/accountType separately from display name without changing the existing account-sensitive calendar identity hash. Mobile persists a version-2, Lens-owner-scoped selection containing checked source calendars and an optional writable default destination; the legacy one-calendar record is restored as a one-item selection. Explicitly saving revalidates IDs/identities against native metadata before persisting the new format.

`useDeviceCalendar` fans out range reads with at most three simultaneous native calls, attaches source metadata to each occurrence, and uses calendar/identity/native occurrence in the view key. Per-source read failures are exposed without discarding successful calendars. Native observer, foreground resume and manual refresh share epoch fencing. Multi-create builds frozen independent child requests with unique UUIDs and source identities/timezones; inspect/edit/delete retain each event origin. `commonColors` intersects supported RGB values, then maps the user's shared choice back to each source's own key. Palette requests ignore superseded responses. Google direct and device modes stay mutually exclusive; no new backend jobs, webhook channels or sync adapters are introduced. The existing singleton worker concurrency remains three.

`device-create-batch` sequences writes behind the existing hook lock. Every eligible child passes read-only native structured preflight (including date/time/DST/recurrence/color) before the first write. `device-batch-store` encrypts Unicode-safe small chunks in SecureStore and publishes one pointer only after the full snapshot is written. Persist sending before crossing the provider boundary, persist done afterward; if completion storage fails, restored sending is uncertain. Native deviceCreateStatus reads the original owner/UUID/digest journal without inserting; missing/expired/pending is unknown, never permission to reinsert. Recovery is explicit manual action, skips confirmed children and reuses frozen IDs for definitely unsent children. No rollback deletes. Finish-progress requires explicit source-review confirmation and deletes only recovery records. The hook fences owner/focus/selection/permission and reloads the agenda once after the batch. New native bridges require rebuild; JVM/source-shape/synthetic tests are not live provider integration proof.
# Calendar catalog observation and form overlay (2026-10-18)

Google source entry now separates account decision from calendar management. `useCalendar.connect` guards status/start/native grant/exchange/actual-primary activation by owner/source/focus scope; valid Continue reuses a server-checked selected calendar. Native `authorize` explicitly prompts account choice and fresh offline consent; `authorizeAccount` pins the known Google account for renewal, without Credential Manager, Lens sign-out or token revocation. New native symbols require rebuild. Backend exchange is unchanged: cancellation before successful exchange keeps the previous link, while post-exchange list/select failure is connected-but-not-ready recovery. Optional connection management remains reachable through the returning-account settings icon.

CalendarScreen uses the shared Profile FeedbackProvider. CalendarDialog mounts FeedbackNotice above its native window; no independent toast system. Confirmed source persistence, done mutation receipts and successfully read manual-refresh jobs drive notices; pending/unknown/background work cannot announce success. Partial batch counts use informational feedback and retain recovery UI. Manual Google refresh tracks its own job id, scope and baseline lastSyncedAt; completion must yield a newly synced snapshot before emitting an owner-scoped receipt. New account/source callbacks are scoped to avoid stale notices or activation under another Lens owner.

Device selection persistence remains version 2 with optional `viewMode: all | filtered`. Existing version-2 selections lacking this field retain their explicit filter; legacy single bindings migrate to all. Hook state separates the linked flag from the current list so an empty catalog does not detach observation. The native calendar query exports `visible` and `syncEvents`; all mode selects visible calendars with enabled sync (or local-only). Provider descendants, foreground and manual refresh re-enumerate the catalog before bounded-three concurrent reads. Filtered mode refreshes only same-id/same-identity selected sources but still exposes all actual calendars as potential creation destinations. Owner, foreground/focus, read epochs and source revisions fence stale completions and writes. New account discovery is not write consent, and absent native calendars cannot be inferred from Android account login.

`CalendarDialog` owns one native Modal and renders an absolute color layer over retained form children. The underlay is blocked from touch and accessibility; color dismissal routes back to the form without recreating the draft. `ColorPicker` computes columns from the current bounded window width/font scale rather than an initial zero-width onLayout pass. Refresh is a compact accessible Pressable using the established orange/white tokens. Automatic scheduler spacing is separate from the manual admission policy described below.

### Calendar manual admission and connection feedback

CalendarSyncDto distinguishes automatic from manual requests (omitted trigger remains manual for compatibility). Only automatic scheduling applies the ordinary60s cooldown; explicit manual requests can expedite a delayed automatic view or coalesce with running work, without bypassing genuine provider backoff. A pending different manual window is carried into the immediate follow-up; automatic webhook hints retain scheduler spacing. Worker outbox dispatch remains generation/lease fenced.

CalendarQuota uses atomic Redis Lua with Redis TIME and weighted unit entries in rolling60s project/account sorted sets. Availability reads reserve no units; provider calls reserve their actual configured cost. Unexpired legacy fixed-counter costs remain charged until their original TTL, with no quota reset on migration. The existing configured Lens budgets (default120 project/30 account per minute) are conservative application policy, not verified Google Console allocations. Breakers, unknown resets and Redis outages fail closed; operational outages are not labelled as Google quota. status.manualRefresh exposes blocked/reason/retryAt and serverNow independently of scheduling cooldownUntil. Existing provider retry deadlines remain authoritative.

The mobile hook publishes real authorization phases and returns after primary selection without awaiting the initial background sync. Owner/source/focus guards still reject stale responses. The UI uses compact notices for real admission transitions, not a persistent retry sentence; the returning-account choice retains only X and the two account actions. Google picker network latency remains external to Lens.

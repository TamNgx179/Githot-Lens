# Bàn giao phần Tâm — tích hợp tuần 2

> Phạm vi lịch sử trước lượt nối feature mới. Trạng thái composition/UI adapters và cổng cấu hình hiện tại xem [bàn giao tích hợp mới](tam-feature-integration-handoff.md). Các câu “chưa mount/chưa có màn submit” bên dưới mô tả bản intake cũ, không phải kết luận cho bản tích hợp mới.

## Phạm vi và trạng thái

Cập nhật phạm vi intake ngày 20/10/2026. Tài liệu này bàn giao phần của **Tâm**, không xác nhận hoàn thành UI/OCR của Thanh hay AI/CI/CD của Phát.

Đính chính phạm vi sau yêu cầu của chủ dự án: đã gỡ các thay đổi trong file AI/Chat/Tài liệu do Phát/Thanh sở hữu, trả đúng baseline `f72f6fb`. Root không mount `ChatModule`, không gọi endpoint capabilities bổ sung và không chạy queue gửi AI. Chat vẫn dùng được local; việc ghép gửi thật, owner budget và provider safety chờ hai chủ feature bàn giao, không được tính là đã hoàn tất chỉ nhờ integration của Tâm.

Theo phạm vi tuần 2 trong [kế hoạch triển khai](implementation-plan.md), phần lõi và kiểm thử của Tâm đã hoàn thành trên branch `feat/tam-week2-integration`; chưa commit/push/merge ở thời điểm ghi nhận. Đây không phải nghiệm thu release, provider thật hoặc toàn bộ tuần 2 của nhóm.

| Đầu việc tuần 2 của Tâm | Trạng thái và bằng chứng |
| --- | --- |
| Calendar connect/select/draft/API create, operation lookup, cache/refetch | Code Calendar hiện có được giữ; các regression unknown/offline/source separation nằm trong bộ test đầy đủ. Lượt tích hợp này không thực hiện thêm mutation Calendar thật. |
| Cloud admission/quota/outbox/consumer | Có API xác thực, quota nguyên batch, GridFS và Mongo job/outbox bền vững; chỉ accepted sau submit transaction. |
| Queue chung và giới hạn đồng thời | Đã chạy test với 6 job document/RAG + 6 job Calendar qua Redis thật: có waiting, tối đa 3 active, singleton chặn consumer thứ hai; cloud-only dùng cùng runtime. |
| Nối tính năng tại root | Chat/Documents dùng SQLite theo owner/epoch. Tài liệu đang hiển thị UI gốc Thanh theo yêu cầu người dùng; không tính phần polish UI là đầu ra của Tâm. |

## Root integration và UI đang hiển thị

- Theo yêu cầu sau kiểm thử, tab Tài liệu hiện hiển thị UI nguyên bản của Thanh: không mount panel picker/OCR và trạng thái cloud bổ sung. Mã integration native/cloud vẫn được giữ và kiểm thử độc lập, không có nghĩa các nút đó đang hiện trong app. Dữ liệu local và backend không bị xóa.
- Navigation dùng `IntegratedChatScreen`/`IntegratedDocumentsScreen`, không còn tab placeholder. Giữ bottom nav, theme và EN/VN.
- Một SQLite `lens-local.db`, migration additive V1, một lane ghi và một ChatRequestGate. Mỗi phiên có epoch riêng; refresh token không đổi epoch. Logout/switch/delete chặn callback cũ; xóa account đã được server xác nhận sẽ drain ghi rồi xóa đúng owner, có marker cleanup local.
- Chat lưu câu hỏi/hội thoại local. Root hiện dùng transport unavailable và trả consent null kèm thông báo chờ chủ feature; không tự probe/call AI hoặc replay queue. Không sửa logic budget/eligibility của Phát hay service Chat của Thanh.
- Mã native-import được giữ riêng: picker SDK 57, inspect bytes/pages/checksum qua `LensDocuments`, processor tuần tự và device policy. **Panel này không được mount trong tab Tài liệu hiện tại**; test glue chạy độc lập, không phải bằng chứng nút chọn tệp đang hiện trong app. Form gốc vẫn nhập text, xem/sửa và chọn nội dung. Chuyển nội dung trang sang Chat cần review phiên bản, lưu local trước và có giới hạn prompt riêng 12.000 ký tự.
- Backend chỉ ghép `CloudJobsModule` vào các module đã có; `ChatModule` không mount ở AppModule nên không kéo cấu hình AI vào Auth/Lịch/worker. Không tự bật Gemini/private eligibility, không sửa secret/env thực.

## Cloud core và contract

`DocumentJobsModule` vẫn là registry độc lập không cần DB; `CloudJobsModule` sở hữu HTTP/persistence. Production registry mặc định rỗng. Test handlers chỉ được đăng ký trong suite test. Intake text không còn phụ thuộc registry: sau upload/submit hợp lệ, thiếu handler thì job ở `waiting_handler`, được nhận bền vững nhưng chưa xử lý.

| API | Ý nghĩa |
| --- | --- |
| `GET /v1/document-jobs/capabilities` | `intakeAvailable=true` cho text; `available`/`kinds` chỉ phản ánh processor đã đăng ký. Giới hạn text và `waitingMs`; không là quota reservation |
| `POST /v1/document-jobs` | Manifest immutable, reserve nguyên batch, trạng thái uploading/accepted=false |
| `PUT /v1/document-jobs/:id/input?fileId=...` | Body octet-stream; không nhận URL hoặc đường dẫn server |
| `POST /v1/document-jobs/:id/submit` | Chỉ accepted sau verified input + job/outbox transaction; 202 |
| `GET /v1/document-jobs?clientRequestId=...` | Tra lại đúng request gốc khi mất response |
| `GET /v1/document-jobs/:id` / `:id/result` | Owner-scoped status/result; TTL chặn ngay |
| `POST /v1/document-jobs/:id/cancel` | Cờ bền vững/fencing, không giả cancel provider exactly-once |
| `DELETE /v1/document-jobs/:id` | Tombstone trước; deletion_pending đến khi cleanup có biên nhận |

Manifest version 1 theo mobile contract. Fingerprint SHA-256 của UTF-8 JSON theo thứ tự khóa: `version,clientRequestId,purpose,consentVersion,confirmed,referenceTime,timezone,files`; mỗi file: `fileId,mediaType,byteLength,sha256` rồi `pages` nếu có; pages: `start,end,total`. Không đưa `fingerprint` vào chính nội dung băm. Backend export `manifestFingerprint` cho fixture/server callers; không import backend vào bundle mobile.

Giới hạn tổng: 3 tệp, 25.000.000 bytes/tệp, 75.000.000 bytes/batch, 50 trang/PDF. Quota 5 file-job/ngày UTC và 1 batch pending/owner dùng chung thiết bị. Batch uploading giữ chỗ trước body; bỏ trước accepted hoàn quota, sau accepted không hoàn lượt đã tiêu thụ. Quota ngày trả reset đã biết; pending batch không đoán thời gian mở lại.

Phiên bản core này chỉ nhận UTF-8 `text/plain` (≤2 MiB và 50.000 ký tự/tệp), kiểm bytes/hash và lưu bằng GridFS trên Mongo volume hiện có. Raw PDF/ảnh và calendar-draft cloud vẫn bị từ chối trước upload; không giả đã kiểm chữ ký/trang PDF. API intake text hoạt động khi registry rỗng; app chưa có màn submit cloud production, status/deletion refs và API adapter là contract Tâm để ghép sau.

### Luồng chờ bộ xử lý

1. `POST` manifest hợp lệ: reserve nguyên batch, trả `uploading`, `accepted=false` và mã job. Gửi body thực qua `PUT` cho từng file; chưa upload đủ/đúng thì submit bị từ chối.
2. `POST :id/submit`: commit job/outbox trong Mongo. Có handler đúng loại thì `dispatch_pending`; chưa có thì `waiting_handler`, `accepted=true`, `progress=null`. `accepted` chỉ xác nhận đã nhận đầu vào và lưu tác vụ, không phải đang chạy hoặc thành công.
3. Job chờ nằm trong hàng đợi bền vững Mongo, **chưa có notification thực thi trên Redis**. Dispatcher kiểm metadata có giới hạn; sau khi handler được chủ feature đăng ký vào runtime chung, mới chuyển job còn hạn sang `lens-jobs`. Không tạo consumer riêng, không giả handler và không retry lỗi thiếu handler liên tục.
4. Hạn chờ tối đa 24 giờ tính từ lúc create (`deadline`/`expiresAt`), không gia hạn khi status/restart/recheck. Hết hạn chặn đọc/dispatch ngay; worker sweep dọn file và mở pending slot. Worker tắt thì dọn vật lý chậm đến khi worker chạy lại, không có cam kết xóa đúng từng giây.
5. Có thể hủy/xóa khi chưa có handler. Job mới có dấu xác nhận chưa từng chạy được dọn mà không chờ derived cleanup; job cũ thiếu dấu này vẫn giữ cách dọn thận trọng. Upload đang ghi vẫn phải ngừng trước khi báo `deleted`. Cancel/delete sau accepted không hoàn lượt ngày; pending slot được mở sau cleanup.

Ví dụ receipt sau submit khi chưa có handler: `{ state: 'waiting_handler', accepted: true, progress: null, deadline, expiresAt }`. Client lưu mã gốc, lookup khi mất response; không tự tạo job thứ hai. State mới thuộc contract cloud của Tâm, không sửa service/UI Chat/Tài liệu của Thanh.

Job/outbox Mongo là nguồn chuẩn, Redis chỉ giữ ID. Cùng `lens-jobs`, singleton và global concurrency 3; không cần Google OAuth để chạy cloud-only. Dispatch document backlog hữu hạn, xen Calendar bằng priority FIFO để không bị một nhóm chiếm vô hạn. Input batch xử lý từng file; không tách batch ngầm hoặc nhân quota. Lease/generation/deadline chặn commit muộn; bounded execution/cleanup và TTL kiểm trước đọc. Input dọn sau terminal, hạn input 24h; result ≤24h từ success và ≤48h từ create; metadata bình thường ≤30 ngày. Cleanup lỗi giữ marker/pending để đối soát, không báo đã xóa vật lý.

Account deletion fence cloud trong cùng transaction với xóa account; cleanup worker tiếp tục độc lập. API hiện trả phạm vi `current-auth-and-calendar-data`, không phải biên nhận đã xóa xong mọi derived cloud artifact. Hoàn tất job có completion outbox metadata; chưa nối sender FCM và không đổi failed/succeeded theo kết quả push.

## Điểm bàn giao cho nhóm

- **Thanh:** dùng các service/contract local đang có; root đã cấp SQLite theo owner/epoch và nhận `SelectedContent` sau review. Không tự gửi tài liệu khi chọn trang, không tự ghi Calendar. Muốn đưa lại panel picker/OCR vào màn chính cần thống nhất UI và nghiệm thu thiết bị, không suy từ test mock thành đã hoàn tất.
- **Phát:** cung cấp handler theo [DocumentJobHandler v1](../apps/backend/src/features/document-jobs/job-handler.contracts.ts), gồm `parse`, `run`, `parseResult`, `cleanup`. Không lấy owner/lease từ payload mobile; dùng context do runtime cấp và kiểm `assertCurrent()` tại các checkpoint/side effect. AI eligibility/hard token cap và sender FCM vẫn thuộc Phát, không nằm trong xác nhận hoàn thành tuần 2 của Tâm.
- **Tâm khi ghép handler thật ở tuần 3:** đăng ký tại composition root vào [DocumentJobHandlerRegistry](../apps/backend/src/features/document-jobs/job-handler.registry.ts), dùng worker `lens-jobs` hiện có; không tạo consumer/queue riêng cho RAG hoặc tài liệu. Kiểm tra [CloudJobsService](../apps/backend/src/features/document-jobs/cloud-jobs.service.ts) và bổ sung test result schema/cleanup trước khi bật capability.

Registry production hiện rỗng nên nhận text vào `waiting_handler`, không tạo kết quả mẫu; yêu cầu raw media/calendar-draft chưa hỗ trợ vẫn trả `JOB_UNAVAILABLE`. Khi ghép handler đúng loại vào worker chung, dispatcher tự lấy job còn hạn; handler phải sẵn sàng trong instance worker, không chỉ ở API. Runtime hiện đưa từng file vào handler dưới dạng `{ text, fileId }` và chỉ nhận output `{ kind: 'extracted-text', text }` có giới hạn; việc export handler `rag.index` chưa tự làm result schema RAG tương thích. Phải ghép schema/processor thật trước khi quảng bá RAG hay nhận raw PDF/ảnh.

Client cloud phải lưu `clientRequestId` và fingerprint trước khi gửi; mất response thì lookup đúng request cũ, không tạo ID mới để thử lại. UI chỉ báo accepted theo server snapshot và chỉ báo đã xóa khi state là `deleted`; `deletion_pending` không phải biên nhận xóa vật lý. Mobile adapter/refs hiện có nhưng panel trạng thái cloud không được mount trong UI gốc.

## Phần tiếp theo, không tính là đầu việc tuần 2 chưa làm

- Tuần 3 của Tâm: processor cloud thật, lease/retry/deadline/result hoàn chỉnh; kiểm thử restart, stale writer và retry tối đa 3 theo kế hoạch; ghép handler thật của Phát thay handler chỉ dùng trong test.
- Raw-media inspector, result schema RAG và luồng submit/review cloud production chưa được bật. Hiện chỉ có core verifier text và test handler; không gọi đây là OCR/AI cloud đã chạy thật.
- Theo dõi thêm khi hoàn thiện vận hành: retention lịch sử cloud refs local, backoff/cảnh báo cleanup. Raw input được dọn độc lập với derived handler; derived cleanup lỗi vẫn giữ pending, không báo đã xóa. TTL chặn đọc ngay nhưng dọn vật lý cần worker khỏe.

## Cách dùng và giới hạn còn lại

1. Build/cài development APK sau khi thêm dependency native; Metro refresh đơn thuần không thay APK.
2. Mở Chat để lưu câu hỏi local; gửi AI hiện báo đang chờ chủ Chat/provider hoàn tất tích hợp và không gửi nội dung ra ngoài.
3. Tài liệu hiện dùng form gốc để dán TXT/Markdown, xem/sửa nội dung. Picker/PDF/ảnh có mã glue được kiểm thử riêng nhưng không mount trong UI gốc theo yêu cầu người dùng. Không tự cloud fallback. Camera, persist picker selection qua restart và text-layer PDF không được tuyên bố hoàn tất ở lượt này.
4. Không còn capability gate Codex do lượt tích hợp tự thêm. Code AI gốc thuộc Phát được giữ nguyên; phải chốt capability/budget/eligibility với Phát và contract Chat với Thanh trước khi mount lại API. Không tự mount API thiếu điều kiện để giữ giao diện trông như hoạt động.
5. Tuần 3 ghép processor/handler thật của các chủ feature, retry/restart acceptance đầy đủ và RAG result schema. Chưa có số đo OCR chính xác/RAM/pin, live-provider proof, store approval hoặc VPS deployment từ bộ test này.

## Kiểm tra

Lượt bổ sung intake ngày 20/10/2026: sau khi Docker hoạt động lại, `npm run api:build && npm run api:test` đạt (exit 0, 264 tests/14 suites, 20:24–20:26 giờ Việt Nam), dùng Mongo replica set và Redis test cô lập. Bao gồm HTTP nhận text khi registry rỗng, khởi tạo lại app, handler đến sau, expiry/cancel/delete, lỗi Redis và chống hồi sinh job. `npm run mobile:check` đạt TypeScript và 758 tests (567 logic + 191 UI); `npm run rules:check && npm run dev:check` đạt 6 tests. Đây là kiểm thử local với dữ liệu tổng hợp, không phải nghiệm thu processor AI/OCR thật hoặc triển khai production. Những receipt ngày 19/10 bên dưới thuộc core trước thay đổi intake.

Chạy từ root repository:

```sh
npm run mobile:check
npm run api:build
npm run api:test
npm run rules:check
npm run dev:check
```

Backend tests cần Docker đang chạy. Runner tự tạo Mongo replica set thật và Redis container test cô lập, không dùng DB/queue cá nhân. Để chạy worker development, dùng profile hiện có: `docker compose --profile calendar up -d worker`. Tên profile giữ tương thích; không có consumer riêng cho document/RAG. Không sao chép secret/env thật vào tài liệu hoặc commit.

Kết quả đã quan sát ngày 19/10/2026 (không phải số dự kiến):

Sau hoàn tác phần feature ngoài phạm vi, đã chạy lại đầy đủ: mobile 757 tests, backend 252 tests/14 suites và quality/dev 6 tests đều exit 0. Backend ít hơn 3 test vì file test mới cho behavior AI bị hoàn tác đã được gỡ; test Chat gốc được giữ nguyên. Các số 255 ở bảng dưới là receipt trước hoàn tác, không phải số hiện tại.

| Gate | Kết quả |
| --- | --- |
| Mobile sau khi trả UI gốc | TypeScript đạt; 566 logic tests + 191 UI tests = 757, exit 0. |
| Backend sau thay đổi core cuối | Build đạt; 255 tests/15 suites, exit 0. |
| Quality/dev | 3 quality + 3 dev tests đạt, static store rules PASS; không phải store approval. |
| Android Studio | APK development đã cài; Chat và Tài liệu được quan sát trong Running Devices. Sau revision UI, form Tài liệu gốc đã hiện và các panel bổ sung không còn trên màn hình. |

Bộ test giữ lại: `apps/backend/test/cloud-jobs.spec.ts`, `apps/mobile/src/app/tests/`, `apps/mobile/src/features/document-jobs/tests/cloud-job-runtime.spec.ts`. File test mới `tam-week2-integration.spec.ts` kiểm tra các thay đổi AI đã được gỡ cùng phần hoàn tác; test Chat gốc của Thanh được trả baseline, không sửa để hợp thức hóa behavior khác. Test native-import mount component riêng, không mount lại nó vào tab Tài liệu để đạt test.

Tests bao gồm SQLite owner/epoch/write race/reopen, consent/local handoff và native glue với mock boundary; HTTP auth/cross-owner, streamed bytes/hash, reservation/idempotence/outbox, quota, tombstone/expiry/derived cleanup và ≥12 job hỗn hợp qua một consumer ≤3 active. Provider/native mocks không thay nghiệm thu OCR/AI thật. Hai màn hình đã được mở quan sát trong Running Devices của Android Studio; không tạo/sửa/xóa sự kiện Calendar hoặc gửi dữ liệu riêng tư/AI trong smoke.

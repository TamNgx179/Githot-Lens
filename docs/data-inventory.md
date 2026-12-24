# Data inventory ứng dụng Githot Lens

Tài liệu này mô tả các nhóm dữ liệu mà ứng dụng có thể thu thập, xử lý hoặc lưu trữ. Các mục được đánh dấu **Đã triển khai** phản ánh implementation hiện tại; các mục **Theo thiết kế** cần được xác nhận lại trước khi bật production.

Tài liệu này là đầu vào cho privacy policy, điều khoản sử dụng, deletion workflow và kiểm toán phát triển. Đây không phải là cam kết pháp lý cuối cùng.

Rà bổ sung 19/12/2026 cho 0.1.2/code3: nội dung policy EN/VI đóng gói và Markdown được sinh cùng nguồn; liên hệ **minhtam1792005@gmail.com** do chủ dự án cung cấp. Xem [policy/store pack](policies/store-submission.md) để đối chiếu khai báo và các mục cần xác nhận production. TTL là giới hạn trong mã, không phải bằng chứng backup/provider đã xóa. Không dùng quyết định chấp nhận rủi ro của nhóm thay quyền cung cấp dịch vụ từ provider.

Rà bổ sung 21/12/2026: [bảng bằng chứng](policies/review-2026-12-21.md) ghi kiểm HTTP public và các mục còn thiếu. OCR local không chứng minh SDK không phát sinh traffic chẩn đoán; không khai toàn app là không thu thập dữ liệu.

## 1) Bảng dữ liệu chính

| Nhóm dữ liệu | Ví dụ / trường dữ liệu | Nguồn | Nơi lưu và xử lý | Bên nhận / truy cập | Thời hạn lưu | Cách xóa | Trạng thái / ghi chú |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Tài khoản và hồ sơ | email chuẩn hóa, password hash, tên hiển thị, số điện thoại, địa chỉ, avatar, role, trạng thái | Người dùng đăng ký hoặc cập nhật hồ sơ | MongoDB `users`; avatar tùy chọn là thumbnail JPEG được re-encode bỏ EXIF/GPS trong trường `avatar` | Backend; admin theo role | Trong vòng đời tài khoản, trừ thời hạn bắt buộc theo pháp luật | Xóa hoặc vô hiệu hóa hồ sơ; xóa avatar và dữ liệu gắn với user | **Đã triển khai**. Password không lưu plaintext; password hash không được select mặc định |
| Access token | JWT chứa user/session claims | Backend phát hành khi đăng nhập hoặc refresh | Không lưu bền vững trên backend; mobile giữ access token trong bộ nhớ, refresh token ở SecureStore | Backend xác thực request | Theo access-token TTL | Hết hạn; revoke session/auth version làm token không còn hợp lệ | **Đã triển khai**. JWT không phải dữ liệu cần lưu trong Redis |
| Refresh token và session | refresh token, refresh hash, session id, family id, used hashes, auth version | Backend phát hành khi đăng nhập | MongoDB `auth_sessions`; client lưu refresh token trong secure storage nếu cần | Backend; thiết bị đã đăng nhập | Theo `expiresAt`; revoke khi logout, logout-all hoặc account deletion | Xóa/revoke session; xóa hoặc vô hiệu hóa refresh hash | **Đã triển khai**. Chỉ hash refresh token được lưu trong DB |
| Auth/OAuth tạm thời | email verification hash, password reset hash, OAuth state/nonce/code hash, native proof | Backend trong các flow xác thực | MongoDB các collection auth/OAuth tương ứng | Backend; provider xác thực khi cần | Từ vài phút đến 24 giờ tùy flow; có TTL | Đánh dấu consumed hoặc để TTL dọn vật lý | **Đã triển khai**. Không lưu raw token/state |
| Google identity | provider, Google subject, email/provider metadata | Người dùng đăng nhập hoặc liên kết Google | MongoDB identity record | Backend và Google identity provider | Trong thời gian liên kết tài khoản | Xóa identity link khi unlink hoặc xóa tài khoản Lens | **Đã triển khai**. Tách biệt với credential Calendar |
| Google Calendar credential | access token, refresh token, expiry, account email, calendar id, sync token | Người dùng cấp quyền Calendar | Credential được mã hóa trong MongoDB `calendar_connections`; token chỉ dùng ở backend | Backend worker; Google Calendar API | Trong thời gian liên kết; access token theo expiry | Revoke/xóa credential, dừng watch channel, xóa sync token/cache/job | **Đã triển khai**. Không đưa Google secret vào mobile |
| Dữ liệu lịch và cache | tiêu đề, thời gian, mô tả, event id, etag, calendar metadata, sync/view snapshot | Google Calendar hoặc Android Calendar Provider | MongoDB `calendar_cache`, `calendar_jobs`, `calendar_channels`; Android Calendar Provider nếu người dùng chọn lịch thiết bị | Backend worker, thiết bị người dùng, Google Calendar API | Calendar cache theo `expiresAt`, hiện thường 7 ngày; job thường tối đa 7 ngày; channel theo expiry của provider | Xóa event trên nguồn đã chọn khi người dùng yêu cầu; xóa cache/job/channel và dừng watch | **Đã triển khai một phần**. Không xóa Google account hoặc lịch hệ điều hành khi xóa Lens account |
| Chat history local | conversation, prompt, answer, draft, trạng thái turn, metadata owner | Người dùng trao đổi với AI | SQLite local trên thiết bị, owner-scoped | Thiết bị người dùng | Theo thao tác người dùng hoặc cleanup local | Xóa conversation hoặc xóa toàn bộ dữ liệu local của owner | **Đã triển khai**. Chat backend xử lý streaming stateless; không lưu prompt/answer sau request |
| Prompt và context gửi AI | prompt, context được người dùng chọn, RAG context | Người dùng chủ động gửi request và consent | Xử lý tạm thời tại backend và AI provider được cấu hình | AI provider, backend trong thời gian request | Không lưu bởi chat service; provider retention phải được xác nhận theo provider/configuration | Không tạo bản lưu server; hủy request khi có thể | **Đã triển khai**. Không gửi dữ liệu private nếu chưa có disclosure/consent phù hợp |
| Tài liệu local / OCR | file hoặc URI nguồn, page text, OCR text, checksum, selection, editor draft | Người dùng import file hoặc chụp ảnh | SQLite local; file tạm native có thể tồn tại trong quá trình xử lý | Thiết bị; OCR/PDF native module | Theo vòng đời tài liệu local và cleanup của app | Xóa record SQLite và file tạm/native source liên quan | **Đã triển khai**. Dữ liệu local được scope theo owner |
| Cloud document job | manifest, owner, consent version, file metadata, upload bytes, checkpoint, result, error, job state | Người dùng chọn cloud processing và đồng ý riêng | MongoDB `document_jobs`; GridFS `document_inputs.files/chunks`; Redis/BullMQ chỉ giữ queue reference | Backend worker và AI/document handler | Job expiry khoảng 24 giờ; metadata purge sau khoảng 30 ngày; completion record 30 ngày | Chuyển sang deletion pending, xóa GridFS files/chunks, result/checkpoint và cleanup record | **Đã triển khai**. TTL chỉ dọn vật lý sau khi cleanup xác nhận |
| OCR/RAG derived data | extracted text, chunks, checksum, embedding/vector, model, consent id, version | Cloud job hoặc người dùng chọn RAG | MongoDB `rag_indexes` khi persistence được bật; có memory store cho test/POC | Backend RAG/retriever và embedding provider | RAG index tối đa theo TTL cấu hình, hiện thiết kế tạm thời khoảng 24 giờ | Chặn đọc ngay khi hết hạn; xóa index theo owner/document/job | **Đã triển khai một phần**. Không có vector DB dài hạn riêng trong MVP |
| Push device | installation id, FCM registration token, session id, updatedAt, ngôn ngữ app, push enabled | Thiết bị đăng ký push | Embedded trong MongoDB `users.pushDevices`, tối đa 5 thiết bị | Backend và Firebase Cloud Messaging | Khi token stale, session hết hạn, user tắt push hoặc xóa tài khoản; worker chỉ dùng thiết bị còn mới | Pull device/token khỏi user; bỏ topic subscription nếu có | **Đã triển khai**. Token phải gắn với owner và session hợp lệ |
| AI report / feedback | excerpt người dùng chọn, note, reason, model, consent version, status | Người dùng báo cáo câu trả lời AI | MongoDB `ai_reports` | Admin/ops được phân quyền; audit chỉ lưu metadata triage | Theo `purgeAt` của report | TTL purge report; audit không lưu excerpt hoặc prompt | **Đã triển khai**. Không đưa nội dung report vào admin audit |
| Admin audit | action, actor id, target, before/after metadata, reason, timestamp | Admin/ops thực hiện triage, role/flag update | MongoDB `admin_audit` | Admin/ops có quyền | Hiện TTL khoảng 400 ngày | TTL purge theo timestamp | **Đã triển khai**. Không lưu prompt, excerpt, calendar data, token hoặc email trong audit |
| Metadata thiết bị do Lens quản lý | installation id, app version, SDK/device metadata tối thiểu | Mobile app | Backend nếu cần cho push/support; telemetry SDK xét ở dòng riêng | Backend, support theo quyền | Theo lifecycle thiết bị hoặc account | Xóa khi unregister device, revoke permission hoặc xóa account | **Đã triển khai một phần**. Thu thập tối thiểu, không coi device id là dữ liệu vô danh |
| Chẩn đoán SDK | thông tin thiết bị/app, mã cài đặt, latency, cấu hình/kích thước input/output, sự kiện và mã lỗi | ML Kit được đóng gói cho OCR; FCM/Firebase cần xét theo cấu hình | SDK/Google, tách khỏi SQLite và log backend Lens | Google theo SDK và cấu hình thực tế | Chưa xác nhận thời hạn của SDK/provider thực đóng gói | Chưa có bằng chứng xóa chẩn đoán SDK theo yêu cầu tài khoản Lens | **Cần xác minh trên artifact**. Native dùng ML Kit text-recognition 16.0.1; tài liệu disclosure mới nhất không chứng minh payload chính xác của bản này. Không khẳng định tắt push là tắt telemetry ML Kit |

## 2) Nơi lưu dữ liệu theo tầng

### Mobile client

- SQLite cho chat history, tài liệu local và cloud reference theo owner.
- Secure storage/keychain cho refresh token hoặc secret client-side nếu flow yêu cầu.
- Android Calendar Provider nếu người dùng chọn lịch trên thiết bị.
- File tạm native cho upload/OCR/PDF; phải cleanup khi job local kết thúc, hủy hoặc lỗi.

### Backend

- MongoDB cho account, auth session, OAuth state/identity, Calendar, document job, RAG index, report và audit.
- GridFS cho input bytes của cloud document job.
- Redis/BullMQ cho queue, lease, quota, backoff và dữ liệu tạm; không coi Redis là nơi lưu bền vững cho user data.
- Filesystem/object storage chỉ được coi là nguồn dữ liệu khi feature upload tương ứng được bật và có cleanup path.

### Dịch vụ ngoài

- Google OAuth và Google Calendar API.
- Firebase Cloud Messaging nếu FCM được bật.
- AI provider: GPT qua Codex (tài khoản ChatGPT của nhóm, chỉ server demo) cho chat, trả lời RAG và trích bản nháp lịch; Gemini API (Free) cho embedding RAG và dự phòng chat khi được bật và có consent. Groq không được cấu hình.

Khi gửi dữ liệu ra dịch vụ ngoài, phải ghi nhận provider, loại dữ liệu, mục đích, consent/disclosure và chính sách retention của provider.

## 3) Quy định thời hạn lưu

- Account/profile: trong vòng đời tài khoản; deletion request phải kích hoạt cleanup các dữ liệu gắn với owner.
- Access token: không lưu server; hết hạn theo JWT TTL.
- Refresh session: hết hạn theo `expiresAt`, revoke khi logout hoặc auth version thay đổi.
- Verification/reset/OAuth temporary records: kiểm tra expiry trực tiếp và để TTL dọn vật lý.
- Calendar cache: đọc phải kiểm tra `expiresAt`; cache hiện được tạo với thời hạn khoảng 7 ngày.
- Calendar jobs: TTL khoảng 7 ngày; không giữ payload nếu không còn cần cho recovery/audit.
- Cloud document job: deadline xử lý khoảng 15 phút, job expiry khoảng 24 giờ; dữ liệu vật lý được cleanup trước khi metadata purge khoảng 30 ngày.
- RAG index: dữ liệu tạm, hết hạn theo TTL index; không cho đọc lại chỉ vì MongoDB TTL chưa dọn vật lý.
- Chat local/document local: xóa theo thao tác người dùng, account deletion hoặc local cleanup policy; không tự động tuyên bố retention nếu chưa có scheduler cụ thể.
- AI prompt/answer: chat service không lưu server; retention của provider phải được xác nhận riêng.
- AI report: giữ đến `purgeAt` để triage rồi tự purge.
- Admin audit: hiện giữ khoảng 400 ngày; nếu policy thay đổi phải cập nhật cả code và tài liệu.

TTL chỉ là cơ chế cleanup vật lý. Authorization và quyền đọc phải luôn kiểm tra expiry, owner, generation và trạng thái trước khi trả dữ liệu.

## 4) Cách xóa dữ liệu

### Xóa tài khoản

- Xóa/revoke auth session, refresh hash, OAuth identity/grant và auth temporary records.
- Xóa user profile, push devices và avatar/storage binding nếu có.
- Xóa Calendar credential, sync token, cache, channel, job và dừng watch provider.
- Xóa cloud document job, GridFS input/chunks, result, checkpoint và RAG index theo owner.
- Xóa chat/document/cloud reference trong SQLite local của owner.
- Không tự động xóa Google account, Google Calendar account hoặc sự kiện lịch hệ điều hành nếu người dùng chưa yêu cầu thao tác đó.

### Xóa dữ liệu theo feature

- Calendar: xóa trên đúng nguồn lịch đã chọn khi người dùng xác nhận; sau đó cleanup cache, job, outbox và channel.
- Chat: xóa conversation local; không có chat history server để xóa trong flow stateless hiện tại.
- Document: xóa SQLite record, file tạm, cloud job, GridFS files/chunks và derived OCR/RAG index.
- RAG: chặn đọc ngay khi expired/deleted; xóa theo owner, document, version hoặc job writer.
- Push: xóa installation/token và bỏ subscription nếu feature có topic subscription.
- Report: xóa theo TTL; admin audit chỉ được giữ metadata cần thiết theo retention policy.

Deletion phải có owner check, idempotency, trạng thái pending/completed và test cleanup. Không coi việc một API `DELETE` trả 200 là bằng chứng mọi dữ liệu downstream đã bị xóa xong.

## 5) Rủi ro và yêu cầu bắt buộc

- Không lưu password, access token, refresh token, API key hoặc secret dưới dạng plaintext.
- Không commit secret vào Git.
- Không đưa secret vào `EXPO_PUBLIC_*` hoặc mobile bundle.
- File `.env` local chỉ được dùng khi đã gitignore và không chứa secret production; production phải dùng environment secret hoặc secret manager.
- Không log token, password, prompt private, calendar content, OCR text, embedding hoặc dữ liệu nhạy cảm.
- Google Calendar credential phải được mã hóa server-side và không được gửi xuống mobile.
- AI/RAG chỉ được gửi dữ liệu sau disclosure/consent đúng với từng mục đích; consent phải gắn với request, owner, document/version và provider/model khi cần.
- Provider retention, cross-border processing và subprocessor phải được kiểm tra trước khi publish privacy policy.
- Admin audit không được lưu prompt, excerpt, calendar content, email hoặc token nếu không thật sự cần cho audit.
- TTL không thay thế authorization; mọi request đọc dữ liệu phải kiểm tra owner và expiry trực tiếp.

## 6) Metadata quản trị cần có cho mỗi loại dữ liệu

Trước production, mỗi dòng inventory cần xác nhận thêm:

- Owner/controller và team chịu trách nhiệm.
- Mục đích xử lý và cơ sở consent/legal basis.
- Phân loại dữ liệu: public, internal, personal, sensitive hoặc secret.
- Collection/table/bucket/key prefix chính xác.
- Provider, vị trí xử lý và khả năng xử lý xuyên biên giới.
- Retention trigger cụ thể: account deletion, TTL, expiry, user action hoặc legal hold.
- Người có quyền đọc và cơ chế audit.
- Test hoặc evidence chứng minh deletion đã hoạt động.
- Trạng thái: đã triển khai, triển khai một phần hoặc theo thiết kế.

## 7) Kiểm tra xác nhận trước production

- Mỗi loại dữ liệu có owner, mục đích và classification rõ ràng.
- Tất cả nơi lưu thực tế đã được đối chiếu với schema/collection/table/bucket.
- Retention trong tài liệu khớp với TTL và cleanup code.
- Account deletion có test cho MongoDB, GridFS, RAG, Calendar, push và SQLite local.
- Consent được lưu hoặc truyền cùng request với đủ owner/document/version/provider context.
- Không có secret hoặc dữ liệu nhạy cảm trong log, Git, build artifact hoặc chat công khai.
- Provider policy, privacy policy và data inventory không mâu thuẫn nhau.

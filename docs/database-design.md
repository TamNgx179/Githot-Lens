# Thiết kế dữ liệu — Githot Lens

## Hồ sơ và thiết bị push — 09/10/2026

Users bổ sung displayName (80), phone (24), address (240), avatar JPEG chuẩn hóa ≤256×256/input ≤128 KiB và pushEnabled mặc định false. Optional fields xóa được; email/roles/status/authVersion không nằm PATCH DTO. Data URI MongoDB chỉ cho thumbnail nhỏ, không ảnh chat/PDF; JSON request giới hạn 256 KiB, không object storage/DB server thứ hai.

pushDevices embedded/select:false gồm installationId, FCM token, sessionId, updatedAt; tối đa 5/user bằng pipeline atomic. Unique partial index pushDevices.token khi field tồn tại; account mới gỡ binding cũ. Sender kiểm active session/authVersion/expiry và last-seen ≤30 ngày; quá hạn không gửi, chưa có TTL purge token nền. Invalid token bị pull. Unique race fail an toàn và foreground đăng ký lại; không trả/log token. Xóa Users trong transaction xóa luôn avatar/devices. Tâm sở hữu schema Users; Thanh dùng contract thiết bị, không sửa schema chung. SQLite mới chỉ chứa theme/ngôn ngữ thiết bị, không PII/token.


Ngày 06/10/2026 · Auth đã đăng ký model/index và kiểm transaction trên MongoDB replica set tạm; job/flags/storage vẫn thiết kế mục tiêu, chưa DB production. Xem [spec](product-spec.md), [kiến trúc](architecture.md) và [CD/rollback](product-spec.md#cd-va-rollback-tren-vps).

## Vì sao có SQLite và MongoDB?

Đây là hai kho ở hai môi trường, không phải lưu hai bản toàn bộ dữ liệu. SQLite phục vụ trải nghiệm local/offline trên điện thoại; MongoDB phục vụ nghiệp vụ server tồn tại khi app đóng. Không có cơ chế tự đồng bộ SQLite ↔ MongoDB. App gọi API NestJS; không nhận MongoDB URI, Redis credential hoặc quyền đọc volume server.

| Kho | Dữ liệu | Nguồn chuẩn / trách nhiệm |
| --- | --- | --- |
| SQLite trên điện thoại | Hội thoại/tin nhắn, tham chiếu tệp, trang/checkpoint local, bản nháp, journal lịch, AI chưa gửi, mã job và xóa chờ gửi | Nguồn chuẩn cho dữ liệu local; xóa/cài lại có thể mất dữ liệu, không hứa khôi phục từ server |
| Tệp riêng trên điện thoại | Ảnh/PDF, dữ liệu render/OCR local | SQLite chỉ giữ tham chiếu; dọn orphan và kiểm backup OS |
| SecureStore | Refresh credential nhỏ của user/session và installation | Không chứa PDF/kết quả lớn; không dùng hardware serial làm danh tính |
| Lịch hệ điều hành | Sự kiện và cơ chế đồng bộ tài khoản | Không sao chép toàn bộ lịch sang DB Lens; không giao dịch chung với SQLite |
| MongoDB phía server | Security metadata, quota/reservation, jobs/outbox/lease/tombstone, báo cáo tối thiểu, admin/flags/audit/deploy metadata | Nguồn chuẩn cho job và cấu hình quản trị; không lưu toàn bộ chat/ảnh/PDF |
| Redis/BullMQ | JobId/runVersion/step, queue state/lock | Kênh chuyển công việc; không là kho chuẩn duy nhất, không raw content/secret |
| Volume tệp riêng trên VPS | Input/checkpoint/result cloud tạm | Ngoài web root, API kiểm owner/TTL; không S3/MinIO/object storage; không mount vào admin UI |

## SQLite trên máy

| Nhóm bảng dự kiến | Khóa / quy tắc |
| --- | --- |
| Conversations, Messages | UUID, FK theo hội thoại; ghi nội dung và trạng thái trước gửi; phân trang lịch sử |
| Attachments, Pages | conversationId/messageId + fileRef; checksum/loại/kích thước/trang; không nhét binary vào bảng |
| Drafts, OperationJournal | draftId + revision + operationId; ghi trạng thái trước native I/O; unknown cần đối chiếu, không tự ghi lại |
| AiRequests | requestId, generation, consentVersion, expiresAt; foreground claim tuần tự, retry hữu hạn |
| CloudJobRefs, CloudResultImports | clientRequestId/jobId; unique (jobId, resultVersion) chống nhập kết quả hai lần |
| PendingRemoteDeletions | jobId, trạng thái gửi, credential/receipt tối thiểu; không nội dung, ưu tiên gửi trước job mới |

Migration local có phiên bản và giao dịch; kiểm FK, chống hai runner ghi đồng thời, đầy đĩa và nâng từ phiên bản cũ. Lỗi migration không tự reset DB. Private directory không đồng nghĩa mã hóa đầu cuối; backup/credential phải thử trên thiết bị thật.

## MongoDB phía server

Baseline mục tiêu: MongoDB với driver/Mongoose tương thích NestJS, phiên bản chọn khi scaffold. Replica set bắt buộc cho transaction nhiều document. Một node trên VPS cho POC không là HA; production cần đánh giá write concern, volume, backup/restore và rủi ro host.

| Collection dự kiến | Trường chính / index / giới hạn |
| --- | --- |
| Installations, IntegrityChallenges | installationId giả danh, status, credential metadata/challenge expiry; unique installationId; không in proof/secret vào log |
| QuotaReservations | owner, period, jobId, reserved/settled; unique jobId và bucket owner-period; atomic reservation chống submit đồng thời |
| DocumentJobs | jobId, owner, clientRequestId, fingerprint, state, consentVersion, generation, fileRefs/checksum, deadline, expiresAt, runVersion/lease, resultVersion; unique jobId và (owner, clientRequestId); index state-deadline/lease |
| JobOutbox | eventId, jobId, queueJobId, publish state/attempts/nextAttemptAt; unique eventId; index state-nextAttemptAt; không payload nội dung |
| DeletionReceipts | owner, jobId, generation, tombstone, cleanup state/expiry; unique owner-jobId; chặn kết quả muộn |
| ContentReports | Chỉ phần người dùng chủ động gửi báo cáo, lý do và trạng thái; không tự thu cả lịch sử; giới hạn riêng theo privacy policy |
| Users, AdminSessions | User identity dùng chung nền Auth của Tâm; session/audience quản trị và MFA tách mobile, quyền admin server cấp; không tự tạo hệ password thứ hai |
| FeatureFlags | key/environment, enabled, revision, updatedBy/At, reason, schema version; unique (environment, key); không mã động hoặc secret |
| AdminAuditEvents | actor, action, target, before/after metadata đã lọc, reason, requestId, outcome; index thời gian/actor; không raw job/chat/file |
| Deployments, ReleaseCatalog | releaseId, commit SHA, image digest, previous release, schema/queue compatibility, status/health, timestamps, operator/reason; unique releaseId; image catalog phải đối chiếu Docker thực tế |

Quota chung có nguy cơ tranh chấp ghi: reservation và Job + Outbox trong cùng transaction, cập nhật counter bằng điều kiện/atomic operation; retry transaction lỗi tạm có giới hạn. Không chỉ query rồi insert để chống trùng. Unique index là rào cuối; migration index phát hiện dữ liệu trùng, không âm thầm xóa.

Không TTL-xóa FeatureFlags/current release catalog. AdminAuditEvents đề xuất giữ 90 ngày; sessions hết hạn bị chặn ngay, TTL chỉ dọn nền. Metadata job/tombstone tối thiểu ≤30 ngày theo spec; báo cáo nội dung có thời hạn riêng được công bố trước phát hành. Không tuyên bố mọi server metadata cùng một TTL.

## Giao dịch, filesystem và phục hồi

1. Input ghi tệp tạm → kiểm MIME/size/checksum → flush phù hợp → rename nguyên tử trong cùng filesystem → đánh dấu upload hoàn chỉnh. Client không chọn đường dẫn; chặn traversal/symlink.
2. Submit ghi Job accepted + Outbox + quota reservation trong transaction, commit rồi mới trả 202. Redis chưa publish vẫn là dispatch_pending.
3. Dispatcher publish mã ổn định; worker conditional claim lease/runVersion. Reconciliation kiểm DB/queue, không chạy lại terminal job.
4. Worker ghi result tạm/kiểm schema/checksum → đóng/rename tệp → conditional commit succeeded theo lease/generation/deadline/tombstone. DB và filesystem không có transaction chung: cần dọn tệp orphan; không succeeded trước tệp sẵn sàng.
5. Result endpoint kiểm owner/state/TTL trước đọc. App nhập SQLite trong transaction và unique import; draft lịch vẫn xác nhận native.
6. Delete khóa đọc/ghi bằng tombstone trước; cleanup xóa volume/provider file; sau đó ghi receipt, mới cho metadata tới purgeAt. TTL MongoDB không xóa filesystem và không bảo đảm dọn đúng từng giây.

## Mất dữ liệu và backup

Redis restart có thể đối chiếu/re-publish từ MongoDB khi job còn hợp lệ; volume mất thì trạng thái DB không tạo lại được input/result, phải báo lỗi rõ và không tự gọi AI tính phí lại. Cả DB/volume hỏng thì không hứa job còn. Backup metadata có mã hóa/ACL/thời hạn, không backup raw content dài hạn; restore phải chạy cleanup/expiry/tombstone trước mở traffic để không hồi sinh dữ liệu đã xóa. Backup Redis/DB chứa credential/admin metadata phải được bảo vệ riêng.

## DB khi rollback image

Rollback không restore DB/Redis/volume về quá khứ. Dùng expand → chuyển đổi/backfill hữu hạn → contract ở release sau, giữ tương thích trong cửa sổ 5 release. Mỗi release khai báo DB schema range, queue/result/flag schema version. Image ngoài range bị chặn dù còn trên server. Không chạy down migration tự động khi CD fail; migration phá hủy phải có duyệt và phương án phục hồi riêng.

## Kiểm thử bắt buộc

SQLite migration/FK/disk full/import trùng; MongoDB transaction abort/duplicate index/concurrent quota; mất response; Redis/worker restart; mount sai/volume mất/permission/disk full; DB có ref nhưng thiếu tệp; TTL cleanup trễ; delete/restore không hồi sinh; flag revision conflict; admin sai role; rollback image cũ đọc được schema mới. Không chỉ mock để chứng minh transaction hoặc mount thật.

Nguồn: [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/), [điều kiện deployment](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/), [TTL](https://www.mongodb.com/docs/manual/core/index-ttl/), [SQLite trong Expo](https://docs.expo.dev/versions/latest/sdk/sqlite/). Đây là mô hình đề xuất, chưa có số liệu production.

## Tài khoản và ranh giới owner cập nhật

Tâm sở hữu users/auth/oauth/rbac/sessions/mail token, flags/audit/AdminSessions và JobMetadata/Outbox/lease/quota schema; Thanh sở hữu chat/document SQLite tables và schema tài liệu, gọi JobRuntime qua contract thay vì sửa schema runtime; Phát sở hữu calendar/reminder/journal/báo cáo nội dung và deploy catalog/journal schema. Mỗi người tự làm index/migration/tests phần mình, không sửa collection của người khác. Users: normalizedEmail unique, passwordHash select:false, status/emailVerified/authVersion, roles mặc định user. OAuthIdentities: unique(provider, subject), userId; không Google Calendar token. AuthSession hiện có userId/client(mobile|web)/authVersion/refreshHash/familyId/version/usedHashes/revokedAt/expiresAt; installation metadata là mục tiêu bổ sung, không giả đã có. Hash/history select:false; tối đa 2000 rotations/session và expiry 30 ngày tuyệt đối, TTL cleanup. Verification/reset token hash+consumedAt+expiry; verification lưu pendingPasswordHash gắn lần register để chống pre-registration takeover. Không lưu raw token/password.

AuthPersistenceModule đăng ký các model; startup yêu cầu replica set/mongos và createIndexes (không drop/syncIndexes). Duplicate dữ liệu cũ làm startup fail để xử lý có kiểm soát. Register mới tạo user active/emailVerified=false và session chung transaction, không tạo verification/mail; duplicate 409, lỗi session rollback user. Verification/pendingPasswordHash chỉ còn dữ liệu legacy, không tự kích hoạt pending cũ. Verify/reset/change/logout-all/delete dùng transaction; session issue write-fence authVersion chống password-reset/login race; refresh dùng atomic compare-and-swap, giữ hash cũ để phát hiện reuse. Access guard kiểm user/status/authVersion/session mỗi request, không bắt emailVerified=true để đăng nhập account active; role đọc DB không tin JWT role client. TTL không thay kiểm expiry/revoked/consumed trong query. DELETE dữ liệu auth có re-auth và transaction; cleanup job/file tương lai chưa triển khai.

Ngày 08/10 chuyển UI sang native Google; browser OAuth còn compatibility code: OAuthAttempts có stateHash unique/select:false, nonceHash select:false, challenge app, purpose, userId/authVersion cho link/reauth, consumedAt, expiresAt (10 phút, TTL). OAuthGrants có codeHash unique/select:false, challenge, purpose login/link/reauth/proof, userId/authVersion, consumedAt, expiresAt (handoff 60 giây, proof 2 phút, TTL); subject/email phục vụ link/reauth select:false. Không lưu raw state/nonce/code/verifier/Google tokens. Query atomic kiểm expiry và consumed; TTL không phải cơ chế authorization. Sai verifier không consume grant; race exchange chỉ một thắng. OAuthIdentity thêm unique(userId, provider): mỗi user tối đa một Google identity, race link trả conflict; createIndexes fail nếu dữ liệu cũ trùng, không tự xóa. Link kiểm lại phiên/owner/version; proof consume cùng transaction đổi mật khẩu/xóa account, không dùng cho user khác. DELETE cleanup cả attempts/grants.

Job owner=userId server lấy từ session, không body; metadata installationId để integrity/rate limit. Login lại cùng user có thể list jobs chưa hết hạn, không có history sync. SQLite/file partition userId và generation khi switch/logout. Collection user/profile giữ tới account deletion; token/session theo TTL riêng; job input/result vẫn giữ hạn ngắn cũ. Thực hiện link identity/session rotation/delete account trong transaction và test race. Xem auth/store cases trong [spec](product-spec.md#tai-khoan-xac-thuc-va-phan-quyen).

NativeGoogleService tái sử dụng OAuthAttempts: stateHash = hash challengeId; nonceHash là giá trị SHA-256 nonce BE gửi SDK và phải khớp nonce claim, không Google token. Challenge = native:<sessionId> hoặc native:login, purpose login/link/reauth, TTL 5 phút. Complete filter đồng thời expiry/consumed/owner/session/version; atomic claim trước Google verification, thất bại phải xin mới, TTL không thay kiểm quyền. Native login không tạo handoff grant; native reauth tạo OAuthGrants purpose proof TTL 2 phút. Mã đã consume/replay/đúng user nhưng khác phiên bị từ chối. Không thêm collection riêng; không đổi index cũ.

# Bàn giao Week 6 của Tâm

Cập nhật19/11/2026. Nhánh tích hợp: feat/tam-week6. Tài liệu chung cho các phần UI Clay và nhiệm vụ tuần6 của Tâm; không phải xác nhận đã deploy hay đủ điều kiện phát hành Play.

## Tình trạng tổng thể

Phân công gốc trong implementation-plan.md: Tâm phụ trách Auth/account deletion, Calendar/job ownership, singleton qua deploy, ký app và RAG fencing/revoke. Đối chiếu theo code và kết quả kiểm thử; không coi test provider giả lập là Google/FCM thật.

| Phần | Kết quả | Còn cần |
| --- | --- | --- |
| Part1–2 và Chat mobile | Shared Clay/component, luồng chat/sidebar/project/composer đã ghép trên week6 | Hồi quy các luồng chính trên APK cuối, không thiết kế lại từ đầu |
| Part3 | Documents/inbox/ownership và UI xử lý tài liệu đã ghép | FCM thật sau cấu hình tương thích |
| Part4 | Sửa bàn phím/form, Calendar/Profile; APK đã build/cài và kiểm trước đó | Giữ nguyên khi nghiệm thu cuối |
| Part5 | Durable account cleanup, owner fences, local Calendar metadata erasure; xóa qua phiên Lens + popup xác nhận, không nhập mật khẩu theo yêu cầu19/11 | Google cleanup thật, URL nhận yêu cầu xóa ngoài app, quan sát popup mới trên Android sau lỗi kết nối |
| Part6 | Chưa thực hiện; là phần cuối dự kiến của Tâm | Checklist đóng tuần bên dưới phải có kết quả thật hoặc trạng thái phụ thuộc rõ ràng |

Part5:248 backend tests trên Mongo replica set/Redis riêng;812 service mobile và377 UI tests; TypeScript/backend build/static rules đạt. Kotlin compile và QA APK build đạt. Ca native xóa tài khoản QA đã đo0 hàng SQLite của owner, xóa đúng journal owner và giữ journal owner khác. Ca đó chạy trước khi bỏ ô mật khẩu; UI/backend tự động đã kiểm lại sau thay đổi, nhưng chưa quan sát popup mới trên Android vì đăng ký QA lỗi kết nối. Bản QA đã gỡ, font/bàn phím máy ảo đã trả về như cũ.

## Part6: checklist đóng phần việc của Tâm

Part6 là một đợt khép nghiệm thu/release, gồm các sửa bổ sung cần thiết nếu test phát hiện lỗi. Không chỉ build thêm APK rồi coi là xong.

| Gate | Việc phải hoàn tất | Chủ trì/phối hợp | Điều kiện đóng |
| --- | --- | --- | --- |
| W6-T1 | Rà lại Auth/Calendar/job/RAG ownership trên revision cuối; kiểm phiên cũ, đổi owner, hủy/xóa khi đang chạy và kết quả đến trễ | Tâm | Regression tương ứng xanh, không đọc/ghi owner khác hoặc hồi sinh dữ liệu |
| W6-T2 | Google account deletion/watch stop/application grant cleanup và reconnect bằng tài khoản bỏ được | Tâm, Phát hỗ trợ môi trường | Ghi revision và kết quả provider thật; không xóa Google/OS events; pending/attention không báo thành công giả |
| W6-T3 | Chốt dữ liệu legacy chưa có chỉ mục owner, snapshot mồ côi cũ, marker tối thiểu và cleanup attention | Tâm, Nam/Phát về retention | Phương án migration/retention có căn cứ và kiểm thử; xử lý/manual recovery có hướng dẫn thật. Không coi việc ghi chú ngoại lệ là đã xóa sạch |
| W6-T4 | URL/luồng yêu cầu xóa ngoài app | Nam/Phát cung cấp/đối chiếu kênh; Tâm tích hợp và kiểm cùng lifecycle | URL nhận yêu cầu thật, kiểm danh tính/owner, biên nhận và cleanup được nghiệm thu; một file policy/handoff không thay kênh hoạt động |
| W6-T5 | Singleton qua deploy/restart/rollback trong khi có tác vụ | Tâm, Phát vận hành | API/worker SHA đúng; chỉ một consumer giữ lease; tổng tối đa3 tác vụ; owner cũ không publish; không mất/trùng kết quả. Tận dụng rollback drill đã có |
| W6-T6 | Signing/release config, package/version và AAB đã ký | Tâm; Phát kiểm SDK/16KB/dependencies | Artifact release thật, không khóa debug; manifest/checksum/version và kiểm chữ ký; không đọc/commit keystore/mật khẩu/credential |
| W6-T7 | Smoke luồng tài liệu qua AI thật tới form; Google mất response và đối soát; lịch máy/Google, nhắc lịch, webhook hội tụ, export và disconnect | Tâm | Cùng bản API/worker/APK, mẫu tổng hợp, kết quả lưu đúng nguồn không trùng; webhook kiểm thay đổi trên Calendar và Lens |
| W6-T8 | FCM ngoài app, inbox/badge/read/deep link và logout/đổi owner | Phát cấu hình sender; Tâm kiểm wiring/UI | Job mới gửi thật; thấy trên notification shade khi app nền, mở đúng mục và giảm số chưa đọc một lần; tách khỏi thông báo của app Calendar |
| W6-T9 | Android UI cuối, gồm popup xóa không mật khẩu | Tâm | Kiểm đúng APK, tiếng Việt/Anh, font130%, bàn phím và hủy/xác nhận, không mất field/nhảy khung |
| W6-T10 | Hồ sơ nghiệm thu và bàn giao | Tâm, Nam/Phát đối chiếu phần của mình | Ghi CI/commit/revision/artifact, kết quả và hạn chế; cập nhật chính file này. Không đổi readiness sang đạt khi thiếu proof |

Chỉ kết luận **tuần6 của Tâm hoàn tất** khi các gate thuộc Tâm đủ bằng chứng và các phụ thuộc chung đã có kết quả được bàn giao/đối chiếu. Nếu credential signing, cấu hình VPS/Firebase hoặc URL xóa chưa được cung cấp thì ghi pending, không tự coi là xong. Theo scope hiện biết, chưa cần Part7; nếu Part6 lộ lỗi lớn mới thì báo và cập nhật scope. Chiến dịch đo nghiệm thu tuần7 của cả nhóm vẫn là tuần7, không nhập nhằng với tuần6 của Tâm.

Không thay phần việc độc lập của Thanh (document/chat safety/accessibility), Phát (MFA/CSRF/audit, hạ tầng/release checks) và Nam (policy/Data safety) bằng việc Tâm có test xanh.

## Hợp đồng xóa tài khoản và inventory
### Product behavior
Confirmed account deletion immediately invalidates Lens access. Every account uses its valid Lens session and explicit confirmation without entering a password, per the user's19/11 request. Password changes retain their existing password verification. Explicit legacy proofs are validated when supplied. DELETE /v1/users/me preserves its legacy ok/deletedScope fields and adds cleanup {id,state:pending}. Pending means server cleanup has been admitted durably, not that every physical copy or Google permission is already erased.

The existing Profile confirmation and backup Auth action use the same account action. New pending feedback distinguishes account removal from related-data cleanup. A local-cleanup failure remains distinct from a failed DELETE. A late acknowledgement never signs out a newer owner.

### Ownership inventory

| Store | Owner / cleanup | Retention or outcome |
| --- | --- | --- |
| users and embedded push bindings/avatar/profile | Auth deletion transaction | User removed; old sessions cannot send/read |
| auth sessions, reset/verification tokens, OAuth identities/grants/attempts | userId in same transaction | Removed; server decides proof requirement |
| calendar connections/cache/jobs/attempts/channels | userId in same transaction | Active data removed; old generations/jobs cannot publish |
| account_cleanup_payloads | Encrypted old credentials + minimum channel binding; not in Redis or receipt | TTL24h, excluded from processing at expiry; Mongo TTL physical deletion is asynchronous; removed earlier after terminal handling |
| account_cleanup | ownerId, opaque operation id, state/code/timestamps only | Pending physical cleanup retained until verified; finished/attention metadata30days, no credentials/content |
| calendar_grant_cleanup | Verified hashed primary-calendar identity + receipt ids/version | Transaction fence for new authorization versus old revoke; short propagation grace; TTL metadata, no raw email/token |
| document_jobs | ownerId; transaction changes generation, removes result/checksum and prevents metadata TTL before cleanup | Cloud sweeper waits for uploads/leases, cleans input and handler artifacts; receipt completes physical phase only afterwards |
| document_inputs GridFS files/chunks | metadata ownerId/jobId and persisted upload tickets | Existing sweeper plus orphan file cleanup after writers finish; no fake complete while active |
| rag_indexes | ownerId removed transactionally; handlers remain fenced | Existing RAG generation/lease checks and cleanup tests apply |
| document_job_completions and ai_reports | ownerId removed transactionally | No later result-ready inbox publication for a deleted owner |
| document_job_quotas | ownerId | Removed after physical cleanup; never discard writer/handler ownership metadata early |
| Local chats/messages/projects/documents/pages/cloud references | SQLite owner_id | Runtime stops work, erases owner rows, retains lens_local_cleanup retry marker until external metadata cleanup succeeds |
| Local Calendar source/selection/operation | Owner-specific SecureStore keys | Serial owner write lane prevents delayed write resurrection; no OS event deletion |
| Device create-batch snapshots | Encoded-owner pointer, chunks, bounded revision inventory | Inventory written before chunk creation; interrupted/unpublished revisions erasable; retry keeps pointer/index until all known chunks removed |
| Android journal | New entries indexed by owner hash, plus known legacy request ids | Native owner fence + shared mutation/cleanup lock; never clears another owner's journal or actual provider events |
| Minimal local deletion fences | Owner-scoped anti-replay marker, not document/event content | Preserves deletion against stale local callbacks; retained as local security metadata until app data is removed; include this exception in privacy review |
| Existing Redis budgets/health/queue records | Existing hashed ids/counters/id-only queue entries | Existing finite TTL/queue retention, no document/token payload; do not reset shared budgets as a deletion workaround |
| Backups, provider retention and operational logs | Phát/Nam operational responsibility | Must verify restore filtering/retention/cleanup policy on actual deployment; not proven by a DB test |

### Google cleanup safety
Only the explicitly deleted Lens account's known channel ids/resource ids are stopped. Then the worker attempts to revoke retained Google application grants, which can affect every scope/client in that Google project. It never deletes Google/OS events or removes the Google account from Android. Ordinary Calendar disconnect keeps its existing manual permission-removal contract.

New Calendar authorization and deletion admission write the same hashed-grant fence in Mongo transactions. A new exchange cannot publish during an old revoke. If another active Lens owner already uses the grant, automatic revoke is skipped with an attention receipt; that other owner's data/grant is preserved. Unknown legacy identities also require attention/manual removal instead of guessing. A short post-operation grace is conservative; only live Google evidence can verify propagation behavior.

Failures use bounded backoff/Retry-After and deadlines. Interrupted or unconfirmed provider effects are not reported as confirmed. Admin status exposes only pending/attention counts. Operators must investigate attention; deleting a receipt is not a cleanup action.

### Legacy storage limitation
Old Android journal entries have no reverse owner index; failed historical snapshot writes may have chunks that were never indexed. Clear known owner references and newly indexed entries without blanket-erasing another owner. Unattributed legacy recovery metadata is a migration/privacy exception requiring explicit review; existing journal housekeeping is not proof of background erasure while the app is closed. Do not mark universal erasure/store readiness based on the new-index tests alone.

### External deletion and live handoff
The reviewed branch does not contain a verified public receiving URL/contact for outside-app deletion. Nam/Phát should identify any channel already deployed, or provision one, and supply its verification/receipt/retention contract. Do not invent a contact or count a static policy as a working request channel. Preserve a store gate until the actual channel and disposable-account request are checked.

Part6 must deploy the reviewed API/worker revision, verify singleton/drain/restart/rollback, run disposable Google revoke/cleanup acceptance and inspect signed release artifacts. Automated provider fixtures are deterministic tests only. Never delete the user's real account to test deletion.

## FCM: cấu hình, bàn giao và tự kiểm

### Hiện đã có gì?
Phát đã triển khai worker gửi kết quả sẵn sàng, thử lại hữu hạn, chống trùng và loại thiết bị/phiên hết hiệu lực. Tâm đã nối màn inbox, số chưa đọc và thao tác đọc trên nhánh tuần6.

Ghi nhận trong docs/week5-phat.md ngày16/11/2026 là FCM_ENABLED=false trên VPS. Đây không phải xác nhận cấu hình hôm nay. Không đọc hoặc gửi file env, token thiết bị, service-account hay khóa trong chat/Git để kiểm việc này.

### Nhắn Phát
> Kiểm giúp luồng FCM thật trên môi trường thử/VPS: API và worker cùng revision tương thích APK; có các route GET /v1/notifications/inbox và POST đánh dấu đã đọc. Cấp ADC cho tiến trình worker bằng cấu hình riêng, đúng Firebase project và quyền gửi FCM; bật FCM_ENABLED=true ở cả API và worker, bật cờ jobReadyPush, rồi restart/redeploy. Xác nhận APK có cấu hình Firebase cùng project/package; nếu chưa có thì cần build/cài lại. Sau đó tạo một job mới và kiểm push outcome mà không in token/nội dung tài liệu. Những job bị skipped khi đang tắt sẽ không được gửi lại.

Biến env bật không tự cấp ADC hoặc cấu hình Firebase cho APK. Đăng ký thiết bị trả enabled:true chỉ phản ánh cờ env; vẫn phải gửi thật để xác nhận credentials/sender.

### Đăng ký thiết bị là gì?
Trong Hồ sơ, bật Thông báo đẩy và cấp quyền Android. App tự tạo mã cài đặt, lấy FCM token từ thiết bị, rồi gọi POST /v1/notifications/devices bằng phiên Lens hiện tại. Backend gắn thiết bị với đúng tài khoản và phiên. Người dùng không tự nhập/copy token.

App làm mới đăng ký khi mở lại/đổi token cho người đã bật thông báo và còn quyền. Khi server báo chưa cấu hình ở lần bật, app không bật giả: cần bật lại sau khi server đã sẵn sàng. Đăng xuất/đổi tài khoản phải tháo ràng buộc của phiên cũ.

### Người dùng tự tạo mẫu để test được
1. Sau khi cấu hình xong, mở APK đúng bản. Hồ sơ -> Thông báo đẩy -> bật và cho phép. Nếu đã chặn quyền, mở cài đặt Android của Lens để cho phép rồi quay lại Lens.
2. Tạo tệp FCM-Lens-QA.txt với nội dung giả, ví dụ: Họp nhóm thử nghiệm Lens ngày25/11/2026 từ09:00 đến10:00.
3. Nhập tệp vào Lens rồi dùng chức năng tạo bản nháp lịch bằng AI trên server. Chỉ OCR/import trên máy hoặc chat thông thường không phải trigger FCM hiện tại.
4. Khi job đã được server tiếp nhận/đang xử lý, bấm Home đưa Lens xuống nền; không force-stop. Đợi thông báo kết quả sẵn sàng trên thanh thông báo Android.
5. Chạm thông báo: Lens phải mở đúng kết quả hoặc giải thích trạng thái nếu kết quả đã hết hạn. Kiểm mục thông báo tương ứng được đọc, số ở chuông giảm đúng một lần.
6. Tạo một job mới khác; mở chuông để xem danh sách. Chỉ mở danh sách không đánh dấu tất cả đã đọc; chạm từng mục mới đánh dấu đọc. Kiểm lại sau đóng/mở app.

Không cần lưu sự kiện thật vào Google để nhận push kết quả bản nháp. Tự tạo một sự kiện/đặt nhắc lịch là ca khác: thông báo khi tới giờ do ứng dụng Calendar trên máy gửi, không chứng minh FCM của Lens.

### Kiểm chứng kỹ thuật và ca lỗi
- Ghi SHA API/worker, phiên bản APK, thời điểm tiếp nhận job, succeeded, push outcome và quan sát trên Android; dùng dữ liệu tổng hợp.
- Worker singleton quét completion outbox mỗi5giây. FCM là best effort, không hứa hiện đúng một mốc giây; ghi kết quả quan sát thực.
- Result-ready quá15phút không gửi muộn. Khi FCM/cờ gửi tắt, completion được skipped; bật sau phải tạo job mới.
- Push failure không biến job thành failed. Phân biệt PUSH_NOT_CONFIGURED, FEATURE_DISABLED, NO_ELIGIBLE_DEVICE, token lỗi và lỗi tạm thời bằng mã/count đã lọc, không log token.
- Kiểm app nền, foreground, mở lại từ thông báo; từ chối quyền, tắt lựa chọn trong Lens, đăng xuất, đổi owner, token cũ và thông báo trùng.
- HTTP404 inbox là API thiếu route/revision, không phải danh sách rỗng. Có dòng inbox không chứng minh đã gửi FCM; chỉ có thông báo ngoài máy không chứng minh unread/read đúng.
- Tình trạng force-stop khác app ở nền; không dùng force-stop làm ca nền thông thường hoặc cam kết Android luôn giao ngay.

## Cách cập nhật và bàn giao

Chỉ cập nhật file này cho các kết quả Week6 tiếp theo; không tạo thêm handoff riêng theo part. Giữ tài liệu nền product-spec.md, architecture.md, store-coding-rules.md và kế hoạch phân công của nhóm vì chúng có vai trò khác. Hồ sơ checkpoint/test chi tiết nằm local ngoài product commit; không đưa Harness vào repository.

Sau khi triển khai Part6, ghi bảng evidence ngay bên dưới với SHA/CI/CD/APK hoặc AAB, môi trường, giờ test, kết quả và giới hạn. Không ghi email thật, token, nội dung riêng tư hay signing secrets. Chưa có deployment hoặc signed release acceptance của Part6 ở thời điểm tài liệu này được tạo.

# Đặc tả bổ sung worker và kế hoạch tuần 3 — Tâm

Ngày đối chiếu: 23/10/2026. Đây là yêu cầu và kế hoạch cần triển khai, không phải biên bản nghiệm thu. Đọc cùng [product spec](product-spec.md), [phân công](implementation-plan.md) và [bàn giao tích hợp](tam-feature-integration-handoff.md).

## 1. Cơ sở tại main32a2e81 trước triển khai

Hiện trạng dưới đây là baseline, không phải trạng thái sau thay đổi. Phần đã triển khai/kiểm tra local và giới hạn còn lại nằm trong [bàn giao tuần 3](tam-week3-worker-handoff.md); không tự đánh dấu các tiêu chí live đã đạt.

- Lens main đã nhận PR #16, merge commit `32a2e81`. Đã có shared consumer, global concurrency 3, Mongo outbox, request fingerprint, generation/lease fencing, deadline, result checksum và cleanup.
- Calendar có retry/unknown-write riêng. Không thay quy tắc Calendar bằng retry cloud tổng quát.
- Cloud `document.process` chưa có processor thật. Job processing hết lease đang chuyển failed; có ghi checkpoint nhưng chưa có contract đọc checkpoint để tiếp tục. Các mục dưới đây chưa được coi là implemented chỉ vì đã có registry hoặc fixture.
- RAG handler đã nối ở composition root; hỏi đáp vẫn giữ quality gate đến khi Phát nghiệm thu relevance/insufficient_sources. Không bật gate để vượt ca kiểm thử.
- Đối chiếu Listing Moderation Service tại `bc14154`: tham khảo durable retry budget/due time, attempt fencing, reconciliation hữu hạn, worker progress heartbeat, supervisor stop-before-replace và process fault tests. Không sao chép nghiệp vụ moderation, concurrency 5 hoặc budget 5 lần sang Lens.
- Source tham chiếu: Lens `cloud-jobs.service.ts`, `calendar.worker.ts`, `job-handler.contracts.ts`, worker entrypoint và health controller; Listing `recovery.service.ts`, `retry-policy.ts`, `reconciler.service.ts`, `supervisor.ts`, `worker-heartbeat.service.ts`, `test/worker-cases.cjs`. Đối chiếu source không phải bằng chứng chạy fault tests hay kiểm VPS hiện hành.

## 2. Bất biến và ranh giới

Một consumer toàn deployment, Calendar/document/RAG dùng chung tối đa 3 active. API không xử lý thay worker, không thêm queue/consumer/database chỉ để recovery. Mongo giữ intent, budget, generation, checkpoint, kết quả và thời điểm đủ điều kiện; BullMQ giao việc. Retry/reconciliation không tạo hai bộ budget độc lập.

Tâm sở hữu runtime, attempt/recovery/cleanup, root wiring và tự chốt processor orchestration text đã duyệt -> bản nháp lịch theo yêu cầu người dùng. Tái sử dụng SelectedContent của Thanh và AiGateway của Phát đã có, không cần chờ hai bạn chốt thêm hợp đồng này. Thanh giữ UI/OCR/documents; Phát giữ provider/RAG và Compose/CD. Không tự sửa thuật toán/UI/consent/provider hoặc deployment của người khác. Thay đổi Compose/CD phải phối hợp Phát trong phạm vi riêng.

Giữ BR-11/14/27/43/44 và AC-08/09/10. Không hứa exactly-once đối với provider ngoài transaction; DB dedupe không chứng minh provider chỉ chạy một lần.

## 3. Yêu cầu cần triển khai

### WR-01 — Budget, phân loại lỗi và retry

- Cloud tối đa **3 executions/job tổng cộng, gồm lần đầu**, dùng chung retry và fallback; không hiểu là 1 lần đầu + 3 retry. Ghi nhận attempt/provider budget trước khi gọi; restart, đổi generation, mất queue hoặc mất response không reset budget.
- Chốt riêng delivery/preflight budget hữu hạn: lỗi trước khi được admission không tiêu provider budget nhưng không được enqueue/reconstruct vô hạn. Giá trị cấu hình và hành vi khi hết phải được ghi trong spec triển khai trước CP1.
- Lỗi tạm như network/5xx/429 chỉ retry khi còn deadline/budget và provider policy cho phép; backoff exponential có cap + jitter, lưu due time một lần. Không sớm hơn Retry-After/reset đã xác định. Daily/plan exhaustion chưa biết reset phải pause, không giả thời gian hồi phục.
- Input/schema, owner/auth, consent/eligibility, safety và permanent failures không retry mù. Không nối lại stream partial hoặc đổi key/account/provider để né quota. Không tự hoàn quota cho provider call có thể đã xảy ra.
- Trạng thái lỗi có code an toàn; giữ phân biệt waiting, retry scheduled, unavailable, exhausted và unknown. Chốt version/backward compatibility nếu mở rộng API trạng thái, không ép mobile cũ hiểu enum mới.

### WR-02 — Claim, commit và phục hồi

- Claim atomically theo owner/job/generation/attempt token. Mọi checkpoint, due-time, progress và result update cần điều kiện attempt còn hiện hành; callback cũ không đổi metadata của attempt mới.
- Worker crash/lease hết hạn: fence attempt cũ trước khi cho attempt khác chạy; phân biệt execution chưa bắt đầu, đã bắt đầu và kết quả commit chưa rõ. Đọc lại trạng thái bền vững trước quyết định; chưa xác định được thì giữ pending/unknown an toàn, không khẳng định failed rồi gọi provider lại.
- Commit result, state và completion outbox trong cùng transaction; mất queue ACK hay response không tạo completion/result mới. Xử lý kết quả transaction chưa rõ bằng read-back có authority phù hợp, không chỉ dựa vào exception phía client.
- Queue reconstruction giữ nguyên budget/due time và không hồi sinh cancelled/deleted/expired jobs. Reconcile có batch/time budget và tiến triển công bằng, không để một đầu hàng lỗi chặn toàn bộ.

### WR-03 — Checkpoint và processor thật

- Contract resume mang checkpoint có version, gắn đúng input fingerprint, document/version, provider/model khi liên quan. Giới hạn kích thước, kiểm schema/owner và từ chối checkpoint sai hoặc khác input.
- Chỉ checkpoint đơn vị hoàn tất; đọc lại khi resume, không chạy lại phần đã hoàn tất nếu processor có khả năng tiếp tục an toàn. Handler không hỗ trợ resume phải khai báo rõ; không replay khi provider effect chưa rõ.
- Chốt input/output của `document.process` với chủ nghiệp vụ, kiểm typed result trước publish. Fixture chỉ dùng test; thiếu handler thật vẫn báo unavailable/waiting_handler, không echo input rồi báo xử lý thành công.
- Chênh lệch hiện tại phải giải quyết: intake đang có waiter 24h, execution timeout 10 phút; product spec yêu cầu deadline upload/job 15 phút và provider mỗi lần ≤90 giây. Thiết kế migration cho job cũ, tách rõ waiting/upload/job deadline, không âm thầm gia hạn hoặc đổi TTL cleanup thành thời gian gọi provider.

### WR-04 — Liveness, quyền sở hữu và shutdown

- Tách API readiness khỏi worker health. Worker health phản ánh consumer thực sự chạy, singleton còn hiệu lực, maintenance tiến triển và dependency cần thiết; capability configured không phải worker heartbeat.
- Mất singleton hoặc consumer dừng: dừng nhận việc, fence/cancel attempt phù hợp và chuyển sang phục hồi hữu hạn hoặc thoát process có kiểm soát. Không để process sống vô hạn với consumer đã dừng.
- Heartbeat/progress dùng TTL và owner token; worker cũ không xóa heartbeat/lock mới. Không báo healthy chỉ vì timer vẫn chạy.
- Chốt timeout drain và giới hạn replacement trước triển khai; quá hạn phải stop/kill consumer cũ rồi mới thay, không mở consumer thứ hai. Có thể dùng supervisor độc lập hoặc cơ chế tương đương được chứng minh; không bắt buộc copy cấu trúc Listing.
- AbortSignal/Promise.race không cưỡng chế dừng handler. Test handler không hợp tác và event-loop block; không trả slot rồi nhận thêm việc khi tác vụ cũ vẫn chạy không kiểm soát. Không thay process rồi coi provider request ngoài process chắc chắn đã bị hủy: trường hợp này vẫn cần unknown reconciliation.

### WR-05 — Admission, vận hành và cleanup

- Giữ quota user và admission atomic hiện có; bổ sung kiểm backlog/tuổi job/tài nguyên nếu cần, có giới hạn cấu hình dựa trên tải đo, không lấy ngưỡng Listing hoặc AVD làm capacity VPS.
- Overload từ chối rõ trước upload/reservation khi có thể; không nhận một phần batch ngầm, không khóa local hoặc thao tác xóa/ngắt kết nối. Backpressure không đồng nghĩa hàng đợi giới hạn chỉ 3 pending.
- Diagnostics có job correlation ID, safe error code, attempt count, age/due/deadline và health; không log nội dung, email, token, credential, raw driver errors hoặc URL có secret.
- Hết budget chuyển trạng thái terminal/needs-attention rõ, không tự mở cycle vô hạn. Nếu có operator retry, cần quyền server, audit, compare-and-set, kiểm lại deadline/owner/consent và budget policy; chưa có cơ chế hợp lệ thì chỉ báo lỗi, không thêm nút reset budget.
- Cancel/delete/TTL chặn đọc và ghi mới ngay; cleanup có retry hữu hạn và receipt. Resume/retry không hồi sinh input/index đã bị xóa; giữ tombstone/retention theo product spec.

## 4. Tiêu chí nghiệm thu bổ sung

Các tiêu chí WR-AC dưới đây bổ sung AC-08/09/10, không thay thế chúng. Chỉ đánh dấu đạt khi có lệnh, revision, kết quả và bằng chứng thực chạy.

| ID | When / then | Bằng chứng yêu cầu |
| --- | --- | --- |
| WR-AC-01 | When lỗi tạm lặp và worker/queue restart, then tổng executions không vượt 3, due time không chạy sớm và budget không reset | Mongo/Redis thật; kiểm timestamps/counters và provider spy giới hạn |
| WR-AC-02 | When lỗi permanent/consent/owner/safety, then không gọi lại provider và trả đúng lỗi | Negative tests ở HTTP + worker boundary |
| WR-AC-03 | When kill process trước enqueue/đang xử lý/sau DB commit trước queue ACK, then accepted không mất, result/completion không trùng, attempt cũ bị fence | Kill/restart child process thật; kiểm DB/queue sau recovery |
| WR-AC-04 | When resume checkpoint đúng hoặc sai input/version, then tiếp tục đúng đơn vị hoặc từ chối an toàn | Handler contract + processor integration tests; không chỉ fixture |
| WR-AC-05 | When handler treo/bỏ qua abort hoặc consumer dừng, then health phản ánh lỗi, shutdown/replacement hữu hạn và không chồng consumer/tác vụ không kiểm soát | Process/watchdog tests, gồm block event loop và graceful shutdown |
| WR-AC-06 | When ít nhất 12 mixed jobs và deploy overlap, then chỉ một consumer, tổng active ≤3 và Calendar không bị starvation | Real queue barriers/counters; không chỉ kiểm config concurrency |
| WR-AC-07 | When cancel/delete/expiry/account deletion đua với retry/late result, then không publish/resume dữ liệu đã thu hồi và cleanup có receipt | Real DB races + owner/TTL negative tests |
| WR-AC-08 | When chạy input mẫu qua processor thật hoặc RAG index thật, then typed result đúng nguồn/version và mobile lấy lại kết quả sau reopen | E2E mẫu đã duyệt; ghi provider/model/build, không thay bằng mock |
| WR-AC-09 | When cấu hình mobile trỏ VPS, then xác minh đúng revision, API/worker capability và SSE/timeout/proxy; thiếu feature không báo thành công | Runbook + live smoke theo phạm vi được duyệt, không upload dữ liệu riêng tư |

Edge cases bắt buộc: Redis mất/restart; Mongo ACK/commit chưa rõ; hai worker cùng start; lease đổi giữa checkpoint và commit; shutdown giữa provider call; Retry-After vượt deadline; quota hết chưa biết reset; handler không hỗ trợ resume; checkpoint/schema cũ; index hết hạn; mất response khi retry thủ công. Mỗi case cần coverage hoặc lý do deferred, không tự nâng trạng thái release.

## 5. Thứ tự công việc và phân công

| Ưu tiên | Người | Đầu ra |
| --- | --- | --- |
| P0 | Tâm | Tự chốt contract processor text -> bản nháp lịch, tái dùng exports Thanh/Phát; survey/spec retry/claim/unknown commit/resume, CP1 trước code; không đổi deadline hai bạn |
| P1 | Tâm | Durable budget/due time, attempt fencing, bounded reconstruction; tests đi cùng implementation |
| P1 | Tâm + Phát theo vùng sở hữu | Worker health, bounded stop/recovery; Phát sửa deployment health/restart khi cần, không thêm consumer |
| P1 | Tâm | Processor orchestration theo contract đã chốt, đọc checkpoint, typed result và cleanup; dùng AiGateway sẵn có, RAG handler giữ quality gate của Phát |
| P2 | Tâm | Fault suite real Mongo/Redis/process và Calendar confirm/journal/timezone E2E; không reset volume người dùng |
| P2 | Thanh / Phát | Thanh nghiệm thu UI/local-native; Phát nghiệm thu provider/retrieval và môi trường VPS đúng revision |
| P2 | Nam | Tổng hợp safe evidence/data flow/policy từ chủ feature; không tự vận hành retry hay duyệt consent/provider |

Tuần 3 chỉ hoàn tất khi có job mẫu chạy thật đến kết quả và bộ recovery tests đạt; không dùng việc đã merge integration hoặc có design pattern làm tiêu chí thay thế. Hạng mục processor phụ thuộc bàn giao phải ghi owner/blocker rõ, không chuyển quyền sở hữu ngầm.

## 6. Cấu hình mobile và cách mô tả kiến trúc

Mobile dùng `EXPO_PUBLIC_API_URL=https://api.lens.githot.io.vn` (URL thuần, không Markdown, không thêm `/v1`); client tự ghép route. Giá trị public nằm trong bundle, không chứa secret. Đổi giá trị cần reload/rebundle phù hợp; không tự deploy code local lên VPS. API reachable không chứng minh cùng revision hay worker/provider sẵn sàng. Kiểm riêng SSE qua proxy và cấu hình Google redirect/deep link hiện có, không tự đổi credential/scopes.

Pattern đã quan sát: Adapter (provider/transport/native), Factory (provider selection), Strategy/Registry (job handlers), Decorator (embedding budget), DI và store abstraction (RAG), durable outbox/idempotent consumption. State machine chưa đồng nghĩa GoF State class; distributed singleton lease không phải GoF Singleton. Chỉ cập nhật sơ đồ kiến trúc thành implemented sau khi code/test tương ứng tồn tại.

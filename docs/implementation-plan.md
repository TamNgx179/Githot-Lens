# Kế hoạch 8 tuần và phân công — Githot Lens

## Nguyên tắc phân công

Chốt 10/10/2026, bổ sung 21/10/2026: Tâm, Thanh và Phát làm fullstack theo tính năng, từ màn hình/dữ liệu mobile đến API/DTO/schema/service/test. Từ tuần 3, Nam nhận thêm các gói code hỗ trợ nhỏ, độc lập bên dưới, ngoài báo cáo/slide/video. Một tính năng có một chủ; review và dùng contract không có nghĩa cùng sửa source. Đây là kế hoạch phần còn lại, không xác nhận các tuần đã hoàn thành.

| Người | Gói sở hữu end-to-end | Không nhận |
| --- | --- | --- |
| Tâm | Calendar Google API/OAuth/webhook/sync và lịch thiết bị, draft/confirm/journal/nhắc; toàn bộ job cloud và worker chung; duy trì Auth/Profile | Chat/OCR local, push FCM, admin/CD |
| Thanh | Chat/stream/lịch sử/offline queue; tài liệu local/OCR/PDF; DeviceInfo/DevicePolicy; RAG chọn tài liệu/trích/chia đoạn và UI trích nguồn | Embedding/retrieval, worker runtime, lịch native, provider/CI/CD |
| Phát | AI provider/tool schema (GeminiAdapter local, CodexAdapter cho demo giảng viên); RAG embedding/chỉ mục/truy xuất; báo cáo AI; admin/flags; toàn bộ push FCM; VPS/deploy/CI/CD/MR/rollback | Chat screen/SQLite hội thoại, OCR/PDF/chia đoạn, worker runtime hoặc lịch native |
| Nam | Soạn và duy trì bộ policy/disclosure/Data safety nháp, hướng dẫn người dùng/FAQ; màn Help offline và công cụ đánh giá nhỏ có tests; báo cáo/slide/video từ bằng chứng thật | Auth/lịch/worker, Chat/OCR/DevicePolicy, AI/RAG, FCM/admin, CI/CD; tự quyết nội dung pháp lý, chấp nhận điều khoản, cấu hình bí mật hoặc quyền phát hành |

**Thông báo đẩy chỉ Phát làm:** FE quyền/toggle/token/tap/fallback, BE API/schema/binding/sender, Firebase config, retry/dedupe/cleanup và test delivery. Tâm chỉ phát sự kiện job hoàn tất qua contract; không viết sender/processor push. Nhắc lịch local thuộc Tâm là tính năng riêng, không chia việc FCM cho Tâm/Thanh.

**Worker runtime chỉ Tâm làm:** job cloud, outbox/dispatcher/document processor, retry/lease/fencing/cleanup; Calendar sync/renew/reconcile và scheduler due metadata. Phát export handler index RAG; Tâm đăng ký vào runtime chung. Một consumer, tổng concurrency 3 cho mọi loại job, chống Calendar làm document starvation; không worker riêng cho Calendar/RAG/push. Scheduler mỗi 60 giây kiểm due trong DB, không tải lại mọi lịch mỗi tick.

**RAG Thanh + Phát, không chung file:** Thanh trích/chia đoạn và giữ page/chunk ID, làm UI chọn tài liệu/hỏi đáp/mở nguồn trong chat/documents. Phát nhận chunk contract để embedding, lưu chỉ mục tạm, truy xuất và trả ngữ cảnh/citation allowlist; không sửa chat screen hoặc OCR. RAG chỉ một tài liệu text ≤50.000 ký tự/≤100 đoạn, top-k ≤5; dùng MongoDB hiện có cho metadata/vector tạm, adapter so độ tương đồng trên tập nhỏ có giới hạn. Không giả định VPS có Atlas Vector Search, không thêm DB/dịch vụ mới; POC tuần 2 kiểm thời gian/RAM trước khi nghiệm thu. Đây là thiết kế đề xuất, chưa có runtime RAG.

**Phát ưu tiên CI/CD:** tuần 1–3 hoàn tất đường build/test/MR/deploy an toàn trước polish admin. Tái dùng Profile/Notifications/Auth đã có; không làm lại từ đầu. AI provider hỗ trợ cả chat và worker qua interface, không chứa nghiệp vụ hội thoại hoặc lịch.

## Vùng source độc quyền

Các đường dẫn chưa tồn tại là vùng mục tiêu; lượt này chỉ sửa docs, không di chuyển code.

| Chủ | FE/native | BE/worker/hạ tầng |
| --- | --- | --- |
| Tâm | features/auth, features/profile, features/calendar, features/cloud-jobs; modules/calendar; app/navigation và nền shared | features/auth/users/oauth/rbac/mail/calendar/tools/document-jobs; apps/worker toàn bộ; packages/job-runtime |
| Thanh | features/chat, features/documents; modules/documents; DevicePolicy/DeviceInfo trong documents; SQLite chat/tài liệu | features/chat/documents; API kiểm input/consent/stream và dữ liệu tài liệu của gói |
| Phát | features/notifications, features/reports; apps/admin | features/notifications/reports/ai/rag/feature-flags/platform-admin; packages/ai-provider/rag-core/feature-flags; deploy và CI workflows |
| Nam | apps/mobile/src/features/help (màn hình, nội dung EN/VN, tests riêng); tự nối route/điểm mở Help và kiểm thử navigation liên quan | docs/policies (bản nháp, nguồn và lịch sử duyệt); scripts/evaluation (CLI offline + tests); docs/evaluation (schema, manifest ca và hướng dẫn, không chứa dữ liệu riêng tư) |

- Tâm sửa root/entrypoint, manifest/lockfile, Expo/test config nền, session/transport, kết nối SQLite và registry migration. Ngoại lệ dành cho Help: Nam tự thêm import/route/điểm mở và tests navigation cần thiết, không phải chờ Tâm nối. Nam phối hợp khi cùng sửa file navigation, chỉ thay phần Help; không đổi route, session, consent hoặc dữ liệu của feature khác. Wiring/package ngoài Help vẫn do Tâm ghép theo yêu cầu chủ feature.
- Phát sửa Dockerfile/Compose/deployer trong deploy và workflow CI/CD. Các script dev mail hiện có thuộc Tâm; script deploy/kiểm MR thuộc Phát.
- DTO/schema/controller/service/test/migration của mỗi feature cùng chủ. Tâm sở hữu Users/Auth và job/outbox; Thanh sở hữu conversation/document local; Phát sở hữu flags/audit/report/notification/release metadata.
- Device bindings hiện embedded trong Users: giữ contract field hiện có, Phát sở hữu thao tác notifications; không cùng sửa users.schema. Nếu cần đổi storage/schema, chốt contract rồi Tâm sửa Users trong MR riêng, Phát sửa notifications trong MR riêng.
- Không tự giao root hoặc một collection/table cho cả nhóm. MR vượt vùng sở hữu phải tách và chuyển đúng chủ thực hiện.
- Nam không thêm backend/DB/permission/dependency chỉ để làm hướng dẫn hoặc đo. Nam sở hữu Help từ màn hình đến tích hợp vào app: tự nối route/điểm mở, kiểm mở/đóng/quay lại và chạy regression navigation; không tự sửa logic cấp quyền hoặc consent của người khác. CLI đọc JSON/CSV do chủ feature cung cấp, không tự đọc DB, gửi AI, lấy secret hoặc upload log. Phát quyết định ghép lệnh vào CI; Nam không sửa workflow. Mọi gói code Nam có tests đi cùng implementation.

## Tiến độ đối chiếu ngày 21/10/2026

Nguồn: main `f72f6fb`, nhánh Tâm `feat/document-job-intake` tại `8a194f5`, bảng Project trong file phân công IE307. Nhánh này chứa toàn bộ `feat/tam-week2-integration` cũ; nhánh cũ đã xóa sau kiểm tra ancestry. Chưa merge main. Chỉ đổi kế hoạch trong lượt này, không nghiệm thu lại thiết bị/provider hay sửa trạng thái Excel.

| Phạm vi | Bằng chứng hiện có | Việc phải đóng tiếp |
| --- | --- | --- |
| Tâm tuần 2 | Calendar connect/select/review/create; intake text, quota/outbox/waiting_handler và worker chung. Lượt 20/10: backend build +264 tests, mobile TypeScript +758 tests, quality6 tests đạt | Merge phần đã duyệt theo yêu cầu riêng; tuần 3 ghép handler thật, retry/restart/deadline. Intake chưa nhận raw PDF/ảnh; chưa phải pipeline AI end-to-end |
| Phát tuần 1–2 | Main có Gemini adapter, stream/embedding/RAG core, budget, cấu hình VPS/preflight và CI verify/build image | Chưa có bằng chứng VPS/provider/RAG tích hợp thật. Chat caller chưa truyền ownerId sang AiRequest; Thanh sửa caller, Phát kiểm budget contract. Không đánh dấu xong toàn tuần 2 chỉ vì có file cấu hình |
| Phát tuần 3 | Nhánh `feat/phat-week3`: CD candidate/readiness (RAM-aware), push controller + UI denied/unconfigured, handler `rag.index` idempotent + store TTL + status/delete API, Groq adapter/fallback opt-in. Xem [week3-phat.md](week3-phat.md) | Chưa deploy VPS (chờ secrets), chưa FCM/thiết bị thật; Tâm cần mở rộng result schema runtime và đăng ký handler; lượt 23/10: `api:test` 282/282, mobile 577+191 tests đạt |
| Phát tuần 4 | Nhánh `feat/phat-week4`: push sender từ outbox hoàn tất (worker) + mở đúng job khi bấm; admin RBAC/flags/audit/status + web `/admin/`; report AI UI/API/triage. Xem [week4-phat.md](week4-phat.md) | Chưa FCM/thiết bị thật, chưa MFA admin (AC-12), chưa kiểm UI admin trên trình duyệt; lượt 02/11: `api:test` 331/331, mobile 681+286, admin 8 tests, E2E Docker cô lập đạt |
| Phát tuần 6 | Nhánh `feat/phat-week6`: MFA TOTP bắt buộc cho admin + step-up 15 phút cho thao tác ghi, chống dùng lại mã, khóa sau 5 lần sai, audit `mfa.*`, reset bằng CLI; rà CSRF; build release Android + công cụ kiểm 16 KB; nâng dependency backend; runbook sự cố. Xem [week6-phat.md](week6-phat.md) | Chưa kiểm UI MFA trên trình duyệt, chưa AAB khóa upload thật, chưa drill rollback thật trên VPS; lượt 03/12: `api:test` 474/474, mobile 959+413, admin 11 |
| Thanh tuần 1–2 | Main có Chat/Tài liệu UI cơ bản, SQLite, attachment component/chunking, Kotlin OCR/PDF và sampler | Native OCR/PDF chưa có nghiệm thu build/device; sampler chưa có mạng. Main còn tab placeholder, nhánh Tâm mount UI local nhưng chưa bật gửi AI/picker. Khép native POC và bàn giao contract trước thêm polish |
| Toàn nhóm | Có nền tảng độc lập và test tự động | Chưa có demo xuyên suốt, benchmark thiết bị, deployment/rollback/provider receipts và signed release. Không suy % hoàn thành hoặc điểm số từ số test |

Mốc ưu tiên: cuối tuần 3 có một đường tài liệu → trích chữ → xử lý/RAG → kết quả với dữ liệu mẫu và handler thật. Cuối tuần 4 demo ảnh → bản nháp → người dùng xác nhận → lịch, cùng hỏi đáp mở đúng trang nguồn và thiếu nguồn không đoán. Sau đó mới ưu tiên polish/stretch. Cả ba chủ feature phải bàn giao trước để Tâm ghép, không giao lỗi nghiệp vụ khó cho Nam.

### Gói policy, tài liệu và code nhỏ giao Nam từ tuần 3

Nam là người soạn và theo dõi tiến độ tài liệu, không tự xác nhận app đã tuân thủ. Bộ đầu ra dự kiến trong `docs/policies/` (đường dẫn kế hoạch, chưa tạo policy trong lượt phân công này):

| Tài liệu | Nam viết và duy trì | Nguồn xác nhận/điều kiện hoàn thành |
| --- | --- | --- |
| Data inventory/data flow | Bảng dữ liệu tài khoản, chat, file/OCR, Calendar/OAuth, RAG/vector, thiết bị, notification token, báo cáo AI và admin/audit: mục đích, nơi lưu, bên nhận, thời hạn, cách xóa | Tâm xác nhận Auth/Calendar/job; Thanh xác nhận local/chat/OCR; Phát xác nhận AI/RAG/FCM/admin/VPS/backup. Unknown ghi rõ, không đoán |
| Privacy Policy EN/VN | Mục đích xử lý, dữ liệu trên máy/server/provider, quyền truy cập, chia sẻ, lưu giữ/xóa, hỗ trợ và ngày/phiên bản hiệu lực | Dựa data inventory và bản build; liên hệ/chủ thể vận hành do chủ dự án cung cấp. Nam đối chiếu nguồn chính thức hiện hành trước duyệt, không tự hứa không thu thập/zero retention |
| Điều khoản sử dụng EN/VN | Phạm vi dịch vụ, giới hạn AI/OCR, trách nhiệm kiểm tra đầu ra, xác nhận ghi lịch, hành vi không được phép, liên hệ và thay đổi dịch vụ | Chủ dự án duyệt nội dung và các cam kết; cần review pháp lý khi áp dụng thực tế. Không tự viết bảo đảm đúng100%, miễn trách nhiệm tuyệt đối hay cam kết SLA chưa có người vận hành |
| Disclosure và consent copy | Nội dung giải thích trước cấp quyền lịch/gửi AI/cloud, phân biệt xử lý local với server/provider; nội dung báo quota, từ chối quyền và hủy | Chủ feature xác nhận từng điểm hiển thị/dữ liệu đích; Tâm/Thanh/Phát tự ghép vào source của mình. Bản copy không tự cấp quyền hoặc thay đổi eligibility |
| Hướng dẫn xóa/ngắt kết nối | Phân biệt xóa tài khoản, tài liệu/job/index/cache và ngắt OAuth; dữ liệu nào giữ lại/bao lâu, trạng thái chờ cleanup, kênh yêu cầu xóa | Tâm/Thanh/Phát cung cấp hành vi thật và test receipt; chủ dự án cung cấp URL/liên hệ. Nam soạn nội dung trang web, không tự triển khai endpoint hoặc hứa xóa provider/backup tức thì |
| Bản nháp Data safety và hồ sơ store/OAuth | Checklist khai báo dữ liệu/SDK/quyền, privacy/support/deletion links; mô tả app, ảnh hướng dẫn và thông tin cho reviewer | Phát xác nhận SDK/build/deploy; Tâm xác nhận account/Calendar/scopes; Thanh xác nhận local/thiết bị. Chủ tài khoản kiểm và nộp trên Console, không giao Nam quyền ký/chấp nhận điều khoản |
| FAQ và hỗ trợ | Hướng dẫn chức năng đang bật, mất mạng/quota, quyền bị từ chối, nội dung AI sai và cách báo lỗi | Có phiên bản EN/VN, dùng dữ liệu mẫu; không trộn FAQ với chính sách, không công bố địa chỉ giả hoặc tính năng chưa hỗ trợ |

Mỗi tài liệu ghi trạng thái Draft/Technical review/Owner approved/Published, ngày kiểm nguồn, build/commit áp dụng, nguồn chính thức và người duyệt. Mục còn thiếu bằng chứng phải để mở. Privacy và Terms tách riêng; liên kết public chỉ được đánh dấu hoạt động sau khi kiểm URL thực. Thay đổi luồng dữ liệu/provider/SDK phải mở lại review; không sao chép chính sách app khác để coi là phù hợp Lens.

Luồng bàn giao: Nam soạn → chủ feature xác nhận data flow/cam kết kỹ thuật → chủ dự án duyệt nội dung và nguồn điều khoản → Phát đưa tài liệu đã duyệt lên nơi host được chọn; Nam tự nối Help cùng các link hướng dẫn/policy trong Help vào app, Tâm/Thanh/Phát nối disclosure/copy vào luồng nghiệp vụ của mình → kiểm trên bản build/URL thật. Tài liệu hoặc checklist không thay bằng chứng thực thi. Không đánh dấu release gate đạt chỉ vì đã viết policy.

Nam giữ hai gói code hỗ trợ nhỏ sau, không nhận thêm nghiệp vụ lõi:

1. Công cụ đánh giá offline: manifest ca gồm ID/kịch bản/đầu vào mẫu/kỳ vọng/trang nguồn; validator bắt ID trùng, thiếu trường, sai đơn vị và giá trị không hợp lệ. Không tạo kết quả giả hoặc tự gọi provider. Bắt đầu bằng dữ liệu công khai/tổng hợp, không đóng gói PDF lỗi độc hại vào app.
2. Help/FAQ offline: hướng dẫn kết nối lịch, xem lại trước ghi, nhập tài liệu, hỏi đáp và xử lý lỗi thường gặp. Nội dung EN/VN, theme/font lớn/TalkBack; không thay consent/quota hay hứa hỗ trợ chức năng chưa bật. Không xin quyền hoặc gửi mạng.

Ước lượng tổng ban đầu 6–8 giờ/tuần cho Nam tuần 3–6, gồm khoảng2–3 giờ code và phần còn lại policy/dataset/review; đây là dự kiến cần Nam xác nhận, không phải giờ đã làm. Mỗi tuần tối đa một đầu ra code nhỏ. Ưu tiên data inventory/policy đúng và Help cơ bản; nếu quá tải, giữ CLI ở mức validator/tổng hợp tối thiểu, hoãn tìm kiếm FAQ/polish hoặc biểu đồ, không giảm test hay chuyển bảo mật/worker cho Nam. Chủ feature duyệt tính đúng nội dung; review không chuyển quyền sửa source.

### Bằng chứng để hướng tới mức 9–10

Chưa có rubric chấm của giảng viên nên không bảo đảm điểm. Ưu tiên độ hoàn chỉnh, tính thích nghi có số đo và khả năng tái hiện thay vì tăng số tính năng:

- Chạy ba luồng thật: chat streaming/hủy/mất mạng; OCR/PDF → chỉnh chữ → lịch có xác nhận; hỏi đáp một tài liệu với citation đúng và ca không đủ nguồn. Mỗi luồng ghi commit/build, môi trường, video và kết quả thực tế.
- Giữ mục tiêu sẵn có: 20 ca lịch (ít nhất10 từ ảnh), ít nhất18/20 đúng, 100% ghi có xác nhận; 20 câu hỏi Chat và bộ RAG20 câu có đáp án/trang chuẩn. Báo cả ca thất bại; retrieval và đúng citation chấm tách biệt.
- So adaptive và cấu hình cố định trên cùng đầu vào/điều kiện, tối thiểu một máy thật mỗi nhóm yếu/trung/mạnh nếu tiếp cận được. Thu thời gian/trang, peak RAM khi có công cụ đo, pin theo lô, bytes và draft latency; công bố warm/cold, số lần lặp và sensor thiếu. Emulator không thay nghiệm thu ba nhóm máy; thermal status không phải nhiệt độ °C.
- Định nghĩa phiên dùng thử trước khi đo. Mục tiêu100 phiên, ít nhất98% không crash; ghi mẫu số, build và ca bị loại. Không gộp mock với số liệu thiết bị thật. Nam tổng hợp P50/P95 theo cách tính đã công bố và không đổi missing thành0.
- Có test owner isolation, cancel/delete/expiry/worker restart, không tạo lịch trùng, quota nhiều thiết bị; VPS readiness/rollback và signed AAB theo chủ sở hữu. CI green không tự chứng minh deploy hoặc quyền Google/provider thật.
- Nam giữ traceability yêu cầu → ca → commit/build → kết quả/video. Báo cáo mô tả giới hạn và so sánh định lượng; không nâng release-readiness hoặc báo đã phát hành khi thiếu chứng cứ.

## Contract tích hợp

| Nguồn → bên dùng | Hợp đồng | Quyền sở hữu vẫn giữ |
| --- | --- | --- |
| Phát → Thanh/Tâm | AiProvider + tool/result schema, timeout/budget/error | Phát sửa provider; Thanh sửa chat caller; Tâm sửa worker/tool caller |
| Thanh → Phát | RagChunks v1: owner/document/version, consent, chunkId/page/text/checksum | Thanh owns extraction/chunking; Phát validates owner/limits then indexes, không tự trích PDF |
| Phát → Thanh | RagRetriever: trạng thái index, ngữ cảnh + citation IDs/page, thiếu nguồn/lỗi | Phát owns retrieval; Thanh owns chat orchestration/stream và UI mở nguồn; BE kiểm citation allowlist |
| Phát → Tâm | RagIndexHandler + cleanup hook/idempotency contract | Phát owns index nghiệp vụ/tests trong rag-core; Tâm owns queue/lease/registration, không sửa handler |
| Thanh → Tâm | SelectedContent, DeviceCapabilities/ProcessingPolicy, ContentPreview | Thanh làm OCR/thông tin máy; Tâm dùng content/policy cho cloud/lịch, không copy logic |
| Tâm → Thanh | CalendarDraft/CalendarAction và CloudJobAction exported | Thanh mở screen qua navigation callback, không viết lại màn hình/API cloud/lịch |
| Tâm → Phát | JobCompleted metadata: owner/jobId/resultVersion, không raw content | Phát xử lý push; Tâm chỉ emit sau commit, không gọi FCM trực tiếp |
| Phát → Tâm/Thanh | FlagReader/public config + NotificationListener module | Bên dùng kiểm flag trong feature của mình; không sửa reader/sender |
| Tâm → các feature | Session/owner/generation và account-deletion hooks | Chủ feature tự dọn dữ liệu mình; Tâm ghép root, không sửa chéo |

Contract v1 chốt tuần 1, có fake adapter để phát triển độc lập. Giữa tuần kiểm compatibility; cuối tuần demo tích hợp. Thay đổi contract do chủ sửa, consumer cập nhật trong MR riêng. Không hứa không phụ thuộc nhau; mục tiêu là không trùng tính năng/file.

## Bàn giao contract tuần 1 cho Thanh và Phát

Trạng thái source ngày17/10/2026: đã có contract CalendarDraftRequest v1/v2 được validate/đóng băng và CalendarAction mở review có xác nhận; chưa có production host nối callback này vào chatbot/navigation. Chat và Documents cùng dùng FeatureScreen placeholder trong MainNavigator. CloudJobAction có manifest/upload/state/result v1 và fixture, nhưng adapter thật vẫn unavailable; output hiện mới là extracted-text, không phải AI tạo lịch tự động. Backend DocumentJobsModule chỉ cung cấp registry, chưa đăng ký handler document.process/rag.index hay runtime upload/queue nghiệp vụ. Vì vậy “contract để phát triển độc lập” đã có; “chatbot/tài liệu gửi sang lịch và xử lý thật end-to-end” chưa có. Không import fixture vào production hoặc coi CalendarAction là quyền tự ghi lịch. Đây là trạng thái nhánh hiện tại, không triển khai thay Chat/OCR/RAG của Thanh/Phát.

| Bên nhận | Import từ source hiện có | Dùng để |
| --- | --- | --- |
| Thanh | `apps/mobile/src/features/calendar/index.ts` | `CalendarDraft`, `CalendarAction`, `createCalendarAction`, `parseCalendarDraftRequest` để chuyển bản nháp sang bước xem lại. Không gọi API/native ghi lịch từ chat/OCR. |
| Thanh | `apps/mobile/src/features/document-jobs/index.ts` | `CloudJobAction`, manifest/upload/state/result/error v1, giới hạn và validator. Adapter thật chưa có thì dùng `unavailableCloudJobAction`, hiển thị chưa hỗ trợ thay vì báo đã gửi. |
| Thanh/Phát khi test | `calendar/fixtures/calendar-action.fixture.ts`, `document-jobs/fixtures/document-jobs.fixture.ts` trong mobile | Giả lập độc lập, `mode: fixture`, không đọc tệp, không mạng, không AI và không hàng đợi thật. Không import vào cấu hình production. |
| Phát | `apps/backend/src/features/document-jobs/index.ts` | `DocumentJobHandler`, `JobExecutionContext`, `JobCleanupContext`, `DocumentJobHandlerRegistry`, `JobCompleted` và `JobCompletedPort`. Phát viết nghiệp vụ RAG, Tâm ghép vào worker chung sau. |
| Tâm/Phát khi test | `apps/backend/src/features/document-jobs/fixtures/job-handler.fixture.ts` | Fixture giới hạn 0–100 đơn vị để thử đăng ký/checkpoint/cleanup. Không đăng ký sẵn vào module chạy thật. |

Ví dụ Thanh chạy thử vòng đời job ngay trong test, các import dưới đây tính từ `src/features` của mobile:

```ts
import { createDocumentJobsFixture } from './document-jobs/fixtures/document-jobs.fixture';
const fixture = createDocumentJobsFixture({ currentSession: () => 'demo-owner/session' });
const file = { fileId: 'ec178889-53c2-4d51-b2e1-000000000002', mediaType: 'text/plain',
  byteLength: 10, sha256: 'b'.repeat(64) };
const job = await fixture.action.create({ version: 1,
  clientRequestId: 'ec178889-53c2-4d51-b2e1-000000000001', fingerprint: 'a'.repeat(64),
  purpose: 'extract-text', consentVersion: 'documents-v1', confirmed: true,
  referenceTime: '2026-10-16T12:00:00Z', timezone: 'Asia/Ho_Chi_Minh', files: [file] });
await fixture.action.uploadInput(job.jobId, { fileId: file.fileId, byteLength: file.byteLength,
  sha256: file.sha256, localUri: 'content://synthetic/2' });
await fixture.action.submit(job.jobId);
fixture.advance(job.jobId, 'start');
fixture.advance(job.jobId, 'succeed');
const result = await fixture.action.result(job.jobId); // mode fixture, văn bản rỗng mẫu
```

`uploadInput` của fixture chỉ ghi nhận khai báo, không kiểm chứng bytes/hash thật. Host cấp danh tính hiện hành, không lấy owner từ payload. `advance` chỉ là điều khiển test, không nằm trong `CloudJobAction`. Fixture hỗ trợ thành công mẫu cho `extract-text`; `calendar-draft`/`rag-index` chưa có result handler thì trả lỗi rõ ràng, không giả kết quả AI. Giới hạn fixture là 64 job, deadline 30 phút và TTL 60 phút theo đồng hồ test, không phải cam kết runtime sản phẩm. Hủy đang xử lý phải đợi `ack-cancel`, gọi hủy lặp không tự biến thành đã hủy. Xóa/hết hạn làm mất quyền lấy kết quả.

Phần bàn giao này không phải API upload hay processor tài liệu tuần 2–3. Backend hiện export registry rỗng, không route xử lý tài liệu, không consumer/fake handler thứ hai. `JobCompletedPort` chỉ là cổng tích hợp metadata sau commit; chưa nối sender FCM. Test hợp đồng/fixture không thay nghiệm thu provider, quyền Android hay độ bền dữ liệu thật. Kiểm tra bằng `npm run mobile:check` và `npm run api:test` (Docker đang chạy), kiểm tra tổng bằng `npm run verify`.

## Thông tin thiết bị và thích nghi — Thanh sở hữu

| Dữ liệu/khả năng | Dùng để | Khi thiếu/sai |
| --- | --- | --- |
| Android version/API level, app version/build, native capability | Chọn cách đọc PDF/OCR, kiểm API hỗ trợ và compatibility | Capability check; fallback render trang/OCR hoặc báo chưa hỗ trợ, không gọi API chưa có |
| Tổng RAM, memory pressure nếu API cho phép | Nhóm máy, số trang/lượt, kích thước ảnh | Mặc định tiết kiệm; không coi tổng RAM là RAM đang rảnh |
| Pin %, trạng thái sạc/tiết kiệm pin | Giảm batch khi pin <20%, ưu tiên thao tác người dùng | Giá trị unknown; cấu hình tiết kiệm, không chặn mọi chức năng |
| Thermal status khi nền tảng hỗ trợ | Tạm dừng khi nghiêm trọng, hủy/giải phóng khi nguy hiểm | Không suy nhiệt độ °C hoặc bịa số liệu; dùng giới hạn bảo thủ |
| Dung lượng khả dụng, loại/kích thước/trang tệp | Chặn sao chép/render/import gây đầy máy | Kiểm trước và xử lý lỗi ghi trong lúc chạy; giữ input gốc |
| Mạng/khả năng truy cập, Wi-Fi/cellular/offline | Queue foreground, consent/dung lượng upload | Timeout/probe; Wi-Fi không đồng nghĩa Internet, không dùng IMEI/serial/location |
| App foreground/background, quyền hiện hành | Pause/resume/cancel và refresh khả năng | Kiểm lại khi quay lại; bỏ response generation cũ |

Thanh làm adapter native/FE policy + UI tiến độ/cảnh báo và test; BE chat/documents vẫn kiểm giới hạn input/quota, không tin RAM/pin do client báo để cấp quyền. Thông tin máy không gửi cho AI provider hoặc dùng làm danh tính; chỉ số thử nghiệm phải tối thiểu/không PII. Tâm dùng policy exported, Phát kiểm version/SDK/16 KB ở build/release nhưng không viết lại DevicePolicy.

Ngưỡng đề xuất: RAM ≤4 GiB nhóm yếu, >4–6 trung bình, >6 mạnh; batch PDF 3/10 trang, ≤2 triệu pixel/trang; ảnh OCR cạnh dài 1.600/2.400. Đo tuần 1/5/7 rồi điều chỉnh; không nhận số đo máy dev/AVD là cấu hình điện thoại người dùng.

## Tuần 1 — Contract và POC

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Rà Auth/Profile; chốt Calendar/CloudJob contracts; POC Calendar authorization riêng, Google đọc/tạo API và native local | Scope/redirect/consent v1, demo confirm một nguồn, chống trùng; POC singleton API-worker |
| Thanh | Chốt chat/local documents; thử stream/OCR/PDF và thu thập khả năng Android/RAM/pin/nhiệt | Contract content/device v1; demo trích chữ và bảng support/unknown trên thiết bị |
| Phát | Chốt AI provider/flags/push; POC Codex theo cách Hermes bằng tài khoản ChatGPT của nhóm; thiết kế VPS/TLS/CI/MR, mount/retention và ngân sách | Provider fake + schema; kết quả POC Codex (stream/tool-call/429/embedding); pipeline plan và owner config Firebase; checklist build/release |

RAG: Thanh chốt chunk/page/citation và UI states; Phát chốt retriever/index/version/TTL/budget; Tâm chốt loại job và handler registration. Đầu ra: contract v1 + fake tương ứng, mỗi người chỉ sửa vùng mình.

Chuẩn bị tài khoản/khóa ký/người thử và quyền nộp store từ đầu. Không tự ký thỏa thuận/thanh toán hoặc công bố đã phát hành.

## Tuần 2 — Lõi độc lập

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Calendar connect/select/draft/API create/operation lookup và cache/refetch; cloud outbox/quota/consumer | Google/local không double-write; unknown/offline đúng; ≥12 job, tổng ≤3 active và singleton |
| Thanh | Chat UI/API stream/SQLite; chọn tệp/OCR/preview, policy tiết kiệm | Demo chat lưu local; test partial/cancel/giới hạn tệp và device unknown |
| Phát | GeminiAdapter timeout/budget/schema; CodexAdapter (đăng nhập/refresh kiểu Hermes, chọn bằng `AI_PROVIDER`); CI tests/build/MR gate, VPS private DB/Redis/TLS | Gemini chạy local, Codex chạy trên server demo; CI gate thật và deploy preflight; không fake pipeline |

RAG: Thanh có chunking/provenance tests; Phát có POC embedding/truy xuất trên ≤100 đoạn và số đo; Tâm ghép handler fake vào queue chung. Không đạt budget/latency thì giảm corpus, không thêm consumer.

## Tuần 3 — Lịch, tài liệu và nền vận hành

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Confirm/journal/lịch đích/timezone; hoàn thiện cloud durable budget/due time, lease/fencing, checkpoint resume, deadline/result; ghép processor đúng owner; worker health và bounded shutdown/recovery | Draft lưu native; job thật hoàn tất; tests kill/restart/Redis loss/unknown commit/stale writer; cloud tổng ≤3 executions gồm lần đầu, shared active ≤3 |
| Thanh | PDF chữ/quét/render/OCR, edit content; queue mobile và xử lý file/RAM lỗi | Bộ PDF lỗi/đúng, tiến độ/hủy/release tài nguyên; chat nhận SelectedContent |
| Phát | CD candidate/mount/start/readiness, provider safety; push FE/BE binding/quyền/token | Candidate fail giữ active; Notifications tests và UI denied/unconfigured |
| Nam | Lập data inventory/data flow; soạn Privacy Policy và Terms bản đầu; tạo manifest ca mẫu và validator offline nhỏ | Bảng local/server/provider/TTL/xóa có chủ feature xác nhận; policy Draft có nguồn/ngày và unknown; validator + tests ID trùng/thiếu trường, không tự gọi AI |

RAG: Thanh có UI tài liệu/indexing/citation + chat caller; Phát có index idempotent/retrieval/allowlist và cleanup hooks; Tâm ghép handler thật. Đầu ra: tests độc lập và kiểm không vượt tổng 3 active.

Bổ sung ngày 23/10: theo [worker recovery spec](worker-recovery-spec.md), ưu tiên retry/resume → health/stop có giới hạn → processor thật → fault/E2E evidence. PR #16 đã merge phần nối, không đồng nghĩa tuần 3 đã nghiệm thu. Ở baseline main32a2e81, document job hết lease chuyển failed và processor còn thiếu; nhánh tuần3 bổ sung phần này, bằng chứng/giới hạn trong [bàn giao](tam-week3-worker-handoff.md). Tâm tự chốt hợp đồng và làm orchestration text -> bản nháp lịch, dùng exports OCR/SelectedContent và AiGateway đã có, không chờ Thanh/Phát chốt lại hoặc tự viết lại module hai bạn. Phát giữ Compose/CD, Thanh/Phát nghiệm thu phần sở hữu; không đổi deadline hai bạn. Không copy concurrency/budget5 của Listing. WR-AC-01–09 là checklist bổ sung, chưa tự đánh dấu live đạt.

## Tuần 4 — Demo end-to-end

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Cloud UI consent/result/import; Calendar webhook/incremental sync và scheduler renew/reconcile; Auth/Profile integration | Đóng app lấy kết quả; Google đổi ngoài app/refetch, local observer, webhook mất/trùng/410 tests |
| Thanh | Chat tool-call qua exported action; documents local completion/error; offline | 20 câu hỏi chuẩn, stream lỗi/hủy; OCR → sửa → mở cloud/lịch không copy feature |
| Phát | Push sender/tap/refetch và kiểm Android; admin flags/audit/RBAC; report AI UI/API | Push device thật nếu đã có quyền/config; report endpoint + receipt; admin MVP |
| Nam | Hoàn thiện policy EN/VN sau review; soạn disclosure/consent và hướng dẫn xóa/ngắt kết nối; làm Help/FAQ offline và tự nối vào app | Nội dung khớp từng luồng thực tế, được chủ feature duyệt; Nam làm code/test Help, route và điểm mở, kiểm mở/đóng/quay lại và regression navigation; không thêm API/quyền hoặc tự sửa consent logic của người khác |

RAG: Thanh demo hỏi đáp/mở nguồn; Phát trả ngữ cảnh và kiểm nguồn theo owner/version. Demo chung một tài liệu, có thiếu nguồn; không chuyển ngầm sang chat thường.

Tâm chuẩn bị AAB từ pipeline Phát; cả bốn bàn giao evidence phần mình. Chủ tài khoản quyết định nộp bản thử, không giao thủ tục cho Nam.

## Tuần 5 — Thích nghi và phục hồi

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Calendar reminders/unknown-write/disconnect/cache retention; cancel/delete/TTL cloud | Không ghi/nhắc trùng; OAuth revoke, cache cleanup, pagination và connection-generation race tests |
| Thanh | Điều chỉnh DevicePolicy theo RAM/pin/nhiệt/version/network; queue/recovery | Pause/resume/unknown/fallback có test; không tự đẩy lên cloud. Bảng đo 3 nhóm máy thật đã bỏ khỏi phạm vi (cập nhật 14/11/2026) |
| Phát | CD manual/auto rollback/catalog ≤5; push dedupe/retry/invalid token/session revoke | Demo rollback và retention; push lỗi không làm job failed, không gửi phiên cũ |
| Nam | Chuẩn bị Data safety nháp, danh sách SDK/quyền và nội dung trang privacy/support/deletion; bổ sung CLI tổng hợp kết quả JSON/CSV | Khai báo có dẫn chứng từ chủ feature/build; Phát host nội dung đã duyệt; CLI xuất tỷ lệ/P50/P95/số mẫu/unknown, tests số học và file sai; không tự thu sensor |

RAG: Thanh kiểm sửa/đổi tài liệu và citation UI; Phát kiểm TTL/delete/cache/model-version; Tâm kiểm cancel/restart index trong runtime. Đầu ra: không hồi sinh index cũ, cleanup evidence.

## Tuần 6 — Bảo mật và cửa hàng

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Auth/account deletion và lịch/job ownership; singleton qua deploy; ký app | Negative Auth/job/calendar tests; Google deletion gap giải quyết trước store |
| Thanh | Document/chat injection/safety/UI accessibility/disk/OOM; khai báo dữ liệu local | Fault matrix local/chat, font lớn/keyboard/EN-VN bằng test tự động; không yêu cầu evidence máy thật hay đo RAM (cập nhật 14/11/2026) |
| Phát | Admin MFA/CSRF/audit; mount/post-switch/restore-failure drills, release SDK/16 KB/dependencies | CI/release checklist, rollback runbook, privacy/push/backend data map |
| Nam | Đối chiếu policy/Data safety với bản build, URL và luồng xóa thực; sửa copy/Help của mình, kiểm EN/VN/font lớn; hoàn thiện allowlist đầu ra CLI | Ma trận khai báo–hành vi–bằng chứng và mục chưa đạt; regression tests/ảnh UI, không token/email/nội dung riêng tư; chủ dự án duyệt, Nam không tự nộp Console |

RAG: Thanh kiểm injection/hiển thị an toàn và consent; Phát kiểm cross-owner/retrieval/citation giả/budget; Tâm kiểm fencing/revoke. Thêm embedding provider/dữ liệu dẫn xuất vào privacy/data safety.

Không gọi test mock là nghiệm thu FCM/provider/Calendar thật; không cắt auth/consent/confirm/delete/TTL để chạy kịp.

## Tuần 7 — Đo nghiệm thu

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | 20 ca lịch (≥10 từ ảnh), worker crash/recovery/concurrency/TTL; 30 phiên thử | Độ đúng ≥18/20, 100% ghi có xác nhận; worker evidence và 30 phiên |
| Thanh | Bộ 20 câu hỏi/đáp án/đoạn chuẩn và hàm chấm AC-16; OCR/PDF; 30 phiên thử | Dataset + scorer có test. So adaptive/cố định đo RAM/pin trên máy thật đã bỏ khỏi phạm vi (cập nhật 14/11/2026) |
| Phát | Provider budget/FCM delivery/admin/CI/CD/retention; 30 phiên thử | Chi phí/delivery/health/rollback evidence, ≤5 image và 30 phiên |
| Nam | Chạy10 phiên độc lập; tổng hợp số liệu bằng CLI, quay video; kiểm hướng dẫn/FAQ/policy khớp demo, ghi lỗi và giới hạn | Tổng nhóm100 phiên không đếm trùng; bảng tỷ lệ/latency có mẫu số và measurement IDs; video không PII; policy thay đổi phải review lại, không nghiệm thu kỹ thuật thay chủ feature |

RAG: Thanh chuẩn bị bộ 20 câu hỏi/đáp án/đoạn chuẩn và đo UI; Phát đo retrieval/đúng nguồn/chi phí theo AC-16. Đầu ra: bảng kết quả thật, không dùng mock làm số nghiệm thu.

Mục tiêu tổng ≥100 phiên trên 3 nhóm máy, ≥98% không crash; định nghĩa phiên/mẫu đo rõ, không tự khẳng định công sức ba người bằng tuyệt đối.

## Tuần 8 — Khóa bản và bàn giao

| Người | Công việc | Đầu ra |
| --- | --- | --- |
| Tâm | Khóa Auth/Profile/lịch/job/worker, root wiring và AAB | Source/test/video lịch-worker-auth; build đã ký, cấu hình/giới hạn |
| Thanh | Khóa chat/local documents/device policy, video các ca lỗi | Source/test/video OCR-chat, dataset; không bàn giao số đo RAM/pin máy thật (cập nhật 14/11/2026) |
| Phát | Khóa AI/admin/push/CI/CD; tổng hợp build/store gate và bàn giao VPS | Source/test/video push/rollback, runbook vận hành/chi phí/trạng thái release |
| Nam | Chốt Help/CLI/tests, bộ policy đã duyệt và hướng dẫn sử dụng/xóa/hỗ trợ; hoàn thiện báo cáo/slide/video, ma trận bằng chứng và lịch sử phiên bản | Chạy lại bảng từ dữ liệu ẩn danh; links thật được kiểm, phân biệt Draft/Approved/Published; hạn chế/ca lỗi và đóng góp code theo commit; không thêm tính năng hoặc tự công bố tuân thủ |

RAG: Thanh bàn giao chunking/chat/citation UI và dataset; Phát bàn giao rag-core/API/test, model/version/TTL/budget; Tâm khóa wiring queue. Đầu ra ghép chung video RAG nhưng source vẫn ba vùng riêng.

Nam chịu trách nhiệm soạn/duy trì policy và hướng dẫn, biên tập báo cáo/slide từ nội dung đã duyệt, kiểm thử Help/CLI và10 phiên được giao. Chủ feature chịu trách nhiệm xác nhận kỹ thuật; chủ dự án duyệt cam kết/nội dung công bố, chủ tài khoản quyết định nộp store/OAuth. Nam không tự suy luận số liệu hoặc thay chủ feature nghiệm thu nghiệp vụ/native/provider. Nếu chưa được duyệt store, bàn giao AAB/bản thử và lý do, không báo đã phát hành.

## Cân tải và thu hẹp

Chốt bổ sung12/10, mở rộng vai trò Nam21/10: Tâm native Calendar E-60–64 và admission batch3 files/25MB + quota reservation/worker tuần tự; Thanh DevicePolicy E-65, attachment UI/OCR validation/lock và benchmark AC-24–25; Phát GeminiAdapter cho local và CodexAdapter theo cách Hermes cho demo giảng viên (tuần 7 tổng duyệt demo bằng Codex, checklist đăng nhập/quota). Cập nhật 13/12/2026: GPT qua Codex là model chính, Gemini Free qua API là dự phòng và embedding; Groq không dùng. Tâm wiring handler từ contract Phát, không thêm worker; Nam sở hữu Help/CLI và tổng hợp nguồn/policy/evidence đã duyệt. Không hứa private-data production trên Gemini Free; cấu hình Codex chỉ dùng cho demo, không đưa vào bản phát hành public.

Calendar policy/quota theo spec BR-33–37, E-54–59, AC-20–22: Tâm sở hữu shared admission/cooldown/dirty/recovery và export/cleanup end-to-end; Phát hỗ trợ Redis vận hành, quota/billing alerts, domain/client/project môi trường và incident runbook, không sửa chồng Calendar feature. Nam tổng hợp policy/evidence được chủ dự án duyệt; Console ToS/Privacy/OAuth verification cần chủ dự án xác nhận thật. Không thêm service/consumer/collection theo user; chưa có evidence thì giữ release blocked.

- Tâm tăng tải vì Calendar OAuth/API/webhook ngoài native + cloud runtime; Auth/Profile chỉ bảo trì, không thêm admin/push. Calendar MVP 1 connection/1 owned calendar, create + nhận thay đổi ngoài; API/refetch trước webhook/scheduler. OAuth verification/POC bắt đầu tuần 1, không dồn cuối kỳ.
- Thanh có mobile/native OCR/PDF/DevicePolicy, chat BE/FE và ingestion/citation RAG; không nhận embedding/index hoặc runtime Tâm.
- Phát thêm embedding/retrieval RAG nên tải tăng; CI/CD vẫn ưu tiên, admin chỉ boolean flags/audit/status, push chỉ job-ready. Cắt dashboard/polish, không targeting/analytics hoặc kho RAG dài hạn. Không khẳng định tải bằng tuyệt đối trước ước lượng ticket tuần 1.
- Tuần 1 ước lượng từng ticket, ghi giờ thực tế hằng tuần và dành khoảng 20% cho review/tích hợp. Nếu lệch tải, cắt polish/stretch hoặc chuyển cả feature kèm owner một lần; không chia lẻ file cho hai người.
- Cắt DOCX/voice/widget trước; cloud chỉ text đã trích nếu raw PDF quá tải. Tắt nhận cloud mới nếu owner/outbox/TTL/delete chưa an toàn, không thay bằng HTTP dài rồi quảng cáo thoát app vẫn xử lý.
- Chốt 12/10/2026 thay Calendar native-only: Google API là nguồn chuẩn Google, native là nguồn chuẩn thiết bị, không cầu sync hai chiều. Phát chỉ hỗ trợ domain HTTPS/OAuth deployment và FCM contract; Calendar feature/scheduler vẫn Tâm. Không thêm consumer; không tự bỏ security/store gate để kịp 8 tuần.
- Mọi thay đổi qua MR theo mẫu, evidence đã ẩn dữ liệu; không commit credentials hoặc sửa ngoài vùng mình.

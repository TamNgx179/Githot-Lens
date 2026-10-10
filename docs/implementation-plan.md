# Kế hoạch triển khai trong 8 tuần — Githot Lens

### Bổ sung hồ sơ/UI/push vào các tuần hiện có — 09/10/2026

| Tuần | Tâm — hồ sơ và nền UI | Thanh — push fullstack | Phát — lịch/triển khai |
| --- | --- | --- | --- |
| 1–2 | Tokens/Paper/navigation, Users PATCH/avatar/DTO, contract thiết bị | UI toggle/permission, Notifications API/service, mock FCM tests | Firebase Android/FCM runtime config, phân biệt nhắc local/push |
| 3–4 | Profile/password/delete/link, EN/VI, theme SQLite và tests | Token/session/rotation/logout binding, tap + fallback, kiểm máy thật | Native reminder/OS refresh, build quyền/SDK; không nhắc trùng |
| 5–6 | Font lớn/dark/safe-area/keyboard, thumbnail/privacy | Job-ready/outbox/dedupe/retry ≤3 qua consumer chung concurrency 5; offline/denied | CI/config FCM, CD không tạo worker thứ hai |
| 7–8 | Khóa UI/profile tests và bằng chứng mobile | Delivery/tap/revoke, khai báo token và fallback | Bằng chứng nhắc lịch/deploy/store, policy URL/credentials ngoài Git |

Tâm giữ `features/profile`, `shared/preferences`, root/navigation, Users schema embedded devices. Thanh giữ `features/notifications` FE/BE + processor thông báo, gọi contract Users/session; schema/root yêu cầu Tâm ghép. Phát giữ local reminders và `deploy/**`, không sửa hai feature trên. Processor chưa có runtime; không coi package/service mock là delivery thật. Nam vẫn docs/báo cáo cuối, không thêm gói kỹ thuật.


Ngày 08/10/2026 · Kế hoạch nghiệm thu; Auth BE/session/UI/native Google đã có code và test local; Google/SMTP/native thật chưa nghiệm thu, các feature khác còn triển khai. Nhóm có **3 người làm kỹ thuật: Tâm, Thanh, Phát**. **Nam chỉ phụ trách docs, báo cáo và slide cuối kỳ**, không nhận nhiệm vụ lập trình, kiểm thử kỹ thuật, vận hành, tuyển người thử hoặc thủ tục cửa hàng. Cả ba làm fullstack theo tính năng riêng; mỗi phần code có một chủ sở hữu, tích hợp qua hợp đồng; thời gian duyệt cửa hàng vẫn là yếu tố bên ngoài.

## Thứ tự thực hiện

Thử nền tảng/đọc chữ/lịch/xác thực → trò chuyện và SQLite → ảnh/tài liệu/PDF → công cụ lịch và xác nhận → thích nghi thiết bị/mất mạng/nhắc việc → bảo mật và phát hành → đo kiểm → bàn giao.

Tài khoản cửa hàng, người kiểm thử, khóa ký và quyền riêng tư chuẩn bị từ tuần 1. Mọi thay đổi code/docs phải tạo MR/PR, điền đủ [mẫu MR](mr-template.md) và có review; không push trực tiếp main. Mỗi tuần có trình diễn trên máy thật, bằng chứng đã ẩn dữ liệu cá nhân và cập nhật trạng thái thực tế.

Phạm vi đã chốt: giữ lõi PDF 1.1 (lịch native, OCR/PDF trên máy, thích ứng thiết bị), bổ sung job tài liệu dài có consent bằng Redis/BullMQ và worker riêng. Không Google Calendar OAuth/REST/webhook hoặc sync worker lịch; Google đăng nhập chỉ phục vụ danh tính. Làm mới lịch thuộc Phát; chat/hàng đợi AI mobile và tài liệu local/cloud thuộc Thanh; nền job/outbox server, Auth và admin thuộc Tâm. Phát sở hữu AI adapter dùng chung và deploy hạ tầng.

Chỉ có một luồng job tài liệu với mục đích tóm tắt hoặc đề xuất bản nháp, không thêm RAG/vector DB, push bắt buộc hay OCR engine server riêng. MongoDB/Redis/volume tệp riêng làm tăng vận hành; cần POC tuần 1–2 và mốc demo tuần 4. Nếu chưa đạt, báo thay đổi phạm vi thay vì tuyên bố có worker chỉ từ mock.

## Nguyên tắc cân tải

Chia thành ba gói: **Tâm — tài khoản/quản trị/nền worker; Thanh — hội thoại/tài liệu; Phát — lịch/AI/triển khai**. Chuyển chat từ Tâm sang Thanh, chuyển admin/flags từ Thanh sang Tâm: mỗi người tập trung một cụm có quan hệ chặt, không vừa làm nhiều cụm rời rạc. Auth BE/session đã có code; Tâm hoàn thiện và kiểm chứng, không triển khai lại từ đầu.

Mục tiêu công sức còn lại gần 1/3 mỗi người, cùng quỹ thời gian; chưa có số giờ thực tế để khẳng định bằng tuyệt đối. Tâm có tải bảo mật/runtime nhưng được tái dùng Auth đã có; Thanh có hai luồng mobile khó nhưng dùng chung nội dung/pipeline và không phải làm admin; Phát có lịch native và triển khai nhưng không viết chat/processor/runtime. Admin chỉ flags/audit/trạng thái đọc; không dashboard nâng cao. Cloud chỉ một pipeline giới hạn; không RAG hay OCR engine server riêng.

Một bảng công việc/đầu ra mỗi tuần, không tính thêm bảng phụ. Từ tuần 2 dành khoảng 20% quỹ thời gian cho review/tích hợp/lỗi. Mỗi người chỉ nhận một mốc chính và phần hoàn thiện trong gói mình; cuối tuần đo công sức còn lại, điều chỉnh mốc/phạm vi nếu lệch, không giao sửa chung file. Cả ba cung cấp ảnh/video/privacy và tuyển/theo dõi người thử; mục tiêu 100 phiên tuần 7 chia 34/33/33. Nam chỉ biên tập tài liệu/báo cáo/slide từ bằng chứng nhóm bàn giao.

## Tuần 1 — Chốt phạm vi và thử công nghệ

- Xác nhận đối tượng từ 18 tuổi, ngân sách AI, Android-only, lịch hệ thống và tiêu chí môn học.
- Tạo khung Expo, máy chủ NestJS, định nghĩa dữ liệu chung và cấu hình kiểm tra tự động; cố định phiên bản sau thử tương thích.
- Cài lên máy yếu; đo bộ nhớ/hệ điều hành; thử nhận dạng chữ tiếng Việt, xác nhận tạo lịch và xử lý một trang PDF.
- Thử câu trả lời xuất hiện dần và xác thực Play Integrity qua bản cài phân phối thật.
- Kiểm mức API đích 36, trang bộ nhớ 16 KB và thiết bị Android thực tế.
- Phác thảo màn hình và trạng thái lỗi; chuẩn bị tài liệu quyền riêng tư, dữ liệu mẫu và ít nhất 12 người kiểm thử nếu thuộc diện bắt buộc.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | Rà Auth/scaffold đã có; chốt contract phiên/RBAC, admin/flags và JobRuntime/outbox. | UI Auth mẫu; contract Auth/flags/runtime v1, danh sách phần còn thiếu. |
| Thanh | Chốt UI/API chat và tài liệu; thử stream, OCR/PDF native, nội dung chọn và consent. | Demo chat/OCR/PDF; contract chat/tài liệu/processor v1. |
| Phát | Thử UI/API lịch native; chốt tool/provider schema, AI adapter và kế hoạch VPS/CD/MR. | Demo lịch xác nhận; contract lịch/AI/deploy, giới hạn tài nguyên/chi phí. |

Đầu ra lịch bổ sung của Phát: thử Google → kho lịch OS → Lens bằng tài khoản kiểm thử tự cấu hình trên máy; ghi điều kiện bật/tắt sync và khả năng tín hiệu native, chốt hợp đồng `refreshCalendar()`/snapshot. Tâm cung cấp sự kiện foreground, không triển khai logic lịch thay Phát.

Điều kiện hoàn thành: bản phát triển chạy trên máy thật, đọc chữ/tạo lịch có xác nhận hoạt động thử, xác thực có hướng thực hiện rõ. Những việc trả phí hoặc ký thỏa thuận phải được cho phép trước.

## Tuần 2 — Trò chuyện, dữ liệu trên máy và máy chủ

- Giao diện trò chuyện: bàn phím, vùng an toàn, định dạng chữ, sao chép, sáng/tối, hỗ trợ tiếp cận.
- Lưu hội thoại, tin nhắn, yêu cầu chờ và sự đồng ý trong SQLite; thử xóa dữ liệu.
- Kết nối Gemini trả phí khi được phê duyệt; chưa được duyệt thì dùng dữ liệu tổng hợp.
- Kiểm xác thực, chống gửi lại bằng chứng, hạn mức và chi phí; không ghi nội dung vào nhật ký.
- Thử dữ liệu trả về bị chia nhỏ, hủy, cấu trúc sai và kết quả đến muộn.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | UI register/login vào ngay, không mail xác minh; FlagReader/default và POC transaction/outbox/worker riêng. | Đăng ký cấp phiên/duplicate/rollback tests; flags an toàn mặc định; test nhận job bền vững/kill-publish. |
| Thanh | Chat/API stream/lịch sử SQLite; chọn tệp/OCR, upload-submit-status nối fake processor. | Demo chat và tài liệu; tests stream hủy/quyền/giới hạn/cloud-off. |
| Phát | UI sửa draft/timezone/Tools API; adapter dùng ở API và worker; Compose/TLS/mount/deploy lock. | Demo lịch/provider; cấu hình hai process với giới hạn tài nguyên và mount probe. |

Điều kiện hoàn thành: ít nhất 18/20 câu hỏi thông thường hoàn tất; bằng chứng hợp lệ được nhận, bằng chứng sai bị chặn; không có khóa AI trong ứng dụng; hủy/xóa không làm dữ liệu xuất hiện lại.

## Tuần 3 — Ảnh, tài liệu và PDF

- Camera, trình chọn tệp, sao chép có giới hạn và kiểm loại/kích thước.
- PDF trên Android: lấy chữ nếu hệ điều hành hỗ trợ, nếu không thì chuyển từng trang thành ảnh rồi nhận dạng.
- Tiến độ, hủy, giải phóng tài nguyên, xem và sửa chữ đã đọc trên Android.
- Phương án gửi phần được chọn lên mạng có đồng ý rõ ràng và dọn tệp tạm.
- Đo ban đầu trên ba nhóm máy; thử PDF hỏng, thiếu bộ nhớ và hết dung lượng.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | Google login fullstack; runtime dispatcher/lease/fencing/quota/deadline/retry hữu hạn. | Google login thử; tests runtime/restart/DB-Redis; admin Auth/MFA contract. |
| Thanh | Chat nhận nội dung/queue; PDF/pipeline checkpoint/result và UI sửa/lấy kết quả. | Job dài chạy thật; tests RAM/TTL/DB-volume race và queue mobile. |
| Phát | Lịch đích/tool-call; provider timeout/budget/schema; CI tests/build/kiểm mẫu MR. | Lịch nhận draft; tests timezone/provider; CI/MR gate có bằng chứng. |

Điều kiện hoàn thành: ảnh/PDF/TXT/MD dùng được theo phạm vi, giới hạn 3 tệp/10 MiB và tình huống lỗi được kiểm. Nếu bỏ PDF trên máy, phải xin duyệt thay đổi và sửa tiêu chí nghiệm thu.

## Tuần 4 — Công cụ lịch và bản kiểm thử giới hạn

- Đọc lịch trong khoảng được cấp quyền, mặc định chỉ dùng bận/rảnh.
- AI đề xuất bản nháp, sửa ngày/giờ/múi giờ/lịch đích và xác nhận từng sự kiện.
- Lưu nhật ký thao tác; kiểm bấm hai lần, xác nhận cũ, ứng dụng đóng sau ghi và kết quả chưa rõ.
- Kiểm quyền bị thu hồi, lịch chỉ đọc, không tài khoản Google và biểu mẫu hệ thống.
- Báo cáo nội dung trong ứng dụng, nơi tiếp nhận thật, chính sách quyền riêng tư và khai báo bản thử.
- Bắt đầu đợt kiểm thử giới hạn trên Google Play; theo dõi người tham gia liên tục và phản hồi.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | UI quên/reset/đổi mật khẩu, refresh/logout; admin flags/audit/MFA; ghép exports và AAB thử. | Demo Auth/admin an toàn; stale flags/audit tests; AAB tích hợp. |
| Thanh | Hoàn thiện chat/consent/job UI/API/import; nối tool dispatcher theo contract lịch. | Demo đóng app sau 202 rồi lấy kết quả; import không trùng, chat → draft. |
| Phát | Lịch xác nhận/journal/làm mới; báo cáo nội dung UI/API; CD candidate health. | 20 ca lịch/báo cáo; job → xác nhận → lịch OS; CD fail giữ active. |

Đầu ra bổ sung của Phát: `CalendarRefreshCoordinator`, mốc foreground/vào lịch/kéo làm mới/trước xác nhận, snapshot chỉ trong bộ nhớ và nhãn thời điểm đọc trên máy. Test sửa/thêm/xóa từ Google sau khi OS đã nhận, local/tắt sync/thu hồi quyền; không có API sync Google trên server.

Điều kiện hoàn thành: ít nhất 18/20 ca lịch đúng, tối thiểu 10 ca từ ảnh; mọi ghi lịch có xác nhận. Có bản AAB và hướng dẫn kiểm thử; không phát bản có lỗi bảo mật nghiêm trọng.

## Tuần 5 — Thích nghi, mất mạng và nhắc việc

- Điều chỉnh xử lý theo bộ nhớ/pin/nhiệt/mạng từ số liệu đo.
- Tạm dừng/tiếp tục/hủy; gửi tuần tự yêu cầu chờ khi mở ứng dụng và có mạng.
- Hỏi lại nếu yêu cầu hết hạn hoặc sự đồng ý bị thu hồi.
- Mỗi sự kiện chỉ có một cơ chế nhắc; xử lý quyền thông báo và lịch bị sửa bên ngoài.
- Xóa toàn bộ dữ liệu đủ tệp/bản nháp/hàng đợi/nhắc việc và chặn kết quả muộn.
- Duy trì kiểm thử giới hạn, không làm gián đoạn thời gian tham gia bắt buộc.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | Account deletion/partition user; runtime cleanup/reconciliation/tombstone/drain; admin trạng thái đọc. | Tests xóa/cross-user/TTL/crash/compatibility; admin không có rollback. |
| Thanh | Chat/offline/hủy/xóa; DevicePolicy/recovery; job cancel/delete/revoke offline/import atomic. | Máy yếu ổn định; ca JOB-25–34; chat/tài liệu không hồi sinh dữ liệu. |
| Phát | Nhắc/lịch không trùng; catalog ≤5 image; manual rollback trên CD và auto rollback/journal. | Tests lịch sửa ngoài; demo rollback CD; queue/heartbeat/storage metrics. |

Đầu ra bổ sung của Phát: đối chiếu mã sự kiện khi dời ngoài khoảng/xóa, nhắc riêng không bị nhân đôi, listener nếu thử được và fallback đọc lại nếu không. Kiểm app đóng trong lúc Google thay đổi; phân biệt độ trễ Google → OS với độ trễ OS → Lens, không cam kết cập nhật tức thời.

Điều kiện hoàn thành: xử lý đúng trên ba nhóm máy, không ép gửi tài liệu lên mạng, không mất tin nhắn âm thầm. Đợt kiểm thử giới hạn bắt đầu chậm nhất tuần 5 nếu còn mục tiêu xin phát hành trong 8 tuần.

## Tuần 6 — Củng cố bảo mật và chuẩn bị cửa hàng

- Kiểm yêu cầu lặp, tranh hạn mức, máy chủ khởi động lại và giới hạn chi phí toàn hệ thống.
- Báo cáo/tiếp nhận/xử lý/xóa hoạt động thật; có người vận hành.
- Kiểm thư viện, quyền, 16 KB, ký ứng dụng, sao lưu và yêu cầu SDK.
- Đối chiếu luồng dữ liệu thực với khai báo Google Play.
- Chuẩn bị trang quyền riêng tư, liên hệ hỗ trợ, mô tả và ảnh chụp bằng dữ liệu mẫu.
- Xin quyền phát hành chính thức nếu đã đủ điều kiện 14 ngày; không chờ đến tuần 8 mới bắt đầu.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | Củng cố Auth/admin MFA/session/CSRF/RBAC và runtime owner/idempotency; build/ký/SDK/16 KB. | AAB ứng viên; negative Auth/admin/runtime tests, checklist nền. |
| Thanh | Củng cố chat/tài liệu/native/processor; JOB-01–36, disk full/traversal/inflight; listing nháp. | Fault matrix; chat vẫn dùng được khi worker chết; OCR/PDF/privacy/listing. |
| Phát | Củng cố lịch/báo cáo/provider; CD mount/start/post-switch/restore lỗi; backup/Redis/limits. | Tests lịch/AI và rollback/restore drills; runbook VPS/CD. |

Điều kiện hoàn thành: không còn lỗi bảo mật/quyền riêng tư quan trọng; máy chủ và quy trình vận hành được kiểm; ghi đúng trạng thái trên cửa hàng.

## Tuần 7 — Đo hiệu quả và kiểm thử nghiệm thu

- Dùng bộ ảnh/PDF/lịch cố định trên ba nhóm máy; đo thời gian, bộ nhớ, pin, dữ liệu gửi và độ trễ tạo bản nháp.
- So với cách xử lý cố định không thích nghi; ghi mẫu đo và điều kiện rõ ràng.
- Tối thiểu 100 phiên dùng thử, mục tiêu ≥98% không bị dừng đột ngột.
- Kiểm tiếng Việt, múi giờ, đổi giờ mùa hè, lịch cả ngày, nền ứng dụng, quyền, cỡ chữ, trình đọc màn hình và bàn phím.
- Kiểm lại 20 câu hỏi/20 ca lịch; tình huống lỗi dự kiến có tập riêng.
- Bỏ phần mở rộng còn lại, sửa lỗi ưu tiên và phản hồi Google Play.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | Đo Auth/admin/dispatch/recovery trên thiết bị thật; kiểm deletion; 34 phiên dùng thử. | Số liệu bảo mật/runtime/recovery; 34 bản ghi phiên và lỗi thuộc gói. |
| Thanh | Đo chat/OCR/PDF/local-cloud/queue/TTL và accessibility; 33 phiên dùng thử. | Số liệu chat/tài liệu, xóa qua rollback; 33 bản ghi phiên và lỗi thuộc gói. |
| Phát | Đo lịch/AI/chi phí/uptime; retention/MR gate/shared-host failures; 33 phiên dùng thử. | Số liệu lịch/AI/CD; bằng chứng ≤5 image và 33 bản ghi phiên. |

Điều kiện hoàn thành: bằng chứng có thể lặp lại; không ghi trái phép, bỏ qua sự đồng ý hoặc lộ khóa; không còn lỗi nghiêm trọng trong luồng phát hành.

## Tuần 8 — Bản nghiệm thu và bàn giao

- Cố định phiên bản; tạo AAB đã ký, ghi dấu kiểm và cấu hình máy chủ đã xác minh.
- Quay trình diễn: ảnh → đọc chữ → sửa bản nháp → xác nhận → mở lịch; thêm mất mạng, từ chối quyền và báo cáo.
- Báo cáo bối cảnh, kỹ thuật di động, kiến trúc, số liệu, bảo mật và giới hạn; đối chiếu tiêu chí môn học.
- Nộp cửa hàng khi được cho phép và đủ điều kiện; phân biệt đang thử/đã nộp/đang duyệt/đã duyệt/đã phát hành.
- Nếu chưa có quyền phát hành: bàn giao bản thử, AAB, lý do và bước tiếp theo; không báo đã phát hành.
- Bàn giao ngân sách, khóa, báo cáo, thời hạn lưu, hỗ trợ và phương án khi bản mới lỗi.

### Phân công fullstack theo tính năng

| Người | Công việc trong tính năng sở hữu | Đầu ra cuối tuần |
| --- | --- | --- |
| Tâm | Khóa Auth/admin/runtime/root; build ký và hướng dẫn dựng/test. | Source/test/video Auth-admin-worker, AAB; trạng thái còn thiếu. |
| Thanh | Khóa chat/tài liệu/job/mobile; video lỗi; ghép listing/hồ sơ do cả nhóm cung cấp. | Source/test/video chat-tài liệu; hồ sơ duyệt hoặc lý do chưa đủ điều kiện. |
| Phát | Khóa lịch/AI/CI-CD; demo manual-auto rollback và bàn giao vận hành. | Source/test/video lịch-AI-CD; evidence ≤5 image, chi phí và runbook. |

Điều kiện hoàn thành: Android chạy được, tài liệu và bằng chứng đầy đủ, biên nhận nếu đã nộp. Duyệt cửa hàng không được nghiệm thu bằng dự đoán; chỉ phát hành Google Play.

## Thứ tự thu hẹp phạm vi nếu trễ

1. Bỏ DOCX, tiện ích màn hình chính, bảng chia sẻ, giọng nói và tăng tốc nhiều trang.
2. PDF trên máy chưa đạt: giữ ảnh/TXT/MD trên máy, PDF trực tuyến có đồng ý; nhóm/giảng viên duyệt và sửa yêu cầu.
3. Bỏ thông báo riêng nếu nhắc của lịch hệ thống đủ; công bố giới hạn.
4. Hàng đợi AI chưa an toàn: giữ xem lịch sử/đọc chữ/thao tác thủ công, người dùng tự gửi lại; không mất nội dung.
5. Luồng trả lời dần chưa đạt: phản hồi đầy đủ theo phương án đã kiểm, công bố thay đổi; không giả hiệu ứng bằng bộ hẹn giờ.

Cloud job phải thu hẹp có kiểm soát: trước hết chỉ nhận văn bản đã trích trên máy, bỏ upload PDF gốc và giữ worker/tải kết quả độc lập. Nếu vẫn chưa đạt an toàn outbox/owner/delete/TTL, tắt tiếp nhận cloud mới, xử lý/dọn job đã nhận và xin duyệt hoãn cloud; giữ local/chat. Không âm thầm bỏ dọn dữ liệu hoặc thay bằng HTTP dài rồi vẫn quảng cáo thoát app được.

Không cắt xác nhận, nhận dạng chữ ảnh trên máy, thích nghi thiết bị, xác thực bản thật, bảo mật/quyền riêng tư và báo cáo nội dung rồi vẫn tuyên bố sẵn sàng phát hành.

Mọi thay đổi ghi rõ người duyệt, ngày, lý do và tiêu chí bị ảnh hưởng.

## Ba gói fullstack, một chủ cho mỗi vùng source

Mỗi người làm UI → logic/dữ liệu → API/DTO/schema → test của gói mình. Bảng dưới là **phân công mục tiêu**, không phải thay đổi kiến trúc hay khẳng định các module đã chạy.

| Người | Gói fullstack | Phần phụ trợ có chủ duy nhất |
| --- | --- | --- |
| Tâm | Auth/email/Google login, tài khoản/RBAC; admin UI/API/MFA, flags/audit/trạng thái chỉ đọc | Scaffold/root tích hợp, transport/session, SQLite connection; JobRuntime/outbox/dispatcher/lease/cleanup và worker entrypoint |
| Thanh | Chat/stream/lịch sử/offline; ảnh/tệp/OCR/PDF/DevicePolicy và cloud job từ UI/API tới processor | Storage/migration SQLite chat/tài liệu, upload/input/checkpoint/result/import và hàng đợi AI mobile |
| Phát | Draft/lịch native/làm mới/nhắc/journal; báo cáo nội dung UI/API | GeminiAdapter/schema tool/provider; VPS/TLS/CI/MR gate/CD, catalog ≤5 image và rollback |
| Nam | Docs, báo cáo và slide cuối kỳ | Không source, kiểm thử kỹ thuật hoặc vận hành |

Thanh sở hữu controller/service chat và tài liệu; Phát chỉ export adapter AI dùng chung, không triển khai nghiệp vụ thay Thanh. Tâm sở hữu hạ tầng worker; Thanh chỉ viết processor phân tích và API/UI tài liệu. API và worker vẫn là hai process/container riêng, không đổi thành microservice hoặc gộp worker vào API.

### Vùng source độc quyền

Đường dẫn bắt đầu từ root repo; các thư mục chưa có là kế hoạch, chưa di chuyển source trong lần chỉnh docs này.

| Chủ | Vùng sửa |
| --- | --- |
| Tâm | `apps/mobile/src/features/auth/**`; `apps/backend/src/features/{auth,users,oauth,rbac,mail,feature-flags,platform-admin}/**`; `apps/admin/**`; `packages/{job-runtime,feature-flags}/**`; `apps/worker/src/maintenance/**` và entrypoint/root worker |
| Thanh | `apps/mobile/src/features/{chat,documents}/**`; `apps/mobile/modules/documents/**`; `apps/backend/src/features/{chat,documents,document-jobs}/**`; `apps/worker/src/features/document-analysis/**` |
| Phát | `apps/mobile/src/features/{calendar,reports}/**`; `apps/mobile/modules/calendar/**`; `apps/backend/src/features/{tools,reports,ai}/**`; `packages/ai-provider/**`; `deploy/**` và workflow CI/CD/MR gate |

Ký hiệu `{a,b}` nghĩa là hai thư mục riêng, không phải tên folder thực. Source/tests/DTO/schema/index/migration của feature luôn cùng chủ.

**File dùng chung chỉ Tâm sửa:** manifest/lockfile workspace, cấu hình TypeScript/test nền, Expo config/entrypoint/navigation, backend main/root/health/infrastructure chung, worker main/root, SQLite connection và Auth transport/session. Phát cung cấp yêu cầu/lệnh CI/build/native; Thanh và Phát yêu cầu package hoặc wiring qua MR của Tâm, không tự sửa manifest/root. Dockerfile/Compose/deployer chỉ đặt trong `deploy/**` do Phát sửa. Cấu hình feature-specific đặt trong vùng feature, không sửa cấu hình nền thay nhau.

**Dữ liệu không đụng collection/table nhau:** Tâm quản lý Users/OAuth/AuthSessions/mail tokens/AdminSessions/flags/audit và JobMetadata/Outbox/lease/quota. Thanh quản lý chat/document SQLite tables, cloud input/checkpoint/result và schema tính năng tài liệu; gọi runtime storage service qua contract, không ghi thẳng JobMetadata. Phát quản lý calendar/reminder/journal/report schemas, release catalog/deploy journal. Dùng một MongoDB không có nghĩa cùng sửa schema; migration feature riêng, registry chạy migration do Tâm ghép.

### Tích hợp mà không sửa chéo

- Tuần 1 chốt contract version 1 và mock: Tâm export Auth/session/owner, FlagReader/default/freshness, JobRuntime/queue/storage/deletion; Thanh export SelectedContent/ChatEvent/DocumentJobResult; Phát export ToolCall/DraftRevision/CalendarService/AiProvider.
- Thanh gọi adapter AI và chuyển tool-call qua contract của Phát; không sửa calendar/provider. Phát dùng nội dung/result qua contract Thanh; không đọc SQLite/storage service tài liệu trực tiếp.
- Thanh export processor module; Tâm đăng ký vào worker root. Worker runtime xử lý queue/lease/retry, processor xử lý nội dung; cùng process worker nhưng khác vùng code và trách nhiệm.
- Thanh tự tích hợp Auth/FlagReader vào chat/documents của mình; Phát tự tích hợp vào tools/reports; Tâm không sửa controllers của hai người để thêm guard.
- Tâm ghép screen/module exports vào root, không sửa source feature. Có mock nên phát triển riêng trước; giữa tuần kiểm contract, cuối tuần demo tích hợp.
- Xóa tài khoản: Tâm phát yêu cầu xóa theo contract; Thanh và Phát tự triển khai consumer/hook xóa vùng mình. Quyền/consent/generation kiểm ở mỗi nơi thực thi, không đẩy hết vào root.
- Thay đổi contract phải có version tương thích và review bên dùng; chủ contract sửa file contract, bên dùng sửa file của mình trong MR riêng. Review không đồng nghĩa cùng edit. MR chạm ngoài vùng sở hữu phải tách và chuyển chủ file thực hiện.
- Không cam kết “không phụ thuộc nhau”: vẫn phụ thuộc contract, Auth/AI/runtime. Mục tiêu là **không sửa chung file hoặc nhận trùng nghiệp vụ**.

### Worker và đồng bộ

Tâm làm Auth/admin fullstack và nền queue server/outbox/dispatcher/cleanup/fencing. Thanh làm chat/OfflineQueueRunner và trọn UI/core/API/processor tài liệu, checkpoint, executor OCR/PDF local. Phát giữ CalendarRefreshCoordinator/journal/nhắc việc, adapter AI chung và deploy. Worker runtime và logic document processor thuộc hai vùng file riêng, không sửa chéo.

OfflineQueueRunner chỉ gửi AI chưa gửi khi app mở/có mạng, kiểm consent/expiry/generation; không cam kết khi app đóng hoặc tự gửi lại partial. CloudDocumentWorker lấy job đã tiếp nhận bền vững qua BullMQ và có thể tiếp tục lúc app đóng; không đồng nghĩa upload dở tiếp tục. Lịch unknown không vào queue để ghi lại; Google/iCloud do bộ đồng bộ tài khoản xử lý, không phải Redis.

Cloud job đã được người dùng duyệt cho bản mục tiêu; worker bắt buộc tách process/container khỏi API, retry hữu hạn và giới hạn tài nguyên. POC/lệnh test mới công bố khi source tồn tại, không coi tài liệu là đã chạy. Dọn cloud/revoke offline phải có biên nhận/trạng thái rõ; không giao nhiệm vụ vận hành kỹ thuật cho Nam.

### Mốc kiểm soát cloud

Yêu cầu 08/10/2026: Tâm làm singleton lease/fencing và consumer `concurrency: 5`; Thanh kiểm ≥12 job qua processor để active ≤5, UI phản ánh waiting; Phát khóa replicas=1, tài nguyên và CD drain/stop trước bật consumer mới. Tuần 2 chốt contract/cấu hình, tuần 3 kiểm giới hạn và instance trùng, tuần 6 diễn tập crash/deploy. Không thêm worker runtime trong API hoặc consumer maintenance thứ hai.

Cuối tuần 2 phải có POC API/worker hai process, transaction/outbox và giới hạn tài nguyên; cuối tuần 4 demo thoát app sau tiếp nhận 202 rồi lấy lại kết quả. Các đầu ra runtime, processor và deploy đã nằm trong bảng tuần tương ứng. Nếu không đạt, giảm upload gốc trước, không giảm local mobile/bảo mật/xác nhận.

### Tích hợp, tải công việc và phát hành

Cả ba tự kiểm UI/mobile/backend của feature và lưu bằng chứng cho Nam. Tâm làm Auth/admin/nền worker; Thanh làm chat/tài liệu/native/processor; Phát làm lịch/AI/hạ tầng. Đây là ba lát cắt nghiệp vụ, không phải ba tầng kiến trúc. Kiểm khả năng fullstack/React Native của cả ba tuần 1; thiếu thời gian thì giảm phần mở rộng, không chuyển việc kỹ thuật sang Nam.

Tâm chuẩn bị AAB/ký/checklist nền; Thanh ghép listing/hồ sơ/trạng thái cửa hàng; Phát chuẩn bị server/chính sách vận hành/báo cáo nội dung. Mỗi người tự làm ảnh/video, khai báo dữ liệu/quyền và tuyển/theo dõi người thử của feature mình; Thanh chỉ tổng hợp, không làm thay toàn bộ nhóm. Chủ tài khoản chỉ định tuần 1, duyệt thanh toán/thỏa thuận/khai báo/nộp; không mặc định được dùng bí mật/tài khoản của Phát.

## Bằng chứng cần lưu

Phiên bản/thư viện/thiết bị/bộ nhớ/hệ điều hành; dữ liệu mẫu/kết quả chuẩn; test và số phiên/lỗi; ảnh/network đã ẩn dữ liệu; journal lịch; owner/jobId/resultVersion đã giả danh; kill/restart/outbox/retry/race/TTL/storage cleanup; thời gian upload/chờ/chạy/tải riêng; chi phí; xác thực/quyền/16 KB; khai báo dữ liệu; mốc testing/store và runbook.

Không đưa dữ liệu cá nhân hoặc khóa thật vào kho mã.

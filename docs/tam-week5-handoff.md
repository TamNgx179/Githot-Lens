# Tâm — kế hoạch và bàn giao tuần 5

Cập nhật 13/11/2026. Phạm vi theo [bảng phân công](implementation-plan.md#tuần-5--thích-nghi-và-phục-hồi). Đối chiếu với bản `origin/main` đang có trong workspace (`2ce05ac`, PR #26) và thay đổi luồng AI chưa commit. Trước khi triển khai, fetch lại main và kiểm tra thay đổi của nhóm. Các mục dưới đây là kế hoạch và tiêu chí đóng việc, chưa phải biên bản nghiệm thu.

| Part | Việc của Tâm và hiện trạng trong code | Điều kiện hoàn tất |
| --- | --- | --- |
| 1. Nhắc lịch và phục hồi thao tác ghi | Kiểm lại nhắc lịch theo từng nguồn Google/thiết bị, UI khi nhắc lỗi nhưng sự kiện đã lưu. Đã có mutation journal, trạng thái unknown và giới hạn tác vụ ghi; kiểm đường tra cứu trước khi thử lại cho tạo/sửa/xóa, kể cả mất phản hồi và khởi động lại. | Không ghi hoặc nhắc trùng. Khi chưa xác định kết quả thì báo đang kiểm tra; ghi thành công nhưng nhắc lỗi phải báo kết quả một phần. Có test mất phản hồi, crash/restart và quyền nhắc lịch. |
| 2. Ngắt Calendar và vòng đời cache | Kiểm đường disconnect, đổi lịch, revoke OAuth, dọn cache và tác vụ cũ. Đã có generation và worker xử lý lịch không hoạt động; xác minh cơ chế chặn ghi lại dữ liệu cũ khi sync, phân trang hoặc webhook đến muộn. | App không đọc cache hết hạn hoặc của kết nối cũ. Test phân trang, 410, disconnect/reconnect khi đang sync, revoke lỗi rồi tiếp tục cleanup. Ngắt Lens không xóa sự kiện thật ở Google hay trên máy. |
| 3. Hủy, xóa và hết hạn tác vụ tài liệu | Đã có API hủy/xóa, runtime phía app và tests job. Rà soát từ UI đến worker và kho lưu trữ: queued/running/completed, worker đang ghi kết quả, quyền truy cập sau TTL và dọn vật lý. Kiểm cả bản nháp lịch sinh từ tài liệu. | Trạng thái phân biệt yêu cầu hủy/xóa với đã xong; không hiện hoặc mở lại kết quả đã hết hạn. Test restart, lặp yêu cầu, cleanup bị gián đoạn, owner khác và race khi worker hoàn tất. Ghi rõ TTL áp dụng và phần nào đã có bằng chứng dọn. |
| 4. RAG cancel/restart | Kiểm wiring index qua worker, không viết lại OCR, citation hay provider. Đã có RAG handler/test; cần kiểm hủy hoặc đổi phiên bản giữa chừng, lease cũ và restart. | Không hồi sinh index cũ, không tạo bản trùng, chỉ truy vấn đúng owner/version còn hiệu lực. Có ca xóa hoặc hủy khi đang chạy rồi mở lại app để kiểm. |
| 5. Bàn giao, deploy và nghiệm thu chung | Gom sửa tuần 5 với luồng Tài liệu → AI → form Lịch và ghi manifest bằng chứng bên dưới. Chỉ chạy deploy production sau khi các phần trước có kết quả, main xanh và build đúng cấu hình. | Ghi commit, CI/CD run, revision API/worker, build Android, smoke thật, giới hạn còn lại và hướng rollback. Không đánh dấu đạt chỉ dựa trên readiness hoặc test giả lập. |

Part 1 và 2 đi trước để khóa hành vi lưu/đồng bộ; Part 3 khóa vòng đời kết quả trước khi kiểm RAG ở Part 4. Part 5 là bước chung. Giữ nguyên phần và deadline của Thanh, Phát, Nam. Tâm bàn giao wiring Calendar/job; Phát hỗ trợ xác nhận cấu hình và revision trên VPS khi cần, Thanh hỗ trợ đối chiếu đầu vào từ tài liệu.

## Hồ sơ bàn giao

Dùng chính file này làm mục lục. Khi thực hiện từng part, điền bảng và gắn link PR/commit/test report; chỉ lưu ảnh hoặc log đã loại email, token, nội dung riêng tư và thông tin đăng nhập. Mỗi phần ghi hành vi đã sửa, cách tái hiện, kết quả mong đợi/thực tế, người nhận và vấn đề còn mở.

| Hồ sơ | Giao cho | Trạng thái |
| --- | --- | --- |
| Calendar: ma trận Google/thiết bị, nhắc lịch, unknown-write, revoke/cache và race | Nhóm tích hợp và QA | Chờ Part 1–2 |
| Tài liệu/RAG: ma trận trạng thái, TTL/cleanup, restart và xác minh không hồi sinh dữ liệu | Thanh và Phát | Chờ Part 3–4 |
| Release: commit, CI/CD, revision worker, build Android, kết quả smoke và rollback | Phát và nhóm | Chờ Part 5 |

## Part 4 — Nghiệm thu worker RAG

Backend test dùng worker dùng chung với Calendar, MongoDB replica set và Redis riêng. Embedding dùng dữ liệu tổng hợp và adapter xác định để tái hiện đúng thời điểm ngắt. Chạy lại bằng `npm run api:test -- cloud-jobs.spec.ts rag-index-handler.spec.ts`.

- Hủy hoặc xóa lúc đang tạo embedding: API không trả kết quả, dọn chỉ mục sau khi worker nhả lease. Khởi động lại worker và phát lại lượt giao cũ không gọi embedding thêm.
- Worker mất lease sau khi ghi chỉ mục và trước khi lưu kết quả: lần chạy kế tiếp dọn chỉ mục chưa hoàn tất. Trạng thái tác vụ là thất bại để người dùng có thể gửi lại.
- Sau khi phiên bản mới hoàn tất, dọn tác vụ cũ và phát lại thông điệp không làm mất hoặc nhân bản chỉ mục mới. Truy vấn thành công với đúng tài khoản và phiên bản; tài khoản khác hoặc phiên bản cũ nhận trạng thái không tìm thấy.

Khi nghiệm thu chung ở Part 5, kiểm tra luồng này bằng tài liệu thử trên Android và xác minh revision API/worker cùng cấu hình embedding trên VPS.

## Runbook deploy chung

1. Từ main mới, giữ các sửa đổi local đang chờ và đưa các phần cần phát hành qua PR. Chạy mobile typecheck/test, backend/worker tests, kiểm repository rules và smoke ở môi trường thử trước khi merge.
2. Sau khi CI xanh, theo dõi [workflow deploy](../.github/workflows/deploy.yml) cho đúng commit main. Kiểm readiness và đối chiếu API/worker đang chạy cùng bản phát hành dự kiến, worker nhận đúng purpose `calendar-draft`. Nếu thiếu quyền xác minh trên VPS, nhờ Phát cung cấp bằng chứng không chứa secret. Deploy backend không tự cập nhật Android; build hoặc cài bản mobile cùng đợt, trỏ API production.
3. Dùng tài khoản thử và tài liệu tổng hợp. Từ **Tài liệu → Dùng tài liệu → Tạo bản nháp lịch**, hủy consent một lượt và xác nhận không có job; lượt tiếp theo đồng ý, ghi nhận job từ queued/processing đến succeeded trên worker thật. Kiểm form mở đúng tiêu đề/ngày/giờ, trường thiếu vẫn trống, chọn lịch đích rồi lưu duy nhất sau xác nhận. Kiểm thêm nhiều đề xuất, không có đề xuất và quay lại sau khi đóng app.
4. Test webhook riêng bằng lịch thử. Đổi một sự kiện trên Google và chờ, tránh refresh hoặc chuyển foreground trong cửa sổ đo. Dùng bằng chứng server đã nhận webhook, worker đã sync và channel được gia hạn để phân biệt với foreground sync. Nếu chưa có quyền xem hoặc chưa đến lần renew thật, ghi là chưa xác nhận và nêu bằng chứng còn thiếu.
5. Nếu smoke lỗi, ghi phiên bản và bước lỗi, dùng quy trình rollback của CD với bản tốt đã biết. Kiểm lại readiness và tác vụ đang chờ sau rollback. Không xóa DB, volume, queue hoặc thao tác trên dữ liệu người dùng thật.

Trạng thái đầu kỳ: luồng AI → form đã có thay đổi local, TypeScript và 20 bài test UI đã đạt. Chưa xác nhận luồng mới với worker thật; chưa xác nhận webhook delivery và renewal thật. Không có đợt deploy nào được thực hiện khi lập kế hoạch này.


## Tiến độ Part 1 — 13/11/2026

Worker Calendar kiểm tra thời hạn lease trước khi gọi Google, đánh dấu thao tác đã có thể gửi và công bố kết quả tạo/sửa/xóa. Khi lease hết hạn trong lúc Google xử lý, lượt sau đọc lại sự kiện bằng ID đã ghi trong journal trước khi quyết định có cần gửi lại. Bộ test Calendar có ca tạo/sửa được Google nhận khi lease hết hạn và ca xóa mất phản hồi. Các ca này dùng Redis và MongoDB kiểm thử, với phản hồi Google mô phỏng.

Form tạo và sửa dùng chung ô nhắc lịch. Nếu người dùng không đổi lựa chọn, Lens giữ cài đặt hiện tại của nguồn. Google lưu cùng sự kiện. Lịch máy kiểm hỗ trợ của lịch đích, ghi nhận ID đã lưu trước khi xử lý lời nhắc và báo nếu kết quả nhắc chưa xác nhận. Thẻ sự kiện dùng một màu nền, màu đã chọn nằm ở viền trái.

Nghiệm thu thật: mở form tạo và sửa trên Android Studio, thử với lịch máy có hỗ trợ lời nhắc. Kiểm chọn mốc, sửa, bỏ lời nhắc và chỉ xuất hiện một sự kiện. Với Google, dùng bản API tuần 5 để kiểm lại. Kiểm giờ thông báo thực tế tùy quyền của ứng dụng lịch. Deploy production vẫn theo Part 5.


Kiểm tra trên emulator-5554: APK debug có bundle nhúng đã cài bằng adb install -r. Lens mở tab Lịch, mở form Tạo sự kiện và tick Đặt nhắc lịch. Cả năm mốc 5/10/15/30/60 phút xuất hiện. Google thật và việc phát thông báo trên Android vẫn chờ ca lưu trên lịch thử.

## Tiến độ Part 2 — 13/11/2026

Ngắt kết nối tăng generation và xóa cache, thông tin kết nối và nội dung các tác vụ cũ trong Mongo. Worker dùng dữ liệu mã hóa của kết nối cũ để dừng các kênh Google đã biết, thử lại có giới hạn và xóa payload sau khi xong hoặc hết hạn. Lens hướng dẫn thu hồi quyền Google thủ công trong cấu hình dự án hiện tại.

Trên máy ảo, tạo mẫu qua Lịch trên máy cho 14:19 và chọn nhắc trước 60 phút. Android lưu đúng một bản ghi nhắc, lên lịch lúc 13:19 và ứng dụng Google Calendar hiện một thông báo REMINDERS quan sát được lúc 13:19:15. Đã xóa đúng sự kiện mẫu. Ca thử phát hiện Lens đọc nhầm cột hasAlarm thành deleted, đã sửa bằng cách đọc cột theo tên. Ca gọi Google Calendar API thật vẫn chạy ở Part 5.

## Tiến độ Part 3 — 13/11/2026

Hủy không ghi đè trạng thái đang xóa. Yêu cầu xóa lặp giữ generation để worker đang dọn có thể hoàn tất. Backend build thành công, 55 test tác vụ tài liệu đạt, gồm ca hủy và xóa lặp khi upload đang giữ lease.

Ca nhắc mới trên APK có bản sửa đọc cột: xác minh ô tiêu đề đã focus trước khi nhập, đóng bàn phím rồi chọn giờ. Lens lưu một sự kiện và không hiện cảnh báo xác nhận sai. Android lưu một lời nhắc 15 phút. Giờ nhắc ban đầu đã trôi qua khi lưu, nên dời riêng mẫu thử trong Android Calendar Provider tới mốc nhắc 16:39. Quan sát đúng một thông báo lúc 16:39:01 và xác minh đã xóa mẫu. Chưa xác định nguyên nhân chính xác của các lần quay về Chat trước đó, và lần thành công không cần sửa navigation. Ca Google Calendar API thật vẫn ở Part 5.


## Part 5 — Kiểm thử trước phát hành

- Tái hiện bản RAG cũ báo thành công khi được gửi sau bản mới. Kho chỉ mục giờ từ chối ghi phiên bản thấp hơn khi đã có phiên bản mới. Ca tích hợp dùng worker chung và MongoDB/Redis kiểm thử, xác nhận việc dọn job cũ vẫn giữ đúng một chỉ mục mới.
- Bổ sung ca mobile mất kết nối mạng khi đang xóa một kết quả đã hoàn tất, mở runtime mới rồi thử lại. Yêu cầu xóa được giữ đến khi API xác nhận. Kết quả cũ không xuất hiện lại.
- Kiểm backend bằng `npm run api:test -- calendar.spec.ts cloud-jobs.spec.ts rag-index-handler.spec.ts` (162 test đạt). Build backend, kiểm quy tắc repo và test riêng runtime mobile (14 test đạt).
- Đợt nghiệm thu sau deploy cần ghi SHA API/worker, CI/CD, mã bản Android, kết quả Google Calendar/nhắc lịch, webhook và gia hạn kênh, bản nháp AI thật và vòng đời tác vụ trên máy. Máy ảo đã được phát hiện, nhưng APK đang cài là bản trước đợt này. Kiểm lại ca nhắc Android khi quyền bị tắt, lịch không hỗ trợ, và ca tạo/sửa/bỏ nhắc ngay trong Lens.

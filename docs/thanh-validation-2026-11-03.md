# Thanh — nghiệm thu trên emulator ngày 03/11/2026

STORE-RULES: reviewed. Tiếp tục từ checkpoint 02/11, giữ database và dữ liệu mẫu. Chỉ dùng tài khoản/tài liệu tổng hợp; không tạo sự kiện Google hay thiết bị. Các thay đổi sửa token/upload và benchmark của hôm qua vẫn chưa commit/push.

## Chat thật → hỏi đáp tài liệu → mở nguồn → duyệt lịch

Môi trường: Android 16/API 36 x86_64, AVD Lens_API_36, RAM guest 1 GB, GPU host, 480×800, density 160. Backend và worker local dùng MongoDB/Redis thử nghiệm riêng, Metro cổng 8082; không gọi API public của app. Model chat runtime `gemini-3.5-flash-lite`, embedding `gemini-embedding-001` (3072 chiều). Không đổi model chat trong `.env` người dùng.

Phiên đăng nhập và lịch sử được khôi phục sau khi mở lại emulator. Index tài liệu `Synthetic Invoice Fresh`, phiên bản 1, vẫn tồn tại trên server. Sau cold start, RagIndexService không tự phục hồi binding trang; đã xác nhận lại cùng trang qua Prepare pages/consent rồi Check status trước khi hỏi. Đây là giới hạn hiện tại của trạng thái RAG trên client, không suy server index còn tồn tại thành tự động được phép hỏi.

| Bước qua UI Android | Kết quả quan sát |
| --- | --- |
| Documents → Synthetic Invoice Fresh → Ask in chat | Composer hiện đúng tài liệu và v1 |
| Hỏi `What is the total amount of invoice LENS123? Cite the source.` → consent dữ liệu mẫu | Gemini trả `Tổng số tiền của hóa đơn LENS123 là 125000 VND [p. 1].`, trạng thái Done |
| Open page 1 | Chuyển về Documents, mở nội dung `Invoice LENS123 total 125000 VND. Due 2026-11-10.`; không báo nguồn thay đổi |
| Hội thoại mới, yêu cầu bản nháp Lens demo review ngày 2026-11-10, 09:00–10:00 | Gemini phát tool proposal, UI hiện Suggestions · not applied và Review calendar draft |
| Review calendar draft | Mở màn duyệt của Calendar: đúng tiêu đề, ngày 10/11/2026, giờ 09:00–10:00, múi giờ Asia/Bangkok |
| Đóng màn duyệt | Không bấm Confirm and create, không ghi sự kiện |

Màn duyệt Calendar báo chưa tải được màu vì môi trường này chưa kết nối lịch Google. Ca này nghiệm thu chuyển đề xuất và dữ liệu bản nháp; không chứng minh tạo/sync sự kiện provider đã hoạt động. Chưa bao phủ toàn bộ ca mất mạng, stream ngắt, quota/provider lỗi trên UI thiết bị.

Ảnh/XML cục bộ: `.harness/rag-answer-1103.png`, `rag-answer-1103.xml`, `rag-source-1103.xml`, `calendar-tool-1103.xml`, `calendar-review-1103.png`, `calendar-review-1103.xml`. Chỉ chứa dữ liệu mẫu, không commit credential/database.

## Phục hồi PDF qua UI Android

Đầu vào: PDF ảnh tổng hợp `lens-resume-50.pdf`, 50 trang, 28.591 byte; OCR on-device, không upload. Import qua Android picker, Stop sau một lượt xử lý; lần dừng đầu 0/50, tiếp tục và Stop lần hai đạt 3/50. SQLite đã lưu status paused, nextPage 4 và cùng source checksum. Sau force-stop/mở lại, UI cho chọn original file, bản sao SQLite vẫn giữ đúng 3 trang, nextPage 4 và document ID.

Đã chọn lại file gốc qua picker và tiếp tục đến **Saved / Saved pages: 50/50** trên UI. Đối chiếu cuối bằng script đạt: cùng document ID `b8034afc-b75b-41ec-9d19-5be547678cfc`, status ready, nextPage 51, đủ các trang 1–50 không trùng; ba trang checkpoint ban đầu giữ nguyên. Content version từ 4 lên 51, đúng 47 trang còn lại; source checksum không đổi. Đây là ca OCR scan thật qua module Android, không phải mock processor. Chưa nghiệm thu mọi nhóm máy, tệp hỏng/khóa và trường hợp OS thu hồi URI.

Artifact: `.harness/resume-stopped-1103.xml`, `resume-before-1103.json`, `resume-restored-1103.xml`, `resume-restored-1103.json`, `resume-progress-1103.json`, `resume-after-1103.json`, `resume-complete-1103.xml`, `resume-complete-1103.png`; script đối chiếu `.harness/capture-document-1103.mjs`. Bản sao SQLite phục vụ kiểm tra là dữ liệu tổng hợp, nằm trong thư mục gitignore.

## Đo fixed/adaptive đã có từ 02/11

Cùng một emulator/đầu vào, ba lần mỗi profile, tổng 12 lượt đều nhận đúng chuỗi số mẫu. Đây là profile ngân sách xử lý, không phải ba điện thoại có RAM khác nhau. Trung vị: fixed 2532 ms, adaptive-low 2161 ms, adaptive-medium 2592 ms, adaptive-high 2604 ms. Bitmap fixed 5,76 MB, low 2,56 MB (giảm 55,6% dung lượng bitmap). PSS lấy tại vài thời điểm, không phải peak; các mẫu chịu warm-up và thứ tự chạy. Không suy kết quả thống kê hay hiệu năng chung từ ba lượt.

Chưa có số đo pin/nhiệt đáng tin cậy hoặc benchmark ba nhóm máy vật lý. Pin emulator là mô phỏng, không dùng làm số nghiệm thu. Raw log `.harness/thanh-emulator-benchmark.log`; bảng chi tiết giữ trong `thanh-resume-checkpoint.md`.

## Kiểm tra code và CI

- `npm.cmd run verify`: exit 0. TypeScript mobile, 680 test logic + 283 test UI; backend build và 314 test backend/19 suite đều đạt; rules/dev checks đạt. Log `.harness/verify-1103.log`.
- Hai topology preflight (production/tunnel) đạt. Test deploy chạy trực tiếp Windows có 2 lỗi ở harness Bash; chạy trong container Linux Node 22 read-only/network none đạt 22/22. Log `.harness/deploy-preflight-1103.log`, `.harness/deploy-linux-1103.log`. Không thay code deploy để bỏ qua test.
- Chưa đọc được run CI GitHub báo đỏ: gh chưa đăng nhập, truy cập API công khai trả 404. Không kết luận CI remote đã được sửa chỉ từ kết quả local. Bước MR fields/acknowledgement cần đối chiếu PR body/run log khi có quyền truy cập.
- Không đánh dấu release readiness; chưa build signed release, chưa triển khai hoặc push thay đổi mới.

Rollback sửa token/upload: revert các thay đổi liên quan SessionManager, cloudUploadBytes và uploader cùng test; không thay schema/database. Benchmark chỉ nằm trong androidTest và visibility helper, không thêm thư viện runtime. Đổi density chỉ tác động emulator.

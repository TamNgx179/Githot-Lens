# Điểm tiếp tục của Thanh — dừng ngày 02/11/2026

**Đã tiếp tục theo yêu cầu ngày 03/11/2026.** Các bước hỏi đáp/mở nguồn, duyệt bản nháp lịch và resume PDF 50 trang đã chạy đạt trên emulator; xem [báo cáo mới](thanh-validation-2026-11-03.md). Phần bên dưới giữ làm lịch sử checkpoint hôm trước, không phải danh sách việc còn dở hiện tại. Các thay đổi mới vẫn chưa commit/push. CI GitHub chưa đọc được log do thiếu đăng nhập; local verify và deploy tests Linux Node 22 đạt.

Dừng theo yêu cầu người dùng. Chưa commit/push các thay đổi của lượt kiểm thử này. Commit đã push trước đó: `a8e80d0`, nhánh `feat/thanh-local-chat-documents`. Không chạy thêm kiểm thử sau checkpoint này nếu người dùng chưa yêu cầu tiếp tục.

## Đã xác nhận bằng emulator/API thật

- Emulator `Lens_API_36`, Android 16/API 36, `emulator-5554`, headless. Đã chỉnh `wm density 160` vì màn 480×800 nhưng DPI mặc định của Pixel khiến giao diện bị phóng quá lớn. Script startup hiện chưa ghi lại thay đổi DPI này.
- Backend local readiness 200, Mongo/Redis riêng. Đăng nhập tài khoản tổng hợp qua UI Android thành công.
- Chat thật qua UI: disclosure `gemini-3.5-flash-lite`, câu hỏi `Reply only LENS_E2E_OK.`, nhận `LENS_E2E_OK`, trạng thái `Done`.
- Force-stop/mở lại: khôi phục phiên, lịch sử/câu hỏi đã lưu; Documents giữ tài liệu và lựa chọn trang đã lưu. Chưa nghiệm thu việc tiếp tục xử lý PDF dở qua UI.
- Gemini embedding thật: `gemini-embedding-001`, trả vector 3072 chiều. Không đổi số chiều của adapter.
- Sau sửa upload, tài liệu **Synthetic Invoice Fresh**, trang 1, đã upload/index thành công qua UI và worker thật: panel hiện **Ready to ask**, cloud job **succeeded / result_committed**. Đây là trạng thái cuối cùng khi dừng. Chưa bấm **Ask in chat**.

## Các lỗi đã sửa, còn trong working tree

1. `SessionManager` chưa refresh chủ động khi token-only callers lấy access token đã hết hạn. Thêm expiry dựa trên `expiresIn`, refresh trước 30 giây và clock injectable; thêm test single-flight/no-action-on-refresh-failure. Không thêm retry mutation.
2. `createTextJobUploader` truyền dư `mediaType` cho `parseDocumentJobUpload`. Chuyển sang đúng bốn trường `fileId`, `byteLength`, `sha256`, `localUri`; test fixture dùng parser contract thật.
3. `expo/fetch` ghi đè Content-Type theo File/Blob, gây HTTP 415 khi backend yêu cầu `application/octet-stream`. Thêm `cloudUploadBytes`, kiểm dung lượng trước/sau đọc, trả Uint8Array. Nối vào `use-feature-integration` và fallback `CloudJobsPanel`. Sau sửa đã nghiệm thu index thật thành công.
4. Instrumentation thêm benchmark scan: dùng production `renderPdfPage` (đổi visibility thành internal), 3 lượt/profile trên cùng PDF ảnh tổng hợp. Không thêm dependency runtime.

Log chẩn đoán tạm `RAG_TEST_ERROR`, `UPLOAD_DIAG`, `JOB_HTTP_DIAG` đã gỡ khỏi source. `cloud-job-api.ts` còn diff định dạng do tách câu lệnh sau khi gỡ log; rà lại trước commit. `.vscode/settings.json` là file cá nhân không đưa vào commit.

Kiểm tra mới nhất: `npm.cmd run mobile:check` đạt TypeScript, **680 test logic + 283 test UI = 963 test**. Log `.harness/thanh-e2e-mobile-verified.log`. Chưa chạy lại rules check sau các sửa cuối của lượt này; cần chạy trước commit.

## Kết quả benchmark đã đo

Cùng một emulator RAM 1 GB và cùng PDF scan 4000×1000; đây là **profile ngân sách xử lý**, không phải ba nhóm điện thoại thực. Mỗi profile 3 lượt, đảo thứ tự ở lượt 2. Tất cả 12 lượt đọc đúng chuỗi số 67890. PSS lấy tại một số thời điểm, không phải peak RAM. Lượt đầu có ảnh hưởng warm-up, không suy kết luận chất lượng tổng quát từ 3 mẫu.

| Profile | Trung vị thời gian | Bitmap | PSS mẫu min–max |
| --- | --- | --- | --- |
| fixed (edge 2400) | 2532 ms | 5.76 MB | 99554–103538 KB |
| adaptive-low (edge 1600) | 2161 ms | 2.56 MB | 89754–93250 KB |
| adaptive-medium (edge 2400) | 2592 ms | 5.76 MB | 99594–100338 KB |
| adaptive-high (edge 2400) | 2604 ms | 5.76 MB | 99234–101974 KB |

Không có số đo pin/nhiệt điện thoại thật; không coi pin emulator là bằng chứng. Chưa có so sánh trên ba nhóm máy vật lý. Raw results: `.harness/thanh-emulator-benchmark.log`.

## Tiếp tục đúng chỗ

1. Trên Documents, **Synthetic Invoice Fresh** đã ready: bấm **Ask in chat**, tạo hội thoại riêng nếu cần, hỏi tổng tiền của LENS123; consent demo; kiểm trả lời 125000 VND và mở đúng trang nguồn. Không tính là đạt trước khi chạy bước này.
2. Kiểm chat đề xuất lịch → nút Review calendar draft → mở màn duyệt của Tâm. Không ghi sự kiện Google hoặc thiết bị thật; chỉ nghiệm thu bản nháp/duyệt nếu chưa có yêu cầu khác.
3. Kiểm Stop → force-stop → chọn lại file gốc → resume PDF qua UI. Đã chuẩn bị PDF scan 50 trang, 28591 bytes: `.harness/lens-resume-50.pdf`, đã push tới `/sdcard/Download/lens-resume-50.pdf`. Vào Choose files, chọn file này, dừng sau vài trang, ghi checkpoint, force-stop/mở lại, Choose original file, xác nhận trang đã lưu không bị xử lý lại và cuối cùng 50/50. Chưa thực hiện ca này.
4. Lưu ảnh UI và kết quả vào báo cáo, cập nhật tiến độ tuần 4–5 trung thực. Rà diff, chạy rules check và mobile check nếu có sửa thêm. Chưa được coi toàn luồng/tuần 4–5 hoàn thành.

## Runtime local để dựng lại ngày mai

- Docker Desktop đã bật. Container riêng: `lens-thanh-e2e-mongo` (localhost 27018, replica set rs0), `lens-thanh-e2e-redis` (localhost 6382). Không phải dữ liệu production. Không xóa container/database khi chỉ cần tiếp tục.
- URI kiểm thử: `mongodb://127.0.0.1:27018/githot_lens?replicaSet=rs0&directConnection=true`; Redis `redis://127.0.0.1:6382`.
- Backend dùng `node --env-file=apps/backend/.env apps/backend/dist/src/main.js`; worker dùng `node --env-file=apps/backend/.env apps/worker/src/main.mjs`. Cấp các env override: `MONGODB_URI`, `REDIS_URL`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `LENS_CHAT_ENABLED=true`, `LENS_RAG_INDEX_ENABLED=true`, `LENS_RAG_ANSWERING_ENABLED=true`, `LENS_DOCUMENT_CALENDAR_ENABLED=true`.
- Giữ nguyên `.env` người dùng: key đã lưu hợp lệ; chat model trong file là `gemini-3.7-flash`. Model này gọi trực tiếp cuối cùng trả lời nhưng chậm; lượt UI ban đầu báo UNAVAILABLE. Flash Lite đã được thử thành công nên chỉ override runtime. Không in/commit key.
- Phiên Metro riêng cổng **8082**: `EXPO_PUBLIC_API_URL=http://127.0.0.1:3000`, `EXPO_NO_DOTENV=1`, `EXPO_NO_TELEMETRY=1`; `node ../../node_modules/expo/bin/cli start --port 8082 --offline` từ apps/mobile. `.env` mobile vẫn trỏ API public; không dùng nó cho test dữ liệu local.
- ADB reverse 3000 và 8082. Mở dev client bằng `githotlens://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8082`.
- Tài khoản tổng hợp local: `thanh-emulator@lens.example`, mật khẩu fixture công khai `LensDemo2026!`. Không dùng tài khoản/ngữ liệu riêng tư.
- Nếu worker báo WORKER_NOT_STARTED, kiểm Redis singleton/consumer cũ và đảm bảo Redis sẵn sàng trước khi khởi động; không chạy nhiều supervisor. Lần retry cuối worker đã giữ singleton và xử lý index thành công.
- Fast Refresh các module integration có thể gây SESSION_CHANGED ở dev. Đã dùng force-stop/mở lại để nhận phiên sạch; cần phân biệt lỗi hot reload với lỗi production, không xóa SQLite để né lỗi.

## Artifact cục bộ

`.harness` được gitignore, còn trên máy: `thanh-e2e-backend.log`, `thanh-e2e-worker-retry.log`, `thanh-e2e-metro.log`, `e2e-api-probe.log`, `thanh-emulator-benchmark.log`, `thanh-e2e-mobile-verified.log`, `ui-action.ps1`, `retry-index.ps1`, `create-resume-pdf.mjs`, `lens-resume-50.pdf`. Có bản sao SQLite tổng hợp để debug; không commit database hay credential. Script `clean-test-jobs.mjs` dùng API chuẩn để xóa job của tài khoản thử; **không chạy khi muốn giữ index ready hiện tại**. Script retry-index gọi cleanup, nên cũng không chạy nếu chỉ tiếp tục Ask in chat.

# Tâm tuần 4 — Part 1: khả năng xử lý cloud theo loại tác vụ

STORE-RULES: reviewed. Nhánh `week4-tam`, nền main `22c651a`. Ngày kiểm tra: 08/11/2026. Kết quả dưới đây được ghi trước khi xuất bản commit; chưa deploy hoặc nghiệm thu provider thật trong lượt này.

## Hành vi

Cloud là xử lý trên backend VPS: mobile đọc/chọn chữ, người dùng xem và đồng ý gửi, API nhận yêu cầu, worker xử lý qua provider, lưu kết quả để app lấy lại. Không tự tải tài liệu khi mở màn hình, không tự lưu lịch khi AI trả kết quả. Bản nháp lịch vẫn đi qua bước sửa và xác nhận hiện có.

API và worker là hai process riêng. Không dùng danh sách handler rỗng trong API hoặc tên chung `document.process` để suy luận loại tác vụ mà worker xử lý được. Registry khai báo rõ purpose; worker hiện đăng ký `calendar-draft` và/hoặc `rag-index` khi đủ cấu hình. Không có processor `extract-text` mới hoặc handler giả trong sản phẩm.

`GET /v1/document-jobs/capabilities` giữ các field cũ và bổ sung `purposeSupport` cho từng purpose: `configured`, `workerReady`, `available`, `reason` (`unsupported`, `disabled`, `worker_unavailable`, `ready`). `available` chung chỉ nói có ít nhất một chức năng khả dụng. Các mảng legacy là danh mục hợp đồng, không phải bằng chứng từng processor đang chạy.

API đọc heartbeat Redis hiện có, đối chiếu singleton owner, thời gian, trạng thái running/maintenance và danh sách purpose tường minh. Thiếu heartbeat/purpose, quá hạn, sai owner, sai định dạng hoặc Redis lỗi thì không suy đoán là ready. Tín hiệu này chỉ là ảnh chụp trạng thái, không bảo đảm provider sẽ trả kết quả.

Admission kiểm tra đúng purpose trước giữ quota/tạo payload; upload và submit kiểm lại khi khả năng xử lý thay đổi. Dispatcher/processor không chuyển tác vụ sang handler khác purpose; `beforeProvider` kiểm lại điều kiện trước gọi AI. Công tắc admin hiện có vẫn thu hẹp khả năng xử lý. Không sửa module flags/AI/RAG của Phát.

Mobile kiểm hợp đồng capability và purpose trước tạo/tải/submit, giữ nguyên consent riêng cho lập chỉ mục và bản nháp lịch. Root chỉ cấp công cụ gửi `extract-text` cho Documents khi khả dụng; local và các luồng khác vẫn dùng được. Có trạng thái đang kiểm tra, chưa hỗ trợ, tạm không khả dụng, lỗi kết nối và nút kiểm tra lại. Không sửa UI/OCR/PDF/Chat của Thanh.

## Job cũ và cập nhật phiên bản

- Lookup theo request ID, status/result và cancel/delete không yêu cầu có processor đang sẵn sàng. Replay cùng request ID trả receipt cũ trước kiểm admission mới, không giữ quota lần nữa.
- Job đã nhận không bị đổi purpose, viết lại hay tự gửi lại. Job chưa có handler phù hợp được giữ waiting và theo deadline/recovery hiện có; không dùng calendar-only handler để xử lý hoặc xác nhận cleanup của extraction cũ.
- API/worker/mobile cần cập nhật tương thích. Worker cũ thiếu metadata hoặc API cũ thiếu `purposeSupport` khiến gửi mới bị khóa an toàn; không được gọi đó là đã deploy lỗi hay giả rằng processor sẵn sàng. Không cần env mới cho Part 1; vẫn dùng cấu hình purpose/provider và flags hiện có.
- Không thay schema MongoDB, không thêm dependency, không thay Compose/CI hoặc deadline nhóm. Bản ghi tuần 3 đang chờ nghiệm thu vẫn được giữ riêng.

## Kiểm thử đã chạy

| Kiểm tra | Kết quả |
|---|---|
| `npm run api:build` + `npm run api:test` qua wrapper dự án | 22 suites, 357/357 tests; Mongo replica set và Redis kiểm thử cô lập |
| `npm run mobile:check` qua wrapper dự án | TypeScript; 74 suites logic/702 tests và 22 suites UI/290 tests đạt trước các bổ sung cuối cùng |
| TypeScript mobile chạy lại sau bổ sung cuối | Đạt |
| Jest UI chạy lại `cloud-purpose-gate.ui.spec.tsx` | 4/4 đạt |
| Jest UI chạy lại `feature-consent.ui.spec.tsx` | 7/7 đạt, gồm ca RAG không có processor phù hợp |
| `node --test apps/worker/tests/*.spec.mjs` | 3/3 đạt |
| `npm run rules:check` và `npm run dev:check` | 3 + 6 tests đạt; store-rules static đạt |
| Harness validator / `git diff --check` | Đạt |

Lượt backend đầu có 1 lỗi isolation vì ca mới để lại blob mẫu; đã thêm cleanup của chính ca đó, không nới assertion, và toàn bộ backend chạy lại đạt. Một lệnh npm exec chọn config không đúng đã không tìm thấy tests; đã chạy lại trực tiếp bằng Jest entrypoint, không tính lần không tìm thấy tests là đạt.

Boundary checker chưa chứng minh được repo Harness không đổi: Harness đang có thay đổi và không có snapshot trước task. Không sửa/hoàn tác thay đổi ngoài dự án để làm sạch kiểm tra. Các planning/checkpoint/MCP logs giữ local, không đưa vào commit sản phẩm.

## Nghiệm thu Android/VPS còn lại

Sau khi được phép deploy API/worker cùng phiên bản và cập nhật JS mobile, dùng văn bản công khai/giả lập:

1. Worker chưa cấu hình hoặc bị dừng: không gửi mới, không giữ quota; local và danh sách job cũ vẫn dùng được.
2. Chỉ bật calendar-draft: trích bản nháp hoạt động qua consent; generic extract-text không gửi được; RAG chưa có processor không nhận nhầm.
3. Đủ cấu hình RAG: chọn nội dung → đồng ý riêng → lập chỉ mục; không tự chuyển thành chat thường.
4. Tắt flag/worker trong lúc người dùng xem trước: từ chối gửi tiếp, không thông báo xử lý thành công giả.
5. Xem kết quả bản nháp không tạo lịch; chỉ xác nhận form lịch mới được ghi.

Tests cục bộ dùng provider kiểm soát tại biên, không phải bằng chứng AI/provider thật, giao diện native đã nghiệm thu, webhook hoặc AAB. Chưa dùng dữ liệu người dùng, chưa phát sinh yêu cầu AI thật ở VPS.

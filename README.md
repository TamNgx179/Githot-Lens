# Githot Lens

Githot Lens là ứng dụng trợ lý AI trên điện thoại. Người dùng trò chuyện, gửi ảnh hoặc tài liệu, yêu cầu đề xuất lịch rồi kiểm tra và xác nhận trước khi lưu vào lịch của điện thoại.

Ứng dụng ưu tiên đọc nội dung và lưu lịch sử trên máy, thích nghi với thiết bị yếu, đồng thời có phương án xử lý khi mất mạng hoặc người dùng không cấp quyền.

## Trạng thái

Ngày 06/10/2026: đã triển khai **Auth BE NestJS/MongoDB và lớp session mobile**: đăng ký/xác minh/đăng nhập/Google identity/quên-reset-đổi mật khẩu/refresh/logout/RBAC/hồ sơ/xóa dữ liệu auth hiện có. AI/lịch/jobs/admin/worker/CD vẫn là khung/mục tiêu. Chưa production, chưa phát hành store, chưa màn hình tài khoản hoàn chỉnh hoặc kiểm native/provider thật.

## Tài liệu

- [Đặc tả sản phẩm và hệ thống](docs/product-spec.md): bối cảnh, mục tiêu, phạm vi, giới hạn, quy tắc, tình huống xử lý và tiêu chí nghiệm thu.
- [Kiến trúc tổng quan](docs/architecture.md): sơ đồ và các flow; lựa chọn backend NestJS chia module, cấu trúc source/DTO/schema/controller/service và các tầng kiểm thử.
- [Nghiên cứu và nguồn tham khảo](docs/research.md): đối chiếu tài liệu đề tài, kiểm tra tính khả thi và những điểm cần thử nghiệm.
- [Kế hoạch 8 tuần](docs/implementation-plan.md): Tâm, Thanh, Phát làm fullstack theo ba nhóm tính năng riêng, có đầu ra mỗi tuần; Nam phụ trách docs, báo cáo và slide cuối kỳ.
- [Thiết kế DB](docs/database-design.md): vai trò SQLite/MongoDB/Redis, schema/index, transaction, TTL và tương thích rollback.
- [Auth, platform admin và CD](docs/product-spec.md#tai-khoan-xac-thuc-va-phan-quyen): hợp nhất trong spec; tài khoản/OAuth, feature flags, 5 image và rollback.
- [Quy định đóng góp](CONTRIBUTING.md) và [mẫu MR/PR bắt buộc](docs/mr-template.md): đọc trước khi làm, điền khi review.
- [Danh sách kiểm tra phát hành](docs/store-release.md): Google Play, ứng dụng Store, quyền riêng tư, kiểm thử, ký ứng dụng và vận hành.

Tài liệu gốc: “Đặc tả đề tài Githot Lens (bản 1.1).pdf”, do người dùng cung cấp. Không đưa bản PDF cá nhân vào kho mã. Những điều chỉnh so với bản gốc được giải thích trong tài liệu nghiên cứu.

Hướng đề xuất: **React Native + Expo + TypeScript; SQLite lưu trên máy; nhận dạng chữ, xử lý PDF và lịch hệ thống; NestJS gọi Gemini; Redis/BullMQ và worker riêng cho tài liệu dài trên cloud.** Android là mục tiêu bắt buộc, iOS có điều kiện. Đề xuất bổ sung MongoDB phía server lưu trạng thái job/outbox và dữ liệu bảo mật; volume tệp riêng trên VPS lưu nội dung job tạm, không phải kho hội thoại cloud.

Đã chốt theo PDF 1.1: không Google Calendar OAuth/REST, không webhook Google và không worker đồng bộ lịch trên server trong MVP. Google Calendar ↔ lịch hệ điều hành do bộ đồng bộ tài khoản trên điện thoại xử lý; Lens đọc lại lịch khi mở/quay lại app, vào màn hình lịch hoặc người dùng làm mới. Thay đổi chỉ xuất hiện sau khi đã tới kho lịch trên máy, không cam kết thời gian đồng bộ cloud.

Phần mở rộng đã được người dùng duyệt: người dùng chủ động chọn xử lý tài liệu dài trên server và đồng ý nội dung gửi/lưu tạm. Sau khi server nhận đủ đầu vào và xác nhận tiếp nhận bền vững, app có thể đóng; worker tiếp tục theo tình trạng hạ tầng và hạn xử lý. Mở lại app lấy trạng thái/kết quả bằng mã job có kiểm quyền. Upload chưa xong hoặc chỉ mới tạo mã job chưa bảo đảm đã có công việc được tiếp nhận.

Hàng đợi AI trên máy và tác vụ OCR/PDF ngoài luồng giao diện vẫn cần thiết; chúng không phải Redis/BullMQ worker. Chat thường giữ streaming trực tiếp; chỉ tài liệu dài vào queue server. Worker chỉ trả câu trả lời/bản nháp, không đọc/ghi lịch native. Xem ranh giới, flow job và cập nhật lịch trong [kiến trúc](docs/architecture.md).

Các lệnh scaffold đã có trong package.json; xem hướng dẫn bên dưới. Tiêu chí nghiệm thu trong tài liệu chưa được xác nhận là đã đạt.

Bổ sung mục tiêu vận hành: admin web nội bộ/feature flags; rollback thủ công bằng nút manual job trên CD (không admin), kèm auto rollback. API/worker tách container từ cùng image release; tối đa 5 digest Lens trên host, không tính image hạ tầng. MongoDB không thay SQLite mobile. Chưa có admin/CD/branch protection chạy thật.

Scope mới: tài khoản email/password + Google đăng nhập do Tâm sở hữu; không Google Calendar OAuth. Admin/rollback đã gộp vào spec. [Mẫu MR](docs/mr-template.md) dùng đúng bản nhóm cung cấp: What changed / Why / Verification evidence / How to re-test; không còn pull_request_template. Copy mẫu vào description và thay hết hướng dẫn bằng nội dung thật. Validator/CI chưa triển khai tại repo này; xem [CONTRIBUTING](CONTRIBUTING.md).

## Chạy khung source

`.harness/` chỉ phục vụ công cụ local và đã được gitignore, không đưa vào MR. Mọi thay đổi còn lại phải qua MR/PR đúng mẫu và review, không push trực tiếp main.

Node 22.13+; từ root repo: `npm install`, `npm run mobile:start`; backend: `npm run api:build` rồi `npm run api:start` (loopback 127.0.0.1:3000). Kiểm: `npm run verify`. Runtime phải được cấp biến môi trường theo apps/gateway/.env.example: MongoDB replica set, JWT secret ngẫu nhiên, SMTP và URL xử lý email HTTPS; Google cần audience đúng. Không tự đọc .env hoặc có secret mặc định. Xem [contract Auth và cách kiểm](docs/architecture.md#auth-runtime-hien-co).

Folder ngoài auth/OAuth/users/RBAC chủ yếu .gitkeep/module rỗng đúng yêu cầu. apps/admin, apps/worker, packages và deploy chỉ khung, không app/worker/pipeline đang chạy. Google native package cần development build và đúng public client ID/SHA; không Expo Go.

Test hiện dùng Jest/ts-jest, không sinh dist-test. BE test HTTP + MongoDB replica set tạm (tải binary MongoDB lần đầu), SMTP/Google là external mocks; FE test session với storage/transport adapter giả, không chứng minh Keychain/Keystore trên máy thật. `npm audit` hiện còn 43 cảnh báo (27 moderate, 16 high), chưa xử lý bằng downgrade/force; phải rà trước production. Native build, Google/SMTP thật, UI tài khoản và account deletion phối hợp jobs/storage tương lai vẫn là gate chưa đạt.

Mobile: refresh token trong Expo SecureStore, access token chỉ memory; không SQLite/AsyncStorage/log. Web: refresh HttpOnly/Secure/SameSite cookie, access memory. BE `src/features` tổ chức theo nghiệp vụ; `src/infrastructure` chứa config/database. FE `src/features` chứa TypeScript/React, còn `modules` chỉ dành cho Expo native Kotlin/Swift, không phải lớp nghiệp vụ thứ hai.

Bằng chứng 06/10/2026: mobile typecheck + 7 session tests, backend build + 22 HTTP/transaction/Google-adapter tests đạt; docs links/fences và git diff --check đạt. Các test Google adapter vẫn mock SDK external call; không nhận đã login Google thật. Không commit/push hoặc deploy trong lượt này.

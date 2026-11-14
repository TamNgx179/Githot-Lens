# Thanh — tuần 4–5, cập nhật 02/11/2026

STORE-RULES: reviewed. Phạm vi: chat, tài liệu local, DevicePolicy và nối qua các contract hiện có. Không thay API AI, worker, quyền lịch hoặc thực hiện thao tác ghi lịch.

## Tuần 4

| Phân công | Code và hành vi |
| --- | --- |
| Chat mở bản nháp lịch | `ConnectedChatScreen` dùng `createToolProposalReviewer` và CalendarAction; chỉ mở màn duyệt, không tự ghi sự kiện. |
| Gửi nội dung xử lý máy chủ | Documents chọn trang, xem lại và đồng ý riêng trước cloud submit; luồng lịch từ tài liệu dùng contract của Tâm. |
| Hỏi đáp và mở nguồn | Chọn đúng document/version/pages, kiểm index readiness; chat nhận citations trong allowlist, mở đúng trang gốc và báo nguồn đã thay đổi. |
| Mất mạng/câu trả lời bị ngắt | SQLite giữ câu hỏi, bản nháp đã lưu và phần trả lời nhận được; turn đang stream sau restart được phục hồi thành interrupted, không tự gửi lại. |
| Gửi khi có mạng | Đã nối ChatQueueRunner vào màn chat: thử khi màn được mount, có thay đổi chat, app trở lại foreground và mỗi 15 giây khi đang mount. Chỉ gửi câu queued có approval còn hạn, Internet đã được native xác nhận và app đang active. Kiểm capability/provider và index RAG trước gửi; đọc lại approval sau kiểm tra để chặn rút đồng ý trong lúc chờ. |

Không có module native/không xác định được mạng thì hàng đợi giữ local; người dùng vẫn có thể chọn gửi thủ công. Approval hiện có hạn 60 giây từ disclosure; hết hạn cần đồng ý lại. Hook không gọi capability khi chưa có câu được đồng ý để gửi, không tự gửi lại turn failed/interrupted. Luồng chỉ chạy khi màn Chat còn mount và không hứa gửi nền. Việc soạn consent khi offline vẫn cần capability từ server; không tự tạo consent offline.

## Tuần 5

| Phân công | Code và hành vi |
| --- | --- |
| Thích nghi ảnh/PDF | DevicePolicy dùng tier RAM, lowMemory, pin, battery saver, thermal và foreground; xử lý tuần tự, giảm kích thước OCR, giới hạn pixel trước bitmap allocation. Sensor thiếu dùng chế độ tiết kiệm. |
| Cảnh báo | DeviceStatusBanner hiển thị nóng máy/pin yếu/tiết kiệm pin/thiếu RAM/dung lượng và offline; native kiểm dung lượng khi copy và trước từng trang. |
| Tạm dừng/tiếp tục | Checkpoint bền sau từng trang; chọn lại file gốc, kiểm checksum/kind/số trang; không xử lý lại trang đã lưu hoặc tạo bản ghi mới khi resume. |
| Cold start | Root gọi documents.recover; bản ghi processing được phục hồi để người dùng tiếp tục rõ ràng. Resume bắt đầu giảm tải và chỉ tăng sau 30 giây đọc trạng thái an toàn. |
| Đóng phiên sau khi resume | Sửa nativeFeatureTools: đăng ký lại mọi lần import/resume, giữ controller để hủy ngay cả sau thao tác Stop; runtime đã dispose từ chối picker/import/resume mới. |

Các ngưỡng RAM/pin/nhiệt và khoảng phục hồi là cấu hình ban đầu, chưa phải kết quả tối ưu đo trên thiết bị. Không tự upload khi local thiếu tài nguyên. Nội dung form nhập text chưa lưu không được khôi phục sau cold start; bản nháp chat/sửa trang và lựa chọn trang đã lưu được giữ bền.

## Kiểm tra và giới hạn

`npm.cmd run mobile:check` đạt: TypeScript, 70 suite logic/671 test và 20 suite UI/283 test (954 test). Đã cố định ngày mùa hè trong test tương tác timezone có sẵn để không phụ thuộc ngày chạy; không thay logic timezone. `npm.cmd run rules:check` và `git diff --check` đạt. Chi tiết log cục bộ: `.harness/thanh-week45-verified.log` (không commit).

Tests bổ sung: approved/unapproved reconnect; cleanup hook; index không sẵn sàng; rút đồng ý trong eligibility lookup; mất mạng/background/stop trong lookup; native Stop → resume → runtime dispose, release và từ chối tác vụ từ runtime cũ. Dùng SQLite thật trong bộ test nhưng native/provider/network là giả lập. Các test đã có tiếp tục kiểm checkpoint, checksum, RAM/pin/nhiệt/disk giả lập, stream hủy/lỗi và citation/version.

ADB ngày 02/11/2026 trả danh sách rỗng. Chưa xác nhận thao tác xuyên suốt trên Android, AI thật, hoặc đo hiệu năng trên các nhóm máy. Không đổi trạng thái nghiệm thu hay release gate thành hoàn thành.

Cập nhật sau đó cùng ngày: đã tạo/boot emulator API 36, cài app, mở màn đăng nhập và đạt 4 native smoke checks PDF/OCR thật. Xem [bằng chứng emulator](thanh-emulator-check.md). Các mục xuyên suốt có đăng nhập/provider và benchmark thiết bị vẫn chưa được xác nhận.

Nghiệm thu còn lại khi có thiết bị: dùng dữ liệu tổng hợp; ghi model/API/build và checksum; chạy OCR → sửa → chọn trang → index → hỏi đáp → mở nguồn, chat → duyệt lịch → xác nhận; ngắt mạng/stream, Stop/resume và force-stop sau checkpoint. Đo cùng tài liệu ở ba tier RAM với cấu hình cố định/thích nghi: thời gian/trang, RAM đỉnh, pin và kết quả chữ. Kiểm pin <20%, battery saver, low storage, sensor thiếu và thermal qua ca kiểm soát an toàn. Không dùng test mock làm số đo thiết bị.

Rollback: gỡ hook queue và lời gọi hook cùng nhau; revert thay đổi runner và native controller lifecycle nếu cần. Không đổi schema hoặc xóa dữ liệu local. Không push/deploy trong lượt này.


## Bổ sung nghiệm thu local tuần 3/5 — 08/11/2026

Theo phân công bổ sung của Tâm, đã mở rộng bộ kiểm tra native và công cụ benchmark; không sửa thuật toán AI/OCR hoặc thời hạn của thành viên khác. Phần chat/RAG tuần 4 không nằm trong lượt bổ sung này.

Dùng máy ảo Android API 36 hiện có: 13 ca native đạt (PDF chữ, scan, trộn trang chữ/scan, trắng, hỏng, rỗng, khóa mật khẩu, quá 50 trang, quá 25 MB, hủy, trang không hợp lệ, policy không hợp lệ và nguồn không đọc được). Mỗi ca ghi checksum, kết quả mong đợi/thực tế và kiểm tra file cache tác vụ đã được giải phóng. Bộ test dùng implementation inspect/extract thật, không gọi AI hoặc dùng tài liệu riêng. PDF khóa là fixture tổng hợp, mật khẩu công khai dành riêng cho test.

Benchmark cùng một PDF scan tổng hợp: fixed và ba **profile policy**, mỗi profile một lượt khởi động và năm lượt đo, đổi thứ tự theo vòng. Đạt kiểm chữ số tổng hợp 20/20 lượt đo. Ghi thời gian monotonic, bitmap bytes, mẫu PSS định kỳ mục tiêu 20 ms và số mẫu thực tế. PSS là mức process được lấy mẫu, **không phải RAM đỉnh chính xác** hoặc bộ nhớ riêng một tài liệu. Metadata dùng SHA-256 APK test; không lưu serial thiết bị. JSON/CSV có validator từ chối dữ liệu trùng, thiếu mẫu, sai đơn vị hoặc gán profile thành nhóm máy thật. Kết quả trên máy ảo không chứng minh tiết kiệm pin/nhiệt hay hiệu năng điện thoại.

Lệnh chạy lại trong PowerShell từ thư mục dự án (thiết bị đã được mở và kết nối; không tạo AVD mới):

```powershell
Push-Location apps/mobile/android
.\gradlew.bat :documents:assembleDebugAndroidTest :documents:testDebugUnitTest -PreactNativeArchitectures=x86_64 -PlensDocumentTestAbi=x86_64 --offline --console=plain
Pop-Location
node scripts/dev/document-acceptance.mjs emulator-5554 .harness/local-document-acceptance
```

Chỉ dùng `x86_64` khi thiết bị đúng kiến trúc này; điện thoại ARM dùng ABI thực tế của máy. Không chọn profile RAM để giả làm một điện thoại khác. Runner cài gói instrumentation riêng, có timeout, chỉ dừng package test của nó khi hết hạn, không clear app hoặc xóa dữ liệu người dùng. Thư mục đầu ra chứa raw instrumentation, JSON và CSV; giữ cục bộ, không commit artifact/APK. Nếu APK test thiếu chỗ, build đúng ABI trước, không xóa dữ liệu app để lấy chỗ.

Các ca OOM/disk/read failure ở processor dùng lỗi **được tiêm có kiểm soát**, SQLite thật và resume/checksum/checkpoint thật; không cố làm đầy bộ nhớ/ổ đĩa hoặc giả nhiệt độ thiết bị. Test đã có tiếp tục kiểm hủy, nền/foreground, đổi phiên và cold-start. Chưa nghiệm thu đầy đủ xuyên UI sau force-stop trên máy thật.

**Đổi phạm vi 14/11/2026:** đo trên điện thoại thật (API <=34, ba nhóm máy, pin/nhiệt, chất lượng OCR trên corpus thực tế) đã bỏ khỏi việc của Thanh; không còn là mục chờ. PDF có chữ và ảnh **cùng một trang** vẫn ưu tiên text layer như hiện có, không tuyên bố đã hợp nhất OCR phần ảnh. Không đổi các mục này thành hoàn thành chỉ từ máy ảo.

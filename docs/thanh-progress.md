# Đối chiếu công việc Thanh — 26/10/2026

**Cập nhật 22/11/2026:** xem [bàn giao tuần 6–8](thanh-week6-8-handoff.md) để chạy lại test, xuất PDF AC-16, ghi 33 phiên và quay demo. Kết quả nghiệm thu đang chờ được ghi trong bàn giao.

**Cập nhật 14/11/2026 — đổi phạm vi:** nhóm đã bỏ phần đo RAM/pin/nhiệt và benchmark trên điện thoại thật khỏi việc của Thanh. Các mục “ba nhóm máy vật lý”, “đo trên máy thật” bên dưới là lịch sử, không còn là việc chờ. Tuần 5: luồng Tài liệu → Dùng tài liệu → Tạo bản nháp lịch đã ghép vào xác nhận/consent của Tâm trên main (PR #26/#27). Tuần 6: thêm thông báo riêng cho tệp hỏng/giả định dạng/PDF khóa/quá lớn/không đọc được (EN/VI), test tài liệu chèn chỉ dẫn điều khiển AI, test màn 320 dp + chữ 200% + tiếng Việt/Anh + bàn phím (Jest, không phải bằng chứng layout native). Tuần 7: bộ 20 câu hỏi AC-16 và hàm chấm tại [rag-eval-v1.ts](../apps/mobile/src/features/documents/eval/rag-eval-v1.ts); chưa có lượt đo thật với AI. Còn lại cần người thực hiện: 33 phiên dùng thử và video demo.

**CI #28 đã xác định nguyên nhân ngày 03/11:** PR #19 body trống nên fail gate MR; deploy test gặp SIGPIPE exit 141 khi tar dừng trước head. Đã sửa local, regression tái hiện 141 trên script cũ và bộ deploy Linux Node 22 đạt 23/23 trên script sửa. Mô tả PR tiếp theo đã chuẩn bị/validate; chưa commit/push. [Báo cáo CI](ci-run-28-investigation.md).

**Cập nhật 03/11/2026:** đã nghiệm thu trên emulator luồng Gemini thật → hỏi đáp đúng 125000 VND → mở trang nguồn và chat → duyệt bản nháp lịch đúng ngày/giờ, không tạo sự kiện. PDF scan Stop 3/50 → force-stop → chọn lại file gốc → resume đạt 50/50, cùng ID/checksum, không trùng trang. Full verify đạt 963 test mobile + 314 test backend; deploy tests Linux Node 22 đạt 22/22. Xem [báo cáo nghiệm thu](thanh-validation-2026-11-03.md). Benchmark mới chỉ là 12 lượt/profile trên cùng emulator; pin/nhiệt và ba nhóm máy vật lý chưa có. Chưa commit/push thay đổi mới, chưa kết luận CI remote hết lỗi.

**Checkpoint dừng 02/11/2026:** đã đăng nhập và chat Gemini thật từ emulator, index tài liệu thật đạt Ready to ask, đo 12 lượt fixed/adaptive trên emulator. Sửa token expiry và upload raw bytes; 963 test mobile đạt. Hỏi đáp/mở nguồn, duyệt lịch và resume PDF qua UI còn dang dở. Tiếp tục theo [checkpoint chi tiết](thanh-resume-checkpoint.md), không chạy lại cleanup làm mất index mẫu đang ready. Các thay đổi mới chưa commit/push.

Cập nhật emulator 02/11: đã tự cài SDK emulator/system image, tạo và boot `Lens_API_36`, cài APK và mở app tới màn đăng nhập. Bộ instrumentation chạy PDF text/blank-page/release và ML Kit OCR thật đạt 4/4 trên Android 16/API 36. Xem [bằng chứng emulator](thanh-emulator-check.md). Thay thế ghi nhận “chưa có thiết bị” trước đó cho smoke native API 36; chưa thay thế nghiệm thu tài khoản/AI/lịch xuyên suốt và đo máy vật lý.

Cập nhật 02/11/2026: bổ sung đọc text layer PDF trên Android API 35+, fallback OCR cho trang quét/máy cũ. Kotlin compile và JVM regression tests đạt; mobile typecheck và 666 test logic đạt, UI còn 1 lỗi timezone có sẵn (279 đạt). Chi tiết và matrix nghiệm thu: [bàn giao PDF](../apps/mobile/src/features/documents/REVIEW-pdf-text.md). Chưa có bằng chứng chạy PDF thật trên thiết bị cho thay đổi này; tuần 3 vẫn cần nghiệm thu.

Nguồn: bảng phân công người dùng cung cấp và code trên nhánh `feat/thanh-local-chat-documents`. “Có code” không đồng nghĩa đã nghiệm thu trên Android hoặc đã tích hợp vào main.

Tuần 4–5, cập nhật tiếp 02/11: đã nối hàng đợi chat foreground vào app, thêm kiểm tra readiness/index và chống rút consent trong lúc chờ; sửa quản lý controller native khi Stop → resume → đóng phiên. Luồng lịch/cloud/RAG đã được root tích hợp qua contract. Xem [bàn giao tuần 4–5](thanh-week4-5-handoff.md). ADB hiện không có thiết bị; nghiệm thu Android/provider thật và bảng đo thiết bị vẫn chưa hoàn thành.

| Tuần | Đối chiếu code hiện tại | Phần cần tiếp tục |
| --- | --- | --- |
| 1 | Có UI chat, stream, attachment, native OCR và DevicePolicy. | Kiểm tra luồng thực tế với provider và máy Android. |
| 2 | Có SQLite lịch sử, chọn/xem tài liệu, chia đoạn RAG và transport AI. | Xác minh root đã ghép đúng service/session/provider của các thành viên. |
| 3 | Có xử lý theo trang, checkpoint, sửa chữ, dừng/tiếp tục, UI index và mở nguồn trích dẫn. Bổ sung 02/11: đọc text layer PDF trên Android API 35+, trang không có chữ và máy cũ dùng OCR. | Đã có 13 ca native trên emulator API 36 (08/11). Đo trên máy thật đã bỏ khỏi phạm vi. |
| 4 | Có chuyển đề xuất lịch sang màn duyệt qua contract, cloud submit có consent, xem nguồn, giữ câu trả lời dở; hàng đợi đã nối foreground/reconnect, recheck index và chống rút consent trong lúc chờ. Ngày 03/11 đã nghiệm thu Gemini/RAG/mở nguồn và duyệt bản nháp lịch trên emulator. | 14/11: lượt chat lỗi/ngắt hiện lý do cụ thể (giới hạn tần suất, hết lượt trong ngày, hết phiên, quá dài, chỉ mục hết hạn, chặn an toàn, mất kết nối/timeout) bằng EN/VI, kèm nút Hỏi lại chỉ chép câu hỏi vào ô nhập, không tự gửi. Nghiệm thu ghi lịch/provider riêng vẫn ngoài phần này. |
| 5 | Đã nối policy hồi phục vào processor, giảm tải khi resume; giới hạn bitmap, kiểm dung lượng và checkpoint/checksum. Ngày 03/11 PDF scan qua UI Stop 3/50 → force-stop → resume đạt 50/50, không trùng/đổi ba trang cũ; có số đo 12 lượt fixed/adaptive trên emulator. | Code xong; đề xuất gửi tài liệu đã ghép với luồng xác nhận của Tâm trên main. Benchmark máy thật/pin/nhiệt đã bỏ khỏi phạm vi; thiếu RAM/disk chỉ kiểm bằng lỗi tiêm có kiểm soát. |
| 6 | Có test logic/UI cho nhiều lỗi và giới hạn. | 14/11: đã có test tự động cho màn 320 dp/chữ 200%/VN-EN/bàn phím, tệp hỏng/sai đuôi/PDF khóa/rỗng, lỗi OCR giữa chừng giữ trang đã lưu, và tài liệu chèn chỉ dẫn (lưu nguyên văn, chỉ link nguồn đã truy xuất, không tự chạy tool). Kiểm trên máy thật đã bỏ khỏi phạm vi. |
| 7 | Có fixture/test tổng hợp làm nền. | 14/11: có bộ 20 câu hỏi (15 có nguồn, 5 ngoài tài liệu, 1 câu thử chèn chỉ dẫn) và hàm chấm AC-16, kèm script xuất tài liệu in PDF 3 trang + phiếu kết quả và chấm ra CSV ([hướng dẫn](rag-eval-v1.md)); chưa chạy với AI/index thật. 33 phiên dùng thử chưa làm. So sánh thích ứng/cố định trên máy thật đã bỏ. |
| 8 | Có README và tài liệu bàn giao trong từng feature. | Chốt sau tích hợp; dữ liệu mẫu đã có (bộ AC-16). Còn kết quả chạy bộ câu hỏi với AI và video demo. |

## Phần bổ sung trong lượt này

Màn Documents có xóa tài liệu và bản nháp chỉnh sửa sau xác nhận. Với `ragTools` được cung cấp, dọn chỉ mục trước khi xóa local; lỗi cleanup giữ tài liệu và cho xác nhận thử lại. Không xóa tài liệu đang xử lý. Hủy xác nhận giữ nguyên dữ liệu. Cloud job có vòng đời riêng, không được tuyên bố đã xóa theo thao tác này.

Giới hạn: cleanup chỉ biết trạng thái do `RagIndexService` hiện tại quản lý; không bổ sung cơ chế tìm chỉ mục server sau cold start. Root/navigation và worker thuộc Tâm; AI/retrieval thuộc Phát. Chưa thay đổi các phần sở hữu đó hoặc trạng thái bảng phân công.

Kiểm tra lại: `npm.cmd run mobile:check`. Kiểm tra Android riêng trước nghiệm thu; các test UI dùng môi trường giả lập Jest.

## Tiếp tục: khôi phục lựa chọn trang

Đã thêm lưu lựa chọn trang trên máy để mở lại tài liệu sau khi khởi động app vẫn lấy được các trang đã lưu. Dùng payload SQLite hiện có, không đổi schema/root. Lưu rỗng để bỏ lựa chọn đã lưu; cập nhật nội dung hoặc xử lý thêm trang sẽ xóa lựa chọn cũ cùng lần ghi. Lưu có kiểm tra owner, phiên bản và revision để không ghi đè thay đổi mới. Việc chọn/lưu không gọi AI, không tạo chỉ mục và không cấp consent. Nội dung biểu mẫu nhập tài liệu chưa lưu vẫn chưa được khôi phục sau cold start.

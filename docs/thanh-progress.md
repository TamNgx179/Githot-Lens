# Đối chiếu công việc Thanh — 26/10/2026

Cập nhật emulator 02/11: đã tự cài SDK emulator/system image, tạo và boot `Lens_API_36`, cài APK và mở app tới màn đăng nhập. Bộ instrumentation chạy PDF text/blank-page/release và ML Kit OCR thật đạt 4/4 trên Android 16/API 36. Xem [bằng chứng emulator](thanh-emulator-check.md). Thay thế ghi nhận “chưa có thiết bị” trước đó cho smoke native API 36; chưa thay thế nghiệm thu tài khoản/AI/lịch xuyên suốt và đo máy vật lý.

Cập nhật 02/11/2026: bổ sung đọc text layer PDF trên Android API 35+, fallback OCR cho trang quét/máy cũ. Kotlin compile và JVM regression tests đạt; mobile typecheck và 666 test logic đạt, UI còn 1 lỗi timezone có sẵn (279 đạt). Chi tiết và matrix nghiệm thu: [bàn giao PDF](../apps/mobile/src/features/documents/REVIEW-pdf-text.md). Chưa có bằng chứng chạy PDF thật trên thiết bị cho thay đổi này; tuần 3 vẫn cần nghiệm thu.

Nguồn: bảng phân công người dùng cung cấp và code trên nhánh `feat/thanh-local-chat-documents`. “Có code” không đồng nghĩa đã nghiệm thu trên Android hoặc đã tích hợp vào main.

Tuần 4–5, cập nhật tiếp 02/11: đã nối hàng đợi chat foreground vào app, thêm kiểm tra readiness/index và chống rút consent trong lúc chờ; sửa quản lý controller native khi Stop → resume → đóng phiên. Luồng lịch/cloud/RAG đã được root tích hợp qua contract. Xem [bàn giao tuần 4–5](thanh-week4-5-handoff.md). ADB hiện không có thiết bị; nghiệm thu Android/provider thật và bảng đo thiết bị vẫn chưa hoàn thành.

| Tuần | Đối chiếu code hiện tại | Phần cần tiếp tục |
| --- | --- | --- |
| 1 | Có UI chat, stream, attachment, native OCR và DevicePolicy. | Kiểm tra luồng thực tế với provider và máy Android. |
| 2 | Có SQLite lịch sử, chọn/xem tài liệu, chia đoạn RAG và transport AI. | Xác minh root đã ghép đúng service/session/provider của các thành viên. |
| 3 | Có xử lý theo trang, checkpoint, sửa chữ, dừng/tiếp tục, UI index và mở nguồn trích dẫn. Bổ sung 02/11: đọc text layer PDF trên Android API 35+, trang không có chữ và máy cũ dùng OCR. | Cần nghiệm thu PDF chữ/quét/hỗn hợp trên Android; máy API ≤34 vẫn OCR. Đo độ chính xác và thời gian trên máy thật. |
| 4 | Có chuyển đề xuất lịch sang màn duyệt qua contract, cloud submit có consent, xem nguồn, giữ câu trả lời dở; hàng đợi đã nối foreground/reconnect, recheck index và chống rút consent trong lúc chờ. Root đã nối contract lịch/cloud/RAG. | Nghiệm thu xuyên suốt trên Android với provider thật; không coi test mock là nghiệm thu thiết bị. |
| 5 | Đã nối policy hồi phục vào processor, giảm tải khi tiếp tục sau khởi động lại; sửa ngân sách bitmap ngay khi decode; kiểm dung lượng trong copy/trước từng trang; có cảnh báo, checkpoint và resume đúng checksum. Kotlin compile và 4 test JVM đã qua. | Phần code đã bổ sung và kiểm tra tự động; còn nghiệm thu Android/đo trên các nhóm máy và ghép luồng xác nhận của Tâm. ADB hiện không có thiết bị kết nối. |
| 6 | Có test logic/UI cho nhiều lỗi và giới hạn. | Kiểm thử màn nhỏ, font lớn, VN/EN, mở bàn phím; tệp hỏng/sai đuôi, thiếu RAM/dung lượng và nội dung chỉ dẫn độc hại. |
| 7 | Có fixture/test tổng hợp làm nền. | Chưa có bằng chứng 33 phiên thực, so sánh thích ứng/cố định hoặc bộ đo chất lượng truy xuất đầy đủ. |
| 8 | Có README và tài liệu bàn giao trong từng feature. | Chốt sau tích hợp, bổ sung dữ liệu mẫu, kết quả đo và video thực tế. |

## Phần bổ sung trong lượt này

Màn Documents có xóa tài liệu và bản nháp chỉnh sửa sau xác nhận. Với `ragTools` được cung cấp, dọn chỉ mục trước khi xóa local; lỗi cleanup giữ tài liệu và cho xác nhận thử lại. Không xóa tài liệu đang xử lý. Hủy xác nhận giữ nguyên dữ liệu. Cloud job có vòng đời riêng, không được tuyên bố đã xóa theo thao tác này.

Giới hạn: cleanup chỉ biết trạng thái do `RagIndexService` hiện tại quản lý; không bổ sung cơ chế tìm chỉ mục server sau cold start. Root/navigation và worker thuộc Tâm; AI/retrieval thuộc Phát. Chưa thay đổi các phần sở hữu đó hoặc trạng thái bảng phân công.

Kiểm tra lại: `npm.cmd run mobile:check`. Kiểm tra Android riêng trước nghiệm thu; các test UI dùng môi trường giả lập Jest.

## Tiếp tục: khôi phục lựa chọn trang

Đã thêm lưu lựa chọn trang trên máy để mở lại tài liệu sau khi khởi động app vẫn lấy được các trang đã lưu. Dùng payload SQLite hiện có, không đổi schema/root. Lưu rỗng để bỏ lựa chọn đã lưu; cập nhật nội dung hoặc xử lý thêm trang sẽ xóa lựa chọn cũ cùng lần ghi. Lưu có kiểm tra owner, phiên bản và revision để không ghi đè thay đổi mới. Việc chọn/lưu không gọi AI, không tạo chỉ mục và không cấp consent. Nội dung biểu mẫu nhập tài liệu chưa lưu vẫn chưa được khôi phục sau cold start.

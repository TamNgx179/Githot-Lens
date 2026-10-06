# Nghiên cứu và tính khả thi — Githot Lens

Ngày đối chiếu: **06/10/2026**. Dựa trên PDF 1.1 và tài liệu kỹ thuật chính thức bên dưới. Chưa cài thư viện, thử mã riêng nền tảng hoặc tạo tài khoản/thanh toán. Có chức năng trong tài liệu không đồng nghĩa toàn bộ hệ thống đã chạy được.

Địa chỉ tài liệu “mới nhất” có thể đổi. Khi triển khai phải cố định phiên bản và lưu kết quả thử.

## Kết luận đề xuất

### Quyết định đã chốt: lịch native và làm mới trên máy

Theo yêu cầu người dùng ngày 06/10/2026, MVP giữ lõi PDF 1.1; Google OAuth/Calendar REST và sync worker lịch vẫn ngoài phạm vi. **Job tài liệu dài bằng Redis/BullMQ và worker riêng đã được duyệt bổ sung**, không thay xử lý local. Lựa chọn giữ OCR/PDF/thích ứng/quyền/vòng đời/store giúp giữ trọng tâm mobile; không bảo đảm điểm số khi chưa có rubric.

Google Calendar ↔ kho lịch hệ điều hành do bộ đồng bộ tài khoản quản lý. Lens đọc lại kho đó sau foreground/vào lịch/làm mới và trước thao tác liên quan. Cần lịch thuộc tài khoản đã cấu hình, bật sync và khả năng đọc phù hợp; lịch local không đồng bộ server. Không coi snapshot native là dữ liệu cloud mới nhất. Mốc làm mới là quyết định thiết kế của Lens, không phải bảo đảm Google cập nhật trong bao nhiêu giây. [Calendar Provider](https://developer.android.com/identity/providers/calendar-provider).

Hàng đợi AI foreground, checkpoint tài liệu và làm mới lịch native không đồng nhất với Redis/BullMQ/process độc lập. Query native/CPU nặng phải ngoài luồng UI. Worker server phục vụ đúng job dài đã duyệt: phân tích tài liệu, lưu kết quả tạm để lấy sau, cleanup/đối soát. Không queue hóa chat streaming, ghi lịch native hoặc Google sync để đủ thành phần kiến trúc.

`ContentObserver` là ứng viên nhận tín hiệu kho dữ liệu thay đổi trên Android [S41]. Chưa cài Expo, chưa kiểm bridge/EventKit trên máy thật; không kết luận đã có API listener tương thích. Bắt buộc giữ fallback đọc lại theo vòng đời và thủ công. Không hứa chạy liên tục khi app đóng [S18].

Đề tài khả thi có điều kiện trong 8 tuần: React Native/Expo/local OCR/PDF/lịch native; API NestJS + worker riêng; Redis/BullMQ, MongoDB và volume tệp riêng trên VPS. Cần POC tuần 1–2, demo thoát app tuần 4 và ưu tiên cắt iOS/phần mở rộng nếu tải công việc tăng.

Android bắt buộc, iOS có điều kiện. Nhóm đã có Tâm, Thanh, Phát làm fullstack và Nam làm docs/báo cáo cuối kỳ. Khả thi còn phụ thuộc thời gian mỗi tuần và kinh nghiệm native/queue. Tuổi, Gemini trả phí/ngân sách và chủ vận hành cần xác nhận.

### Mở rộng so với PDF: job dài server

Người dùng đã duyệt job tài liệu dài với BullMQ/worker riêng. MongoDB là lựa chọn bổ sung đang đề xuất theo trao đổi mới, không phải yêu cầu trong PDF gốc hoặc một dependency đã cài. PDF cho cloud fallback có đồng ý; thiết kế mới làm fallback/phân tích dài thành công việc độc lập thay vì HTTP dài. Chat thường vẫn không lưu nội dung server; riêng job cần input/result/checkpoint tạm và metadata bền vững, phải cập nhật privacy/store.

Hai hướng đã so sánh: HTTP trực tiếp đơn giản hơn nhưng không có hợp đồng lấy lại kết quả sau đóng app; queue + worker riêng có kết quả bền vững theo TTL nhưng thêm DB/outbox/storage/ownership/cancel/deletion/chi phí. Chọn hướng hai chỉ cho tài liệu dài, không cho mọi lượt chat.

NestJS có tích hợp `@nestjs/bullmq`, producer thêm job và consumer ở runtime khác [S42]. BullMQ có retry/backoff [S43], nhưng stalled có thể giao lại job [S44] và cần thiết kế idempotent [S45]. Persistence Redis không tự được bật, noeviction quan trọng với queue [S46]. Không suy từ Redis/BullMQ rằng job luôn thành công, provider chỉ gọi/tính phí một lần hoặc dữ liệu không mất khi host/volume hỏng.

MongoDB job/outbox cùng giao dịch, lease/runVersion, manifest immutable, conditional commit và tombstone là **thiết kế đề xuất của Lens** để giải quyết khoảng hở DB ↔ Redis ↔ storage; không phải tính năng BullMQ tự làm toàn bộ. Mốc 202 là accepted đã commit, queued chỉ khi publish được xác nhận. Close app không hủy job accepted; upload chưa xong/chỉ tạo jobId không đủ. Xóa offline server chưa biết, cần pending deletion và TTL.

Các ngưỡng 1 job/bản cài, 5/ngày, 15 phút deadline, 3 lần thực thi, input ≤24 giờ/result 24 giờ sau thành công và ≤48 giờ từ accepted là giả thuyết thử nghiệm trong spec, không giới hạn mặc định của thư viện. Volume tệp VPS là interface dự kiến; nhà cung cấp/ORM/phiên bản thực tế chưa cài/chốt, phải đo chi phí và tương thích. Drizzle/TanStack Query trước đó là đề xuất tối ưu, không tự coi đã được cài.

## Đối chiếu nội dung PDF 1.1

| Phần trong PDF | Nội dung | Cách đưa vào đặc tả |
| --- | --- | --- |
| 1. Tóm tắt | Trợ lý di động, ưu tiên trên máy | Mục tiêu và kiến trúc tổng quan |
| 2. Thay đổi | React Native, lịch hệ thống, không tài khoản | Giữ mobile/lịch native; tài khoản đổi theo yêu cầu mới, không phải PDF bắt buộc |
| 3. Bối cảnh | Nhiều loại đầu vào, máy yếu, riêng tư | Giữ vấn đề và kế hoạch đo thiết bị |
| 4. Giải pháp | Đọc chữ → AI → bản nháp → xác nhận | Sơ đồ tạo lịch, xác nhận tại phần mã nền tảng |
| 5. Công nghệ | Gateway mỏng, PDF trên máy | Giữ local; mở rộng job cloud lưu nội dung tạm có consent, không còn stateless hoàn toàn |
| 6. Thích nghi | Bộ nhớ/pin/nhiệt/mạng | Ngưỡng thử nghiệm, xử lý tuần tự trước |
| 7. Chỉ số | Trò chuyện 90%, lịch 18/20, xác nhận 100%, lỗi ≤2% | Tiêu chí có dữ liệu chuẩn và mẫu đếm rõ |
| 8. Phạm vi | Ảnh/tài liệu/lịch/mất mạng/báo cáo | Giữ yêu cầu; thêm job tài liệu, lấy kết quả sau đóng app và ca JOB-01–36 |
| 9. Riêng tư | Xác thực, xác nhận, dữ liệu lịch tối thiểu | Tách quyền và sự đồng ý; thời gian bận mặc định |
| 10. Cửa hàng | Android/iOS, quyền riêng tư, người thử | Danh sách phát hành và yêu cầu nền tảng |
| 11. 8 tuần | Thử nền tảng trước, bảo mật/phát hành sau | Xác thực thử từ tuần 1, kiểm thử giới hạn tuần 4–5 |
| 12. Môn học | Lịch, mã nền tảng, SQLite, thiết bị, phát hành | Giải thích năng lực di động cần thực hiện |

## Điểm cần làm rõ trước lập trình

| Mã | Vấn đề | Quyết định và phương án thay thế |
| --- | --- | --- |
| R-01 | Lưu/đọc lịch native không bảo đảm dữ liệu cloud mới nhất | Chỉ báo dữ liệu trên máy; Google ↔ OS do bộ đồng bộ tài khoản, OS → Lens qua coordinator làm mới; kiểm local/tắt sync/mất mạng/thu hồi quyền |
| R-02 | Android cũ không có khả năng lấy chữ PDF mới | API 35+ lấy chữ nếu hỗ trợ; cũ hơn chuyển trang thành ảnh rồi đọc chữ [S07] |
| R-03 | Không mở nhiều trang trên cùng bộ kết xuất | Tuần tự mặc định; tăng tốc chỉ sau đo và giới hạn tài nguyên [S06] |
| R-04 | Máy chủ không trạng thái không đủ cho bảo mật hoặc job bền vững | Chat không lưu mặc định; security/job/outbox ở MongoDB, input/result job tạm trong storage riêng [S15–17,S42–46] |
| R-05 | Gói Gemini miễn phí không chỉ cần chính sách quyền riêng tư | Dữ liệu thật dùng trả phí; miễn phí dùng dữ liệu tổng hợp phù hợp điều khoản [S21] |
| R-06 | Một số sinh viên có thể dưới 18 tuổi | Bản đầu cho người từ 18; phục vụ người nhỏ hơn cần nghiên cứu nhà cung cấp và chính sách mới |
| R-07 | Mã bản nháp không bảo đảm ghi lịch đúng một lần tuyệt đối | Nhật ký thao tác, trạng thái chưa rõ và kiểm lịch trước thử lại |
| R-08 | Thư viện xác thực Expo còn thay đổi | Cố định phiên bản, thử sớm; thay bằng mã nền tảng nếu cần, không bỏ xác thực bản thật [S15] |
| R-09 | Quyền đọc/ghi khác giữa hệ điều hành | Kiểm theo phiên bản; không đọc được không có nghĩa lịch trống [S10–12] |
| R-10 | “Ứng dụng không có bí mật” quá tuyệt đối | Không có khóa nhà cung cấp; thông tin bản cài vẫn cần SecureStore và xử lý cài lại [S14] |
| R-11 | SQLite/vùng riêng không tự là mã hóa đầu cuối | Công bố giới hạn, kiểm sao lưu; mã hóa thêm cần thử tương thích [S13] |
| R-12 | Có mạng lại khi ứng dụng đóng không bảo đảm gửi ngay | Gửi khi mở lại, có hạn chờ và hỏi lại sự đồng ý [S18] |
| R-13 | Nhắc việc không chắc đúng phút | Một cơ chế nhắc, kiểm quyền và giới hạn hệ điều hành [S19] |
| R-14 | Chữ đọc ít không là độ tin cậy được chuẩn hóa | Xem/sửa/chụp lại và xác nhận lịch, không giả chỉ số chính xác |
| R-15 | Xây dựng iOS từ Windows không thay kiểm mã/thiết bị | EAS hỗ trợ xây dựng; iPhone thật và ký/kiểm vẫn cần [S02,S32] |
| R-16 | Mở kiểm thử tuần 6 dễ trễ 8 tuần | Chuẩn bị tài khoản tuần 1, đợt giới hạn tuần 4–5 [S29] |
| R-17 | Nút báo cáo không đủ nếu không ai tiếp nhận | Hộp tiếp nhận, người xử lý, thời hạn lưu và mã yêu cầu xóa [S28] |
| R-18 | Gửi PDF có thể gửi cả nội dung chưa chọn | Xem rõ dữ liệu/trang được gửi; lưu tệp tại AI nếu có cần quy trình riêng [S40] |
| R-19 | Sửa lịch cloud khi Lens đóng có thể khiến nhắc riêng cũ | Ưu tiên nhắc OS; Lens đối chiếu nhắc riêng khi mở lại và xác minh được sự kiện; công bố giới hạn, không ghi lại sự kiện |
| R-20 | Không thấy sự kiện trong khoảng không đồng nghĩa đã xóa | Lookup mã sự kiện liên quan, phân biệt dời ngoài khoảng/lỗi quyền/không tìm thấy đã xác minh; không quét toàn bộ lịch |
| R-21 | Queue server không thay mobile outbox | SQLite giữ yêu cầu chưa gửi/tham chiếu/xóa chờ; Redis giữ job server đã tiếp nhận |
| R-22 | DB commit không đồng nghĩa Redis đã nhận | Job + outbox cùng giao dịch, dispatcher riêng và trạng thái accepted/dispatch_pending/queued |
| R-23 | Worker riêng vẫn có thể stalled/chạy lại | Lease/runVersion, checkpoint, conditional commit, giới hạn retry/deadline; không hứa exactly-once |
| R-24 | Có tài khoản không đồng nghĩa ai biết jobId cũng được đọc | Owner là userId đã xác thực, installationId chỉ phục vụ integrity/rate limit, kiểm từng endpoint và volume tệp riêng |
| R-25 | Xóa app không tự gửi được xóa server | PendingRemoteDeletions tối thiểu khi offline, trạng thái trung thực và TTL; gỡ/cài lại không khôi phục quyền |
| R-26 | TTL tệp không tự xóa checkpoint/provider files/bản sao lưu | Cleanup + quét đối soát, chặn read quá hạn, cảnh báo và hạn backup; không bảo đảm thu hồi bên thứ ba |
| R-27 | Một VPS không cách ly lỗi host | Process/container/resources riêng nhưng DB/Redis/storage/host vẫn là phụ thuộc chung; có diễn tập failure |

## Nguồn chính thức

Tên sản phẩm, thư viện và mã API giữ nguyên để tra cứu; phần giải thích được viết bằng tiếng Việt.

| Mã | Nguồn | Điều xác minh và ảnh hưởng |
| --- | --- | --- |
| S01 | [Bản xây dựng phát triển Expo](https://docs.expo.dev/develop/development-builds/introduction/) | Cần bản riêng để kiểm mã nền tảng; Expo Go không đại diện gói phát hành. |
| S02 | [Câu hỏi về bản phát triển Expo](https://docs.expo.dev/develop/development-builds/faq/) / [Xây dựng trên dịch vụ EAS](https://docs.expo.dev/build/introduction/) | Có quy trình xây dựng từ Windows; thiết bị và ký ứng dụng vẫn cần chuẩn bị. |
| S03 | [Tùy chỉnh mã nền tảng](https://docs.expo.dev/workflow/customizing/) | Mô-đun Expo và cấu hình bổ sung phù hợp mã Kotlin/Swift. |
| S04 | [Nhận dạng chữ trên Android](https://developers.google.com/ml-kit/vision/text-recognition/v2/android) | Chọn mô hình Latin đóng gói để dùng khi mất mạng; xét mức Android tối thiểu cùng Expo. |
| S05 | [Ngôn ngữ nhận dạng chữ](https://developers.google.com/ml-kit/vision/text-recognition/v2/languages) | Có tiếng Việt; chất lượng trên ảnh cụ thể vẫn phải đo. |
| S06 | [Kết xuất PDF trên Android](https://developer.android.com/reference/android/graphics/pdf/PdfRenderer) | Kiểm vòng đời trang, đóng tài nguyên và giới hạn xử lý đồng thời. |
| S07 | [Trang PDF trên Android](https://developer.android.com/reference/android/graphics/pdf/PdfRenderer.Page) | Lấy chữ trực tiếp có từ API 35; kiểm hệ điều hành đang chạy, không dựa vào API đích. |
| S08 | [Trang PDF trên iOS](https://developer.apple.com/documentation/pdfkit/pdfpage) | Ứng viên xử lý PDF; trang Apple cần JavaScript nên chi tiết phải xác minh bằng bộ công cụ thực tế. |
| S09 | [Trạng thái nhiệt Android](https://developer.android.com/reference/android/os/PowerManager) / [Trạng thái nhiệt iOS](https://developer.apple.com/documentation/foundation/processinfo/thermalstate-swift.enum) | Dùng mức cảnh báo nhiệt, không giả nhiệt độ °C; phần iOS cần thử thực tế. |
| S10 | [Lịch trong Expo](https://docs.expo.dev/versions/latest/sdk/calendar/) | Giao tiếp hiện hành và cũ khác nhau; kiểm quyền và phiên bản thư viện. |
| S11 | [Lịch hệ thống Android](https://developer.android.com/identity/providers/calendar-provider) | Đọc/ghi trực tiếp và biểu mẫu hệ thống khác quyền; tài khoản/đồng bộ thuộc hệ điều hành. |
| S12 | [Quyền lịch trên iOS](https://developer.apple.com/documentation/eventkit/accessing-calendar-using-eventkit-and-eventkitui) | Cần kiểm quyền đọc/ghi/chỉ ghi trên các phiên bản iOS. |
| S13 | [SQLite trong Expo](https://docs.expo.dev/versions/latest/sdk/sqlite/) | Kiểm giao dịch bất đồng bộ và ghi đồng thời; mã hóa không mặc định bật. |
| S14 | [Lưu thông tin bảo mật](https://docs.expo.dev/versions/latest/sdk/securestore/) | Hành vi sao lưu/gỡ ứng dụng khác nền tảng; không dùng làm kho hội thoại. |
| S15 | [Xác thực ứng dụng trong Expo](https://docs.expo.dev/versions/latest/sdk/app-integrity/) | Thư viện còn thử nghiệm sớm, có thể thay đổi; cố định phiên bản và thử bản phân phối thật. |
| S16 | [Yêu cầu Play Integrity](https://developer.android.com/google/play/integrity/standard) | Máy chủ phải kiểm kết quả và dấu kiểm nội dung; kiểm ở ứng dụng không bảo vệ máy chủ. |
| S17 | [Thiết lập ứng dụng Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity) / [Kiểm ứng dụng tại máy chủ](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server) | Cần quản lý khóa/bộ đếm; xác minh chi tiết bằng thiết bị và bộ công cụ Apple. |
| S18 | [Tác vụ nền Expo](https://docs.expo.dev/versions/latest/sdk/background-task/) | Hệ điều hành quyết định lịch chạy; không bảo đảm gửi ngay khi ứng dụng bị đóng. |
| S19 | [Thông báo Expo](https://docs.expo.dev/versions/latest/sdk/notifications/) | Kiểm quyền, cấu hình và giới hạn thời điểm nhận trên thiết bị. |
| S20 | [Thông tin thiết bị](https://docs.expo.dev/versions/latest/sdk/device/) / [Thông tin pin](https://docs.expo.dev/versions/latest/sdk/battery/) / [Thông tin mạng](https://docs.expo.dev/versions/latest/sdk/netinfo/) | Đo tín hiệu thực; thiếu thông tin thì xử lý bảo thủ, không suy hiệu năng từ tên máy. |
| S21 | [Điều khoản Gemini](https://ai.google.dev/gemini-api/terms) | Xét đối tượng từ 18 tuổi và dữ liệu của gói miễn phí/trả phí; sự đồng ý không thay điều khoản. |
| S22 | [Khu vực hỗ trợ Gemini](https://ai.google.dev/gemini-api/docs/available-regions) | Việt Nam được liệt kê; không mặc định phân phối toàn cầu. |
| S23 | [Đề xuất gọi công cụ](https://ai.google.dev/gemini-api/docs/function-calling) / [Kết quả có cấu trúc](https://ai.google.dev/gemini-api/docs/structured-output) | ứng dụng vẫn phải kiểm dữ liệu và xác nhận thao tác ghi. |
| S24 | [Xử lý lỗi Gemini](https://ai.google.dev/gemini-api/docs/api-errors) / [Cài đặt an toàn](https://ai.google.dev/gemini-api/docs/safety-settings) | Phân loại lỗi và thử lại có giới hạn; không né chặn an toàn. |
| S25 | [Danh sách mô hình](https://ai.google.dev/gemini-api/docs/models) / [Giá Gemini](https://ai.google.dev/gemini-api/docs/pricing) | Chọn mô hình ổn định sau thử; chưa chốt mã mô hình hoặc giá như đã sử dụng. |
| S26 | [Mô-đun NestJS](https://docs.nestjs.com/modules) / [Nhiều ứng dụng trong kho Expo](https://docs.expo.dev/guides/monorepos/) | Phù hợp tổ chức thành phần; cách chia thư mục là lựa chọn dự án. |
| S27 | [Mức API đích Google Play](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) | Ứng dụng mới/cập nhật API 36 từ 31/08/2026; không dựa vào ngoại lệ để lập kế hoạch. |
| S28 | [Chính sách nội dung AI](https://support.google.com/googleplay/android-developer/answer/13985936?hl=en) | Cần báo cáo trong ứng dụng và ngăn nội dung bị cấm, không chỉ cảnh báo. |
| S29 | [Kiểm thử tài khoản cá nhân](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) | Tài khoản thuộc diện cần 12 người liên tục 14 ngày; không tự động được quyền chính thức. |
| S30 | [Khai báo an toàn dữ liệu](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) | Xét dữ liệu rời thiết bị và SDK; khai báo khớp hành vi thực tế. |
| S31 | [Trang bộ nhớ Android 16 KB](https://developer.android.com/guide/practices/page-sizes) | Kiểm thư viện và đóng gói/chạy thực tế, không chỉ xây dựng thành công. |
| S32 | [Đăng ký Apple](https://developer.apple.com/programs/enroll/) / [Đăng ký Google Play](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) | Tham khảo Apple 99 USD/năm, Play 25 USD đăng ký; kiểm giá/miễn giảm lúc thanh toán. |
| S33 | [Hướng dẫn duyệt ứng dụng Store](https://developer.apple.com/app-store/review/guidelines/) | Xin đồng ý trước gửi AI bên thứ ba; xét quyền riêng tư và chức năng thực. |
| S34 | [Khai báo quyền riêng tư Apple](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/) | Xét toàn bộ SDK/máy chủ/AI, không chọn không thu thập chỉ vì lưu trên máy. |
| S35 | [Yêu cầu nộp ứng dụng Apple](https://developer.apple.com/news/upcoming-requirements/) | Xcode 26+/SDK iOS 26+ theo yêu cầu từ 28/04/2026; mức cài tối thiểu là vấn đề riêng. |
| S36 | [Nộp ứng dụng qua EAS](https://docs.expo.dev/deploy/submit-to-app-stores/) | Tải gói lên không tương đương được duyệt hoặc phát hành. |
| S37 | [Chọn ảnh](https://docs.expo.dev/versions/latest/sdk/imagepicker/) / [Chọn tài liệu](https://docs.expo.dev/versions/latest/sdk/document-picker/) / [Quản lý tệp](https://docs.expo.dev/versions/latest/sdk/filesystem/) | Kiểm quyền đọc, tệp từ nhà cung cấp và sao chép; không giả luôn có đường dẫn cục bộ. |
| S38 | [Yêu cầu SDK Apple](https://developer.apple.com/support/third-party-SDK-requirements/) | Kiểm bản kê quyền riêng tư, lý do API và chữ ký theo thư viện thật. |
| S39 | [Chuẩn bị xét duyệt Play](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en) | Khai báo nội dung, độ tuổi, quảng cáo và hướng dẫn truy cập. |
| S40 | [Quản lý tệp Gemini](https://ai.google.dev/gemini-api/docs/files) | Nếu dùng lưu tệp phía AI phải bổ sung vòng đời và dọn tệp. |
| S41 | [ContentObserver Android](https://developer.android.com/reference/android/database/ContentObserver) | Cơ chế thông báo thay đổi dữ liệu; bridge lịch cụ thể và xử lý tín hiệu phải thử trên máy thật, không thay fallback đọc lại. |
| S42 | [Queues NestJS](https://docs.nestjs.com/techniques/queues) | Producer/consumer BullMQ ở các process; không đăng ký consumer dài vào API root. |
| S43 | [Retry BullMQ](https://docs.bullmq.io/guide/retrying-failing-jobs) | attempts/backoff; giới hạn DB/deadline/budget là logic Lens bổ sung. |
| S44 | [Stalled BullMQ](https://docs.bullmq.io/guide/jobs/stalled) | Worker mất lock có thể giao lại; stalled là sự kiện, không trạng thái riêng. |
| S45 | [Job idempotent](https://docs.bullmq.io/patterns/idempotent-jobs) | Retry cần kết quả nhất quán; provider billing exactly-once không được suy ra. |
| S46 | [BullMQ production](https://docs.bullmq.io/guide/going-to-production) | Cấu hình persistence/AOF và noeviction, kiểm reconnect/graceful shutdown và giới hạn dữ liệu queue. |

Các trang Apple S08/S09/S12/S17 không trả đầy đủ nội dung trong công cụ đọc do yêu cầu JavaScript. Chi tiết mã, quyền, khóa và bộ đếm cần xác minh bằng tài liệu/bộ công cụ Apple khi thử nghiệm. Không coi chúng là tính năng đã kiểm bằng mã thực thi.

## Thử nghiệm bắt buộc và phương án nếu không đạt

| Thử nghiệm | Thời gian | Bằng chứng cần đạt | Nếu không đạt |
| --- | --- | --- | --- |
| Expo/mã nền tảng trên máy yếu và 16 KB | Tuần 1, 2–3 ngày | Cài được, ghi bộ nhớ/OS/API, đọc chữ, xác nhận lịch | Đổi phiên bản tương thích; báo nếu máy mục tiêu bị loại |
| PDF | Mẫu nhỏ tuần 1, hoàn thiện tuần 3 | Trang có chữ/quét, API cũ/mới, hủy và bộ nhớ | PDF trực tuyến có đồng ý là thay đổi phạm vi; giữ ảnh đọc chữ trên máy |
| Trả lời xuất hiện dần | Tuần 1–2 | Máy thật nhận dữ liệu/hủy/lỗi, không thực hiện đề xuất chưa đầy đủ | Dùng kết nối đã kiểm hoặc phản hồi đầy đủ, công bố thay đổi |
| Play Integrity | Bắt đầu tuần 1, kiểm tuần 2 | Bản thật hợp lệ, nội dung sai/gửi lại bị chặn | Sửa cấu hình/mã nền tảng; chưa đạt chỉ gọi bản thử |
| Quyền lịch và phục hồi ghi | Tuần 1/4 | Từ chối/chỉ ghi/thu hồi/ứng dụng đóng sau lưu | Biểu mẫu thủ công, không báo kết quả giả |
| iOS | Quyết định cuối tuần 1 | Thiết bị/tài khoản/EAS/lịch/PDF/xác thực | Chỉ Android, không dành tuần 8 cứu iOS |
| Thích nghi thiết bị | Tuần 3–5 | Ba nhóm máy, số liệu và cách xử lý cố định để so | Hạ giới hạn bảo thủ, không khẳng định tăng tốc chưa đo |
| Gemini trả phí/ngân sách | Trước dữ liệu thật | Chủ thanh toán, thị trường/tuổi/mô hình/giới hạn | Dữ liệu tổng hợp đến khi được phép; đổi nhà cung cấp cần nghiên cứu lại |
| Cloud job độc lập app | POC tuần 1–2, demo tuần 4 | API/worker hai process, accepted/outbox/owner và đóng app lấy result | Thu hẹp text-only trước; không đạt thì xin duyệt hoãn cloud, không bỏ local |
| Queue/DB/storage fault | Tuần 2–6 | JOB-12–24: publish crash, Redis/worker restart, lease, conditional commit | Chặn tiếp nhận mới, giữ status/deletion/local; sửa trước phát hành |
| Consent/delete/TTL cloud | Tuần 4–6 | JOB-25–36: offline xóa, late output, owner, cleanup/provider file, expire | Tắt cloud mới, dọn backlog; không phát hành nếu privacy sai |

## Cách đo hiệu quả

Bộ dữ liệu mẫu không cá nhân: 10 ảnh tiếng Việt với góc/độ rõ/số sự kiện khác nhau, 5 PDF quét/có chữ/trộn nội dung và 20 ca lịch có ngày giờ/múi giờ. Tệp hỏng/quá lớn có tập riêng.

Ghi thiết bị, bộ nhớ, OS, phiên bản ứng dụng/mô hình, cấu hình xử lý và mạng. Mỗi dữ liệu lặp 5 lần sau khởi động, đo lần đầu riêng. Dùng cùng đầu vào so với cách xử lý cố định độ phân giải cao.

Đo thời gian mỗi ảnh/trang, bộ nhớ đỉnh, pin của lô cố định, dung lượng truyền, thời gian từ chụp đến bản nháp và số lỗi. Ghi trung vị và mức mà 95% lần đo không vượt, kèm số mẫu. Không trộn thời gian giao diện/camera vào thời gian đọc chữ để so thiếu công bằng.

Pin phần trăm là phép đo thô nên giữ điều kiện và lặp. Không làm nóng máy nguy hiểm để tạo ca thử; dùng kiểm đơn vị cho mức nhiệt giả lập và ghi mức quan sát trên máy thật. Thích nghi phải giảm tài nguyên hoặc tránh lỗi mà vẫn đạt độ chính xác lịch.

## Ước lượng chi phí

Chi phí tháng = chat + số lần gọi AI trong job (kể cả retry/chunk) + VPS/CPU/RAM worker + MongoDB/Redis persistence + dung lượng volume/lưu lượng mạng + xây dựng/cửa hàng. Không chỉ tính số job thành công.

Đo mức sử dụng thực và giá mô hình lúc chọn; không coi ứng dụng miễn phí suy ra AI miễn phí. Máy chủ có giới hạn cứng dưới ngân sách được duyệt, cảnh báo 80%/100% và chế độ chỉ trên máy khi hết ngân sách.

Có quy trình thay khóa, xử lý lạm dụng và chi phí chưa rõ. Hạn mức theo bản cài không giải quyết tuyệt đối việc gỡ/cài lại hoặc giả nhiều bản cài.

Đo thêm upload/queue wait/dispatch/execute/download, stalled/retry/cancel và cleanup lag. Demo cố định: gửi job nhận 202 → đóng app → worker hoàn tất → mở lại nhập một lần; thêm kill worker, mất response submit, xóa offline và result hết hạn. Dùng cùng input local/cloud, nêu khác biệt độ chính xác, bytes gửi, pin và chi phí; không gộp queue wait vào thời gian OCR để so thiếu công bằng.

## Những điều chưa thể kết luận

Đã biết nhóm có Tâm, Thanh, Phát làm fullstack và Nam làm docs/báo cáo/slide cuối kỳ. Chưa biết thời gian mỗi tuần, biến thể Vivo/OS, iPhone/tài khoản, loại tài khoản Play, ngân sách, cấu hình VPS/storage, chủ vận hành và rubric môn học. Chưa có số liệu tương thích, nhiệt, thời gian, recovery/queue/storage cost, độ trễ Google → OS → Lens hoặc kết quả duyệt.

Nếu mở thị trường mới, kiểm pháp lý/quyền riêng tư là công việc riêng; danh sách kỹ thuật không thay tư vấn pháp lý. Không có tài liệu nào bảo đảm được cửa hàng duyệt.

## Căn cứ MongoDB và volume tệp

MongoDB chỉ bổ sung metadata server; SQLite local giữ nguyên. Transaction nhiều document cần replica set hoặc sharded cluster, không standalone; POC một-node replica set không đồng nghĩa high availability. MongoDB giới hạn BSON document 16 MiB; đề xuất này không lưu binary trong document hoặc dùng GridFS, mà để tệp tạm trong volume riêng. TTL index dọn không tức thời và không dọn filesystem: vẫn cần chặn expiresAt và cleanup worker. Đây là thiết kế đề xuất, package đã có lockfile, chưa DB runtime triển khai.

- [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/): giao dịch và atomicity.
- [Production considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/): standalone không hỗ trợ transaction nhiều document.
- [MongoDB limits](https://www.mongodb.com/docs/manual/reference/limits/): giới hạn BSON document.
- [TTL indexes](https://www.mongodb.com/docs/manual/core/index-ttl/): cleanup nền không tức thời.

## Nghiên cứu bổ sung admin và rollback

Admin/flags/retention là yêu cầu mở rộng, không bắt buộc bởi PDF; admin identity riêng, mobile có tài khoản theo yêu cầu mới. Chi tiết [DB](database-design.md), [admin](product-spec.md#platform-admin-va-feature-flag), [CD](product-spec.md#cd-va-rollback-tren-vps). Chưa có phiên bản Docker/React/NestJS cài để xác nhận compatibility, phải chốt khi scaffold.

Compose có readiness với dependency health tương ứng nhưng không tự rollback mọi lỗi. Bind mount phụ thuộc host/path/quyền, cần marker/probe để không mount nhầm thư mục trống. Image prune -a có thể xóa bản rollback không có container tham chiếu: Lens cần lock/catalog/pin/digest allowlist, không prune toàn host. 5 digest tính active/candidate/last-good, không image hạ tầng; một build cho API/worker/admin static nhưng process riêng.

Auto restore một lần là logic Lens cần triển khai/test; không sửa lỗi shared host/volume/DB. Image rollback không down migration, phải kiểm compatibility. PR template tự chèn description, không tự bắt đọc hay chặn merge: cần validator/review/check/branch protection có quyền và plan phù hợp. Hiện chưa có workflow/ruleset được bật.

Chốt phạm vi: manual rollback chỉ từ nút/job trên CD, không từ platform admin; admin xem release/status chỉ đọc. Mọi thay đổi code/config/docs bắt buộc MR/PR đúng mẫu và review theo quy định nhóm; gate tự động vẫn chưa bật.

- [Compose readiness](https://docs.docker.com/compose/how-tos/startup-order/).
- [Bind mounts](https://docs.docker.com/engine/storage/bind-mounts/).
- [Image prune](https://docs.docker.com/reference/cli/docker/image/prune/).
- [GitHub PR template](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/creating-a-pull-request-template-for-your-repository).
- [Protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

POC/gate mới: admin role/MFA/revision/stale/CSRF; deploy lock/mount probe/drain/readiness; rollback khi registry ngừng; retention đủ 5; incompatible schema/deployer crash/restore cũng fail. Không coi docs là bằng chứng đã đạt.

## Scope mới: tài khoản và Google identity

User yêu cầu register/login/Google OAuth/password/role và giao Tâm. Khác PDF 1.1 không tài khoản, nhưng giữ SQLite/mobile OCR/lịch native. Google sign-in không Google Calendar scope. Android native sign-in cần development build/client ID/package/SHA phù hợp; backend xác minh ID token và subject, không auto link cùng email. iOS phải đánh giá Guideline 4.8; có account thì thêm deletion/privacy/web deletion resource.

Nguồn: [Google backend verification](https://developers.google.com/identity/sign-in/android/backend-auth), [Expo Google Sign-In setup](https://react-native-google-signin.github.io/docs/setting-up/expo), [Expo OAuth](https://docs.expo.dev/guides/authentication/), [Play deletion](https://support.google.com/googleplay/android-developer/answer/13327111), [Apple review](https://developer.apple.com/app-store/review/guidelines/), [NestJS MongoDB/schema](https://docs.nestjs.com/techniques/mongodb).

Lượt scaffold ban đầu chỉ package/folder/module/schema; lượt Auth sau đã triển khai nghiệp vụ BE và mobile session. Mẫu MR đã được nhóm cung cấp trực tiếp và lưu nguyên cấu trúc bốn mục What changed / Why / Verification evidence / How to re-test. Đây không là bằng chứng validator đã chạy: chưa có scripts/git/validate-mr-description.sh trong harness local và CI gate của project chưa triển khai.

## Phiên bản scaffold và bằng chứng hiện tại

Expo 57.0.27, React 19.2.3, React Native 0.86.0, NestJS 12.1.2, @nestjs/mongoose 12.0.0, @nestjs/jwt 12.0.2, Google Sign-In native 16.1.5 và google-auth-library 11.1.0; phiên bản resolved transitive trong package-lock.json. SDK mapping được đối chiếu tài liệu Expo và bundledNativeModules; npm workspaces là khung hiện tại. Node kiểm thực tế 22.16.0.

npm audit sau triển khai Auth báo 43 cảnh báo (27 moderate/16 high), trong cây Expo/React Native và Jest/tooling; không suy thành tất cả đều exploit ở mobile runtime hoặc đã an toàn. Không chạy audit fix --force khi đề xuất hạ SDK/RN cũ không tương thích. Phát/Tâm cần review advisory/patch/upgrade có tests trước production; đây là rủi ro chưa giải quyết, không gate pass.

Đã có mobile session tests/typecheck và backend HTTP/transaction tests trên MongoDB replica set tạm, khác test scaffold cũ. SMTP/Google external boundary mock, chưa email/Google thật hoặc native build; readiness chỉ scope auth-api, không production/store readiness.

## Chốt token mobile và cấu trúc Auth

Người dùng duyệt hướng theo nền tảng: mobile refresh trong Expo SecureStore, access chỉ memory; web refresh HttpOnly cookie. SecureStore dùng Android Keystore/iOS Keychain, không bảo đảm máy root/jailbreak; iOS có thể giữ dữ liệu sau uninstall. Chọn WHEN_UNLOCKED_THIS_DEVICE_ONLY, không requireAuthentication cho silent refresh; cần device tests và UX khi storage bị khóa/reinstall. Không lưu token SQLite/AsyncStorage. [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/).

BE rotation/reuse detection cho public client, atomic CAS; reset/revoke có transaction/authVersion fence, password Argon2id 19 MiB/2 lượt/parallelism 1. Native refresh single-flight/generation; lost response có thể yêu cầu login lại. Không gọi phương án nào an toàn tuyệt đối hoặc thống kê thị phần từ docs. [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

Native Google package 16.1.5 SignInParams hiện chỉ loginHint, chưa nonce do Lens phát hành; server dùng google-auth-library verify signature/aud/iss/exp + email_verified/sub. Không auto-merge trùng email. Chưa claim ID-token replay binding, explicit account linking hoặc Google-only password đã làm. [Google backend verification](https://developers.google.com/identity/sign-in/web/backend-auth).

NestJS 12 là ESM: gateway package type=module, TypeScript NodeNext, import tương đối .js, Jest ESM/ts-jest không emit dist-test. BE src/features là feature modules; src/infrastructure config/database. FE src là React/TS, modules chỉ Expo local native modules, không phải layer nghiệp vụ thứ hai. [NestJS modules](https://docs.nestjs.com/modules), [Expo autolinking](https://docs.expo.dev/modules/autolinking/).

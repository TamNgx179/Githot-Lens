# Hồ sơ Google Play và công bố dữ liệu

Trạng thái: **Technical draft, chưa nộp Play Console**. Rà bổ sung ngày 21/12/2026 theo source 0.1.3/code4; không phải biên nhận đã kiểm APK đang cài. App: Githot Lens, package `com.githotlens.app`. Liên hệ hỗ trợ/riêng tư do chủ dự án cung cấp: **minhtam1792005@gmail.com**. Tên pháp lý/chủ tài khoản, thị trường và cam kết vận hành vẫn do chủ dự án xác nhận trong Console. [Bảng bằng chứng và mục còn thiếu](review-2026-12-21.md) phân biệt source, HTTP công khai và nghiệm thu thiết bị.

## Thông tin cửa hàng

Tên: Githot Lens

Mô tả ngắn VI: Đọc tài liệu, hỏi AI và chuẩn bị lịch hẹn có xác nhận.

Short description EN: Read documents, ask AI and prepare calendar events with your confirmation.

Mô tả VI: Lens trích chữ từ ảnh/PDF trên Android, cho bạn kiểm tra theo trang, hỏi đáp với nguồn trích dẫn và chuẩn bị bản nháp lịch. Bạn chọn Google Calendar hoặc lịch trên máy, kiểm tra ngày giờ rồi xác nhận trước khi lưu. Ứng dụng hỗ trợ nhắc lịch, thông báo kết quả và xuất lịch CSV. AI/OCR có thể sai. Các tính năng cloud cần mạng, hạn mức và bước gửi/đồng ý tương ứng; thông báo có thể đến chậm. Nội dung local không có nghĩa vẫn ở trên máy sau khi bạn chọn gửi cloud. Không quảng cáo tư vấn chuyên môn hoặc tính chính xác tuyệt đối.

EN: Lens extracts text from images/PDFs on Android, lets you review pages, ask questions with citations and prepare calendar drafts. Choose Google Calendar or a device calendar, review dates and confirm before saving. Reminders, completion notifications and CSV export are available. AI/OCR may be wrong. Cloud features require connectivity, quota and the corresponding send/consent step; notifications may be delayed. Choosing a cloud action transfers selected content off-device. No professional-advice or accuracy guarantee is made.

Ảnh chụp phải lấy từ bản thật với dữ liệu tổng hợp: Chat/citation, tài liệu/OCR, review lịch có xác nhận, thông báo, Help. Không dùng screenshot mock hoặc chứa email/tài liệu cá nhân. Kiểm kích thước/định dạng ngay trong Console lúc nộp; có icon không đồng nghĩa bộ asset store đã đủ.

## Data safety: dữ liệu cần khai báo

Đây là bảng chuẩn bị, **không phải biểu mẫu đã gửi**. Đối chiếu định nghĩa thu thập/chia sẻ và ngoại lệ user-initiated trong Console; không suy “không chia sẻ” chỉ vì bên thứ ba là provider.

| Nhóm Console cần xét | Dữ liệu/thao tác thực tế | Mục đích và kiểm trước khi nộp |
| --- | --- | --- |
| Personal info | Email, tên, điện thoại/địa chỉ tùy chọn | Quản lý tài khoản; trường tùy chọn không bắt buộc; xóa qua tài khoản |
| Photos/videos, files/docs | Avatar và nội dung được chọn gửi cloud | Avatar chỉ thumbnail; OCR local tách upload; kiểm payload/provider |
| Messages/other user content | Câu hỏi/lịch sử gửi chat, đoạn trả lời báo cáo | AI hoặc xử lý báo cáo; chat stateless không đồng nghĩa provider không giữ |
| Calendar | Tiêu đề, giờ, địa điểm/cache lịch chọn, thao tác ghi | Google sync qua backend; native không mirror toàn lịch; không AI mặc định |
| App activity | Yêu cầu job, quota, report; sự kiện sử dụng tính năng của SDK cần xét riêng | Không có analytics sản phẩm/quảng cáo riêng trong manifest npm đã rà; không suy SDK không thu thập usage analytics |
| Device or other IDs | Installation ID, FCM token gắn owner/session; mã cài đặt của ML Kit cần đối chiếu bản SDK | Push người dùng bật và chẩn đoán SDK; không mã quảng cáo; mã cài đặt không tự là dữ liệu vô danh |
| Diagnostics | Metadata lỗi/health/audit của Lens; metadata thiết bị/app, hiệu năng và sự kiện ML Kit | Không raw prompt/token trong log Lens; kiểm SDK/transitive dependencies và traffic của APK thật, không suy OCR offline nghĩa là không có telemetry |

Khai báo encryption in transit, deletion request, optional/required và ephemeral chỉ sau đối chiếu triển khai. Không chọn “không thu thập” cho toàn app. Nguồn: [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en), [User Data](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).

Source native đóng gói `com.google.mlkit:text-recognition:16.0.1`. [ML Kit disclosure](https://developers.google.com/ml-kit/android-data-disclosure) liệt kê metadata/installation IDs/performance và usage diagnostics; tài liệu chỉ mô tả phiên bản SDK mới nhất nên chưa chứng minh payload của 16.0.1. [Firebase disclosure](https://firebase.google.com/docs/android/play-data-disclosure) cũng cần đối chiếu đúng phiên bản và cấu hình FCM/Firebase Installations thực đóng gói. Bản nháp policy đã bổ sung mục chẩn đoán SDK; vẫn cần kiểm dependency graph/traffic và chủ dự án duyệt trước công bố.

## Người duyệt và App access

1. Cấp tài khoản reviewer thử riêng, không dùng tài khoản cá nhân hoặc đưa mật khẩu vào Git. Điền thông tin an toàn trực tiếp trong App access.
2. Mở app, đăng nhập email hoặc Google theo cấu hình. Help nằm trong Hồ sơ, dùng được offline.
3. Dùng văn bản tổng hợp: “Họp Sao Mai ngày 25/12/2026, 09:00–10:00”. Kiểm nội dung trước khi gửi cloud.
4. Chọn nguồn lịch thử trước khi review/lưu. Không bắt reviewer cấp lịch Google cá nhân để thử mọi chức năng.
5. Xem draft, xác nhận thủ công; dùng báo cáo câu trả lời ngay trong Chat. Xóa tài khoản thử ở Hồ sơ khi kết thúc.
6. Nêu rõ tính năng cần mạng/quota, thao tác nếu dịch vụ tạm ngừng. Đảm bảo backend và email reviewer hoạt động trong suốt kỳ duyệt.

## Disclosure cần đối chiếu trong build

| Điểm hiển thị | Nội dung phải có |
| --- | --- |
| Google Calendar authorization | Dữ liệu đọc/lưu server, sync khi đóng app, nguồn chọn, ngắt/xóa; không gộp với sign-in |
| Chat/cloud/RAG | Provider hiện tại, nội dung thực gửi, mục đích, hạn lưu và quyền từ chối; embedding cũng rời máy |
| Gemini miễn phí | Có thể dùng input/output để cải thiện sản phẩm và human review; **không gửi dữ liệu cá nhân/nhạy cảm/bí mật** |
| Báo cáo AI | Chỉ đoạn trích/lý do/note đã xem; không gửi toàn hội thoại; receipt sau tiếp nhận |
| Xóa tài khoản | Mất tài khoản/local data, server cleanup và lỗi; giữ sự kiện nguồn và file đã export |

Đồng ý không hợp thức hóa hành vi provider cấm. Cấu hình GPT qua Codex với tài khoản ChatGPT nhóm có quyết định giữ lại ngày 13/12 trong spec, nhưng quyết định đó **không phải giấy phép của nhà cung cấp**. Trước public release cần bằng chứng điều khoản/ủy quyền cho đúng cách triển khai hoặc chuyển sang dịch vụ API được phép. Không âm thầm chuyển provider/bật billing hoặc bỏ consent để làm gate xanh.

## Xóa và hỗ trợ ngoài app

Người dùng gửi yêu cầu tới minhtam1792005@gmail.com, ghi “Githot Lens – yêu cầu xóa tài khoản” và email của tài khoản cần xóa; không gửi mật khẩu/token/khóa. Nhóm cần xác minh quyền sở hữu phù hợp trước khi xóa để tránh xóa nhầm. Luồng trong app vẫn chỉ yêu cầu phiên hợp lệ và xác nhận, không thêm mật khẩu/email confirmation vào app.

Trang web công khai phải nêu tên app, cách yêu cầu, phạm vi xóa, dữ liệu giữ lại và liên hệ. Chưa được ghi Published cho đến khi kiểm URL HTTPS thật không đăng nhập và hộp thư có người tiếp nhận. Email đơn lẻ trong tài liệu không thay URL xóa mà Play yêu cầu. [Yêu cầu xóa](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en).

Kiểm GET ngày 21/12/2026: [Privacy](https://api.lens.githot.io.vn/v1/public/privacy), [xóa ngoài app](https://api.lens.githot.io.vn/v1/public/account-deletion) và `GET /v1/auth/account-links` đạt probe HTTP, không cần phiên và không redirect. Đây là bằng chứng URL hiện truy cập được; chưa chứng minh nhận/xử lý email hay bản policy mới trên nhánh này đã được deploy. Trong app, Privacy/Terms là nội dung đóng gói, không có nút mở các URL này; Help đã sửa hướng dẫn tương ứng. Yêu cầu link trong app của POL-01 còn cần quyết định sản phẩm/kiểm riêng, không tự thêm nút trái với hành vi màn Policy hiện có.

Cập nhật 23/12/2026: trang để khai Console là [Privacy](https://lens.githot.io.vn/privacy), [xóa tài khoản](https://lens.githot.io.vn/account-deletion) và [Terms](https://lens.githot.io.vn/terms), nguồn ở `deploy/site/`. GET không phiên trả HTTP 200, không redirect. Đây chưa phải bằng chứng chủ dự án đã duyệt nội dung, hộp thư có người xử lý hoặc Play đã chấp nhận.

## Các mục không thể kết luận chỉ bằng build

- Privacy/deletion URL hoạt động và operator phê duyệt nội dung; HTTPS không tự chứng minh đúng policy.
- OAuth production verification, đúng package/SHA cho **upload** và **Play App Signing**, scopes/brand/domain.
- App access, Data safety, age/content/ads, quyền phát hành, tài khoản developer và đợt thử bắt buộc theo loại tài khoản.
- Báo cáo pre-launch, Android vitals, provider terms/quota/retention và backup/restore môi trường production.
- AAB đã ký không phải AAB đã tải lên, duyệt hoặc phát hành. Không đổi readiness thành verified nếu thiếu evidence.

Nguồn: [AI content](https://support.google.com/googleplay/android-developer/answer/13985936?hl=en), [Gemini terms](https://ai.google.dev/gemini-api/terms), [OpenAI terms](https://openai.com/policies/terms-of-use/), [16 KB](https://developer.android.com/guide/practices/page-sizes), [signing](https://developer.android.com/studio/publish/app-signing).

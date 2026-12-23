# Chính sách quyền riêng tư / Privacy policy — Githot Lens

Version: 2026-12-23. Technical draft; not a publication or legal/store approval receipt.

Responsible app / Ứng dụng: **Githot Lens**. Contact / Liên hệ: **minhtam1792005@gmail.com** (owner supplied). Chủ dự án xác nhận tên chủ thể vận hành/pháp lý, điều kiện theo khu vực và nội dung cuối trước khi công bố.

## Tiếng Việt

### Tài khoản của bạn

Lens lưu email và thông tin hồ sơ tùy chọn trong MongoDB. Mật khẩu được băm. Access token ở bộ nhớ, refresh token dùng kho bảo mật Android. Số điện thoại và địa chỉ không gửi tới AI. Resend nhận địa chỉ email để gửi thư xác minh và đặt lại mật khẩu. Nhật ký máy chủ có địa chỉ IP, thời điểm và đường dẫn yêu cầu.

### Tài liệu và AI

Lịch sử chat, tài liệu và chữ OCR lưu trên máy. Gửi chat hoặc tác vụ cloud sẽ chuyển nội dung đã chọn, gồm các lượt gần đây trong cùng cuộc trò chuyện, tới Lens và nhà cung cấp AI được công bố. Server hiện hỗ trợ OpenAI GPT qua Codex và Google Gemini cho dự phòng và embedding RAG. Gemini miễn phí có thể dùng đầu vào, đầu ra để cải thiện sản phẩm và có người kiểm duyệt xử lý. Không gửi dữ liệu cá nhân, nhạy cảm hoặc bí mật tới Gemini miễn phí. Đồng ý AI không thay thế giới hạn của nhà cung cấp.

### Lịch và thông báo

Cấp quyền Google Calendar tách khỏi đăng nhập. Dữ liệu lịch đã chọn được server xử lý để đồng bộ và ghi thay đổi đã xác nhận; thông tin cấp quyền được mã hóa. Lịch máy dùng quyền Android. Dữ liệu nhận từ Google Calendar không gửi cho nhà cung cấp AI. Việc Lens sử dụng và chuyển thông tin nhận từ API của Google tuân thủ Google API Services User Data Policy, bao gồm các yêu cầu về Limited Use. FCM dùng token cài đặt cho thông báo đã bật. Không có quảng cáo hoặc mã định danh quảng cáo, và không bán dữ liệu cá nhân.

### Chẩn đoán của SDK

Nhận dạng OCR chạy trên máy. Riêng SDK ML Kit có thể gửi thông tin thiết bị và ứng dụng, mã định danh cài đặt, số đo hiệu năng và sự kiện chẩn đoán tới Google. OCR trên máy không đồng nghĩa SDK không gửi dữ liệu chẩn đoán. Dịch vụ thông báo cũng xử lý mã định danh cài đặt để gửi push. Các mã kỹ thuật này không được coi là dữ liệu vô danh.

### Lưu giữ và xóa

Nội dung local được giữ đến khi xóa. Input/checkpoint cloud được dọn khi kết thúc và không quá giới hạn nhận 24 giờ đã cấu hình; kết quả hết hạn sau 24 giờ và không quá 48 giờ từ khi tiếp nhận. Metadata job tối thiểu có thể giữ 30 ngày. Bản sao tạm của sự kiện lịch và tác vụ lịch hết hạn sau khoảng 7 ngày; kết nối lịch không hoạt động 90 ngày sẽ bị ngắt. Báo cáo AI giữ tối đa 90 ngày; audit admin chỉ metadata tối đa 400 ngày. Nhà cung cấp có thời hạn riêng. Xóa tài khoản trong Hồ sơ để thu hồi truy cập Lens và yêu cầu dọn dữ liệu liên quan. Sự kiện Google/lịch máy và tệp đã xuất vẫn còn. Sự cố có thể làm dọn chậm, không cam kết xóa tức thì log hoặc backup của nhà cung cấp.

### Lựa chọn và liên hệ

Bạn có thể sửa thông tin tùy chọn, xóa nội dung local, ngắt Calendar, tắt push hoặc xóa tài khoản Lens. Yêu cầu riêng tư, xóa ngoài app hoặc hỗ trợ: minhtam1792005@gmail.com. Githot Lens chịu trách nhiệm ứng dụng. Lens dành cho người từ 18 tuổi. Bản đầy đủ: https://lens.githot.io.vn/privacy

## English

### Your account

Lens stores your email and optional profile fields in MongoDB. Passwords are hashed. The access token stays in memory; the refresh token uses Android secure storage. Phone and address are not sent to AI. Resend receives your email address to deliver verification and password reset emails. Server logs contain IP address, time and request path.

### Files and AI

Chat history, documents and OCR text are stored locally. Sending a chat or cloud task transfers selected content, including recent turns of the same conversation, to Lens and the disclosed AI provider. The current server supports OpenAI GPT via Codex and Google Gemini for fallback and RAG embedding. Unpaid Gemini may use inputs and outputs to improve products and human reviewers may process them. Do not submit personal, sensitive or confidential data to unpaid Gemini. AI consent does not override provider restrictions.

### Calendars and alerts

Google Calendar authorization is separate from sign-in. Selected calendar data is processed by the server for sync and confirmed changes; credentials are encrypted. Device calendars use Android permissions. Data received from Google Calendar is not sent to AI providers. Lens’s use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. FCM uses an installation token for enabled notifications. No ads or advertising identifiers are used, and personal data is not sold.

### SDK diagnostics

OCR recognition runs on your device. Separately, the ML Kit SDK may send device and app information, installation identifiers, performance metrics and diagnostic events to Google. On-device OCR does not mean that the SDK sends no diagnostic data. Notification services also process installation identifiers for push delivery. These technical identifiers are not treated as anonymous data.

### Retention and deletion

Local content remains until deleted. Cloud input/checkpoints are cleaned at completion and no later than the configured 24-hour intake limit; results expire after 24 hours and no later than 48 hours from acceptance. Minimal job metadata may remain 30 days. Temporary copies of calendar events and calendar tasks expire after about 7 days; calendar connections inactive for 90 days are disconnected. AI reports are retained up to 90 days; metadata-only admin audits up to 400 days. Provider retention follows its terms. Delete account in Profile to revoke Lens access and request associated cleanup. Google/device events and exported files remain. Cleanup can be delayed by outages and is not an instant deletion promise for provider logs or backups.

### Your choices and contact

You can edit optional fields, delete local content, disconnect Calendar, disable push or delete your Lens account. For privacy, deletion outside the app or support, contact minhtam1792005@gmail.com. Githot Lens is responsible for this app. Lens is for people aged 18 and over. Full policy: https://lens.githot.io.vn/privacy

## References / Nguồn

[Data inventory](data-inventory.md), [Store pack and outside-app deletion](policies/store-submission.md), [Google User Data](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en), [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en), [ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure), [Firebase data disclosure](https://firebase.google.com/docs/android/play-data-disclosure), [Gemini terms](https://ai.google.dev/gemini-api/terms), [OpenAI terms](https://openai.com/policies/terms-of-use/).

Generated from bundled policy content; review both together. Public URLs, operating regions/backups, support reception and owner approval need independent verification before publication.

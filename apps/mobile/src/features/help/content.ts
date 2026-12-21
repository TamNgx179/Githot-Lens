import { supportEmail } from '../profile/model/policy-content';
export type HelpTopic = { id: string; icon: string; title: readonly [string, string]; steps: readonly (readonly [string, string])[] };
/** Offline content only. No requests, permissions or account data. */
export const helpTopics: readonly HelpTopic[] = [
  { id: 'documents', icon: 'file-document-outline', title: ['Documents & OCR', 'Tài liệu & OCR'], steps: [
    ['Choose a file or paste text in Documents. OCR and PDF reading run on the device. Review extracted text page by page.', 'Chọn tệp hoặc dán văn bản trong Tài liệu. OCR và đọc PDF chạy trên máy. Kiểm tra chữ đã trích theo từng trang.'],
    ['Cloud actions have a separate send step. If processing stops, reopen and retry or resume when available. Keep the original file.', 'Tác vụ cloud có bước gửi riêng. Nếu xử lý dừng, mở lại để thử lại hoặc tiếp tục khi có. Giữ tệp gốc.'],
  ] },
  { id: 'chat', icon: 'chat-outline', title: ['Chat & document answers', 'Chat & hỏi tài liệu'], steps: [
    ['Use + in Chat to select a device file, a Lens document or calendar creation. Use the sidebar for chats and projects.', 'Dùng dấu + trong Chat để chọn tệp trên máy, tài liệu trong Lens hoặc tạo lịch. Sidebar quản lý cuộc trò chuyện và dự án.'],
    ['For document answers, select a document and wait for its index. Open citations to check the source page. AI can be wrong.', 'Khi hỏi tài liệu, chọn tài liệu và chờ lập chỉ mục. Mở trích dẫn để kiểm tra trang nguồn. AI có thể sai.'],
    ['Use Report answer for harmful, incorrect or private content. Review the excerpt and remove private details before sending.', 'Dùng Báo cáo câu trả lời cho nội dung có hại, sai hoặc lộ dữ liệu. Kiểm tra đoạn trích và che thông tin riêng tư trước khi gửi.'],
  ] },
  { id: 'calendar', icon: 'calendar-month-outline', title: ['Connect & save a calendar', 'Kết nối & lưu lịch'], steps: [
    ['In Calendar, choose Google Calendar or a device calendar. Google sign-in does not grant Calendar access by itself.', 'Trong Lịch, chọn Google Calendar hoặc lịch trên máy. Đăng nhập Google không đồng nghĩa đã cấp quyền Calendar.'],
    ['Review title, date, time zone, recurrence and reminders. Choose a destination and confirm. AI drafts never save events automatically.', 'Kiểm tra tên, ngày, múi giờ, lặp lại và nhắc lịch. Chọn nơi lưu rồi xác nhận. Bản nháp AI không tự lưu sự kiện.'],
    ['If a save result is unknown, check the existing request and destination before creating a new request to avoid duplicates.', 'Nếu chưa rõ kết quả lưu, kiểm tra yêu cầu hiện có và lịch đích trước khi tạo yêu cầu mới để tránh trùng.'],
  ] },
  { id: 'reminders', icon: 'bell-outline', title: ['Reminders & notifications', 'Nhắc lịch & thông báo'], steps: [
    ['Enable reminders when creating or editing an event. Allow Android notifications; local Lens reminders may also need Alarms & reminders access.', 'Bật nhắc lịch khi tạo hoặc sửa sự kiện. Cho phép thông báo Android; nhắc lịch local của Lens có thể cần quyền Báo thức và lời nhắc.'],
    ['Cloud completion push needs the Profile notification toggle, internet and a registered device. Push may be delayed; open Documents to check results.', 'Push báo xử lý cloud cần bật trong Hồ sơ, có mạng và thiết bị đã đăng ký. Push có thể đến chậm; mở Tài liệu để kiểm tra kết quả.'],
    ['Open an inbox item to mark it read. Force-stop and battery restrictions can affect delivery. Google Calendar has its own reminder settings.', 'Mở mục thông báo để đánh dấu đã đọc. Buộc dừng và hạn chế pin có thể ảnh hưởng thông báo. Google Calendar có cài đặt nhắc riêng.'],
  ] },
  { id: 'export', icon: 'download-outline', title: ['Export & disconnect', 'Xuất dữ liệu & ngắt kết nối'], steps: [
    ['Tap download beside the calendar selector. Choose an Android folder and allow saving. Open CSV with Excel or Google Sheets; check the date range and source.', 'Bấm icon tải xuống cạnh ô chọn lịch. Chọn thư mục Android và cho phép lưu. Mở CSV bằng Excel hoặc Google Sheets; kiểm tra khoảng ngày và nguồn.'],
    ['Disconnect in calendar management to stop the Lens connection. This does not remove the Google account from your phone or delete events.', 'Ngắt kết nối trong quản lý lịch để dừng liên kết Lens. Thao tác này không gỡ tài khoản Google khỏi máy hoặc xóa sự kiện.'],
  ] },
  { id: 'privacy', icon: 'shield-check-outline', title: ['Privacy & deletion', 'Riêng tư & xóa dữ liệu'], steps: [
    ['AI sends selected content to the server and the provider shown before sending. Do not send private or confidential data to unpaid Gemini.', 'AI gửi nội dung đã chọn tới máy chủ và nhà cung cấp hiển thị trước khi gửi. Không gửi dữ liệu riêng tư hoặc bí mật tới Gemini miễn phí.'],
    ['In Profile, choose Delete account and confirm. It is permanent. Server cleanup can take time; an offline error does not confirm deletion.', 'Trong Hồ sơ, chọn Xóa tài khoản rồi xác nhận. Không thể hoàn tác. Dọn server có thể cần thời gian; lỗi mất mạng không xác nhận đã xóa.'],
    [`Google/device events and exported files are kept. Read the bundled Privacy policy in Profile or in Help before sign-in. For deletion outside the app, email ${supportEmail}; identify Lens and your account email, never send passwords or tokens.`, `Sự kiện Google, lịch máy và tệp đã xuất được giữ. Đọc Chính sách riêng tư đóng gói trong Hồ sơ hoặc Hướng dẫn trước đăng nhập. Để yêu cầu xóa ngoài app, gửi email tới ${supportEmail}; nêu Lens và email tài khoản, không gửi mật khẩu hoặc token.`],
  ] },
  { id: 'recovery', icon: 'wifi-off', title: ['When something goes wrong', 'Khi có lỗi'], steps: [
    ['Offline: keep the draft, reconnect and retry the existing operation. Avoid new requests while the last result is unknown.', 'Mất mạng: giữ bản nháp, kết nối lại và thử lại thao tác hiện có. Tránh tạo yêu cầu mới khi chưa rõ kết quả trước.'],
    ['Quota or service unavailable: wait for the time shown or try later. Reinstalling does not guarantee more quota or restore local files.', 'Hết hạn mức hoặc dịch vụ tạm ngừng: chờ thời gian được báo hoặc thử lại sau. Cài lại không bảo đảm thêm hạn mức hoặc khôi phục tệp local.'],
    [`Support: ${supportEmail}. Note app version, action and error code. Use synthetic examples, never passwords, tokens or private documents. This help works offline.`, `Hỗ trợ: ${supportEmail}. Ghi phiên bản app, thao tác và mã lỗi. Dùng ví dụ giả lập, không gửi mật khẩu, token hoặc tài liệu riêng tư. Hướng dẫn này dùng được khi mất mạng.`],
  ] },
];

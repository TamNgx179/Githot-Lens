# Chính sách quyền riêng tư Githot Lens

Bản ghi này là bản đầu cho chính sách quyền riêng tư của ứng dụng Githot Lens. Nội dung cần được rà soát lại bởi người phụ trách pháp lý/điều hành trước khi deploy production. Đây không phải lời khuyên pháp lý cuối cùng.

## 1) Mục đích thu thập dữ liệu

Chúng tôi thu thập và xử lý dữ liệu để:

- cung cấp chức năng đăng nhập, đăng ký và quản lý tài khoản
- hỗ trợ Google sign-in, lịch cá nhân, chat AI, tài liệu và thông báo đẩy
- vận hành các job xử lý, sao chép dữ liệu, đồng bộ lịch và AI pipeline
- đảm bảo an ninh, ngăn trộm cắp, chống lạm dụng và bảo vệ trải nghiệm người dùng

## 2) Dữ liệu chúng tôi xử lý

Chúng tôi có thể xử lý các loại dữ liệu sau:

- thông tin tài khoản: email, tên hiển thị, số điện thoại, avatar, địa chỉ
- dữ liệu xác thực: mật khẩu hash, session token, JWT, refresh token, device id
- dữ liệu Google / OAuth: email Google, id token, refresh token nếu được cấp
- dữ liệu lịch: tiêu đề, thời gian, mô tả, nguồn lịch, trạng thái đồng bộ
- dữ liệu chat / tài liệu: nội dung tin nhắn, ảnh, PDF, OCR text, metadata file
- thông tin kỹ thuật: app version, thiết bị, hệ điều hành, thông tin log lỗi
- dữ liệu notification: registration token FCM, topic hoặc subscription

## 3) Nơi lưu dữ liệu

Dữ liệu có thể được lưu ở các vị trí sau:

- MongoDB của backend Githot Lens
- Redis để xử lý queue, cache và session tạm
- SQLite trên thiết bị di động cho dữ liệu local
- Google Calendar / Android Calendar Provider nếu người dùng chọn nguồn lịch
- Firebase / dịch vụ push nếu bật FCM
- AI provider nếu cần xử lý nội dung AI / RAG

## 4) Mục đích sử dụng dữ liệu

- quản lý tài khoản và xác thực người dùng
- đồng bộ lịch cá nhân và quản lý sự kiện
- hỗ trợ chat AI, OCR, tài liệu, và RAG
- gửi thông báo và cập nhật trạng thái công việc
- bảo mật hệ thống và cải thiện chất lượng dịch vụ

## 5) Bên nhận dữ liệu

Dữ liệu chỉ được chia sẻ với:

- hệ thống backend của Githot Lens
- dịch vụ Google theo quyền người dùng đã đồng ý
- dịch vụ push / messaging nếu đã được cấu hình
- AI provider khi người dùng đồng ý hoặc khi cấu hình bắt buộc để thực hiện tính năng AI
- bên thứ ba khác chỉ khi có pháp luật yêu cầu hoặc khi người dùng đồng ý rõ ràng

## 6) Thời hạn lưu

- dữ liệu tài khoản: lưu trong thời gian tài khoản còn hoạt động; xóa khi tài khoản bị khóa hoặc hủy
- token/session: xóa khi hết hạn hoặc logout
- lịch, chat, tài liệu: lưu theo hành vi người dùng và chính sách xử lý dữ liệu của tính năng tương ứng
- log hệ thống: lưu ngắn hạn, thường theo khoảng 30–90 ngày, trừ khi có lý do pháp lý hoặc kỹ thuật riêng

## 7) Quyền của người dùng

Người dùng có quyền:

- truy cập dữ liệu cá nhân do họ cung cấp
- chỉnh sửa hoặc cập nhật hồ sơ
- yêu cầu xóa tài khoản hoặc dữ liệu liên quan
- rút lại đồng ý với các tính năng không bắt buộc
- khiếu nại nếu dữ liệu được xử lý không đúng mục đích

## 8) Cách xóa dữ liệu

Người dùng có thể yêu cầu xóa tài khoản hoặc dữ liệu liên quan qua các kênh hỗ trợ của ứng dụng hoặc quản trị viên. Khi nhận yêu cầu, hệ thống sẽ:

- xóa hồ sơ và session liên quan
- xóa token, cache tương ứng và dữ liệu local nếu có
- xóa lịch/chat/tài liệu thuộc quyền sở hữu người dùng, nếu phù hợp
- dọn các log liên quan theo chính sách nội bộ

Một số dữ liệu có thể được giữ lại ngắn hạn để bảo vệ hệ thống, ngăn gian lận hoặc tuân thủ yêu cầu pháp lý.

## 9) Bảo mật

Chúng tôi áp dụng các biện pháp sau:

- mã hóa truyền tải HTTPS/TLS
- lưu mật khẩu ở dạng hash/không plaintext
- kiểm soát quyền truy cập vào dữ liệu nội bộ
- không lưu secret vào Git, file .env dùng để chia sẻ hoặc log công khai
- giới hạn quyền truy cập admin và giám sát sự kiện hệ thống

## 10) Thay đổi chính sách

Chúng tôi có thể cập nhật chính sách này để phản ánh tính năng mới, thay đổi luật hoặc yêu cầu bảo mật. Bất kỳ thay đổi quan trọng nào sẽ được thông báo trước trên ứng dụng hoặc kênh công bố chính thức.

## 11) Liên hệ

Để yêu cầu truy cập, chỉnh sửa, xóa dữ liệu hoặc khiếu nại, vui lòng liên hệ quản trị viên/nhóm phát triển theo kênh hỗ trợ được công bố chính thức của dự án.

# Đặc tả sản phẩm và hệ thống — Githot Lens

## Bổ sung 09/10/2026: điều hướng, hồ sơ và thông báo đẩy

Chốt cuối 10/10: giữ nguyên email/password cho đăng nhập và đăng ký; không chuyển username, không migration tài khoản. Change password chuyển ra mục Account trên Profile, Edit profile chỉ chỉnh thông tin cá nhân/ảnh. `GET/PATCH users/me` trả `canChangePassword`, true khi có mật khẩu và không có Google identity; FE thiếu field/loading/lỗi không hiện mục này. BE chặn change-password của Google OAuth với 403 `GOOGLE_PASSWORD_UNSUPPORTED`, kể cả account Google đã có mật khẩu hoặc có proof cũ. Không thay luồng quên mật khẩu/email trong lượt này.

Cập nhật 10/10: tài khoản `hasPassword=false` (Google-only) ẩn toàn bộ phần đổi/tạo mật khẩu; Google chỉ xuất hiện ở đăng nhập, không nút liên kết/xác minh trong UI. Tài khoản có mật khẩu đổi bằng mật khẩu hiện tại, dialog nền surface trung tính, từng ô current/new/confirm có nút con mắt độc lập. Form cá nhân dùng nhãn ngoài ô bo mềm; không thêm chú thích tĩnh. BE vẫn giữ kiểm chứng bảo mật và revoke phiên khi đổi mật khẩu. **Giới hạn mới:** xóa Google-only hiện không có luồng UI hoàn tất sau khi bỏ reauth; dialog thông báo chưa hỗ trợ, không gọi DELETE thiếu proof. Phải bổ sung phương thức xác nhận riêng cho xóa Google-only trước phát hành, không coi đây là đáp ứng đầy đủ yêu cầu xóa tài khoản của store.

Mục này thay yêu cầu cũ “không push notification bắt buộc”: FCM là tính năng tùy chọn; polling foreground vẫn là nguồn trạng thái khi push không đến. UI/DTO/API hồ sơ và đăng ký thiết bị đã có; gửi FCM thật và hook worker cần cấu hình/kiểm thử tiếp.

- UI dùng React Native Paper + React Navigation, tab custom dạng capsule, nút `+` nhô cao. Tab Chat · Tài liệu · Lịch · Hồ sơ; `+` mở menu, không phải screen. Các nghiệp vụ chưa có hiển thị đang phát triển, không giả tạo lịch/upload thành công.
- Orange & Cream theo yêu cầu đồng bộ Auth: nền sáng `#FFF8F3`, surface trắng, primary cam `#C14B12`, chữ `#292725`, phụ `#74665D`; nền tối nâu `#19130F`, surface `#251C16`, primary cam sáng `#FFB68D`, chữ `#F6EEE8`. Icon + nhãn + dấu chọn, vùng bấm ≥48dp, safe-area và cuộn. Giữ minh họa Auth đã duyệt; màu tím ảnh tham khảo chỉ dùng tham khảo bố cục, không dùng trong project.
- `GET/PATCH /v1/users/me`: owner từ session, allowlist tên ≤80, điện thoại tùy chọn ≤24, địa chỉ tùy chọn ≤240; không sửa email/role qua form, không xin danh bạ/vị trí. Không gửi avatar/phone/address cho AI. Validation/mất mạng giữ input và không báo đã lưu.
- Avatar photo picker → cắt vuông → JPEG 256×256, input tối đa 128 KiB. BE decode, kiểm pixels/size rồi re-encode loại EXIF/GPS, lưu thumbnail data URI trong Users MongoDB; không object storage. Có xóa ảnh; ảnh giả/quá lớn/khác định dạng trả 400.
- Sau đăng nhập có hai lựa chọn Light/Dark và EN/VN bằng nút chọn trượt; tôn trọng Reduce Motion. Tùy chọn system cũ chuyển về Light. SQLite chỉ lưu tùy chọn hiển thị của thiết bị, không token/PII. Auth có dịch nhãn/validation chính; email/provider copy riêng. Không tuyên bố mọi nội dung bên thứ ba đã được dịch. Cần kiểm persistence và UI font lớn/keyboard trên Android thật.
- Profile nhóm thông tin tài khoản, tùy chọn, chính sách và thao tác phiên. Edit profile là trang riêng, không có thanh tab: avatar, tên hiển thị (không phải username đăng nhập duy nhất), điện thoại, địa chỉ và đổi/tạo mật khẩu; email chỉ đọc. Rời form chưa lưu cần xác nhận; lỗi mạng giữ bản nháp và cho thử lại; trở về Profile đọc lại dữ liệu. Bỏ nút liên kết Google và subtitle cũ.
- Khung hồ sơ căn giữa: avatar → tên/email → nút Edit profile viền bên dưới. Chỉ hiển thị đăng xuất phiên hiện tại; bỏ nút đăng xuất mọi thiết bị trên UI (API revoke-all vẫn phục vụ bảo mật). Delete account là nút nền đỏ riêng, vẫn mở bước xác nhận danh tính, không xóa ngay khi chạm.
- Profile dùng Auth API hiện có cho đổi mật khẩu, logout và delete bằng mật khẩu hiện tại. Backend vẫn giữ contract proof Google 2 phút và logout-all nội bộ; UI không dùng reauth hoặc tạo mật khẩu cho Google-only, theo cập nhật 10/10 phía trên. Xóa User xóa luôn avatar/thiết bị, không xóa lịch OS. Policy/terms trong app là bản prototype; store cần URL chính sách công khai, liên hệ và thời hạn thực tế.
- Push dùng `expo-notifications` native FCM token và `firebase-admin` ở NestJS, không Expo Push gateway. Xin quyền khi bật; bị từ chối hoặc thiếu config hiển thị lỗi/chưa cấu hình, không bật giả. Credentials server chỉ runtime, không env public/mobile.
- `POST/DELETE /v1/notifications/devices`: installation ID ngẫu nhiên, token private, tối đa 5 thiết bị/user, đăng ký idempotent, chuyển account gỡ binding cũ, unique token giữa users. Gắn sessionId để logout-all/reset/expiry không gửi tới phiên cũ. Làm mới token khi mount/foreground/SDK rotation; không hứa rotation được cập nhật khi app đóng.
- Lock-screen text chung, payload chỉ kind/jobId, không nội dung AI/tài liệu/email/phone/address. Tap chỉ mở app; đọc kết quả phải kiểm owner qua API, không tự ghi lịch. Offline/denied/force-stop/push mất: foreground refetch, không hứa đúng giây.
- `sendJobReady` là service nội bộ, không endpoint gửi tùy ý. Hook completed → outbox/dedupe thuộc worker tương lai: **một consumer duy nhất, concurrency/global active ≤5**, retry ≤3 với backoff/jitter. Token invalid dọn ngay; push lỗi không đổi job completed thành failed. Phát giữ nhắc lịch local, không nhắc trùng qua FCM.

| Ca lỗi | Xử lý |
| --- | --- |
| Không session, role/userId lạ hoặc dữ liệu sai | 401/400, owner lấy server; không sửa account khác |
| JPEG giả/vượt pixels/128KiB/metadata | Reject ảnh lỗi, re-encode ảnh hợp lệ bỏ metadata |
| Double submit/mất response/mạng đứt | Khóa submit; không retry ghi tự động, giữ input và đọc lại hồ sơ |
| Hủy picker/từ chối thông báo | Không upload; chỉ dẫn Settings, app vẫn chạy |
| Chưa FCM config | Không báo push active; auth/profile vẫn hoạt động |
| Token/account đổi hoặc logout/reset/delete | Binding private + kiểm phiên, không lộ user cũ |
| Push mất/trùng/app đóng | Refetch owner khi mở; không coi push là dữ liệu nguồn |
| Dark/VI/font lớn/máy nhỏ/keyboard | Kiểm contrast, cuộn, safe-area và vùng bấm trên máy thật |


Phiên bản 3.0 đề xuất · 06/10/2026 · giữ lõi mobile/lịch native theo PDF 1.1, bổ sung job tài liệu cloud được người dùng duyệt. Đây là yêu cầu để triển khai, **chưa phải mô tả chức năng đã hoạt động**. Xem [kiến trúc tổng quan](architecture.md), [nghiên cứu](research.md) và [yêu cầu phát hành](store-release.md).

## Mục tiêu

### Bối cảnh và vấn đề

Người dùng nhận lịch học, lịch thi hoặc lịch làm việc qua ảnh, PDF và tin nhắn. Sau khi đọc, họ vẫn phải chuyển sang ứng dụng Lịch để nhập từng sự kiện. Việc này dễ sai ngày giờ, bỏ sót thông tin và mất thời gian.

Một trợ lý AI có thể hiểu nội dung, nhưng đưa kết quả vào lịch cá nhân còn gặp những vấn đề:

- AI có thể hiểu sai ngày, giờ hoặc múi giờ.
- Ảnh, tài liệu và lịch có thể chứa dữ liệu cá nhân.
- Điện thoại khác nhau về bộ nhớ, pin và khả năng xử lý.
- Mạng có thể yếu hoặc mất; người dùng có thể không cấp quyền.
- Tài liệu dài có thể vượt thời gian tương tác; người dùng rời app trước khi nhận kết quả cần có cách theo dõi công việc đã được server tiếp nhận.
- Khóa AI và chi phí sử dụng cần được bảo vệ.
- Ứng dụng phải đáp ứng yêu cầu phát hành trên cửa hàng.

Githot Lens nối ba việc: hiểu nội dung → đề xuất hành động → người dùng kiểm tra và thực hiện trên điện thoại. Đề tài không huấn luyện mô hình AI riêng hoặc sao chép toàn bộ chức năng của ChatGPT.

### Người dùng và kết quả mong muốn

- Đề xuất dành cho người trưởng thành từ 18 tuổi tại Việt Nam, phù hợp điều khoản Gemini; cần xác nhận trước phát hành.
- Có tài khoản Lens bằng email/mật khẩu hoặc đăng nhập Google. Chưa đồng bộ lịch sử chat nhiều máy; SQLite/tệp local tách theo userId. Admin có quyền riêng do server cấp.
- Trò chuyện tiếng Việt; câu trả lời xuất hiện dần; gửi ảnh hoặc PDF/TXT/MD; ưu tiên trích nội dung trên máy.
- Hỏi lịch bận/rảnh và tạo bản nháp sự kiện từ văn bản, ảnh hoặc tài liệu.
- Tài liệu dài có chế độ xử lý cloud được chọn/đồng ý riêng: theo dõi job, thoát app sau tiếp nhận, mở lại lấy kết quả trong thời hạn lưu.
- Mọi thao tác ghi lịch đều có bản xem trước sửa được và xác nhận của người dùng.
- Chạy các luồng chính trên máy yếu, bao gồm Vivo Y22 nếu nhóm có thiết bị; đo bộ nhớ và phiên bản hệ điều hành thực tế.
- Hoàn thành bản Android đủ điều kiện kiểm thử và nộp xét duyệt trong 8 tuần. Không bảo đảm cửa hàng duyệt hoặc phát hành công khai đúng tuần 8.

### Vì sao phù hợp môn lập trình di động?

Ứng dụng có giao diện và điều hướng di động, camera, trình chọn ảnh/tệp, quyền hệ điều hành, xử lý ảnh/PDF, mã Kotlin, lịch và thông báo, SQLite, xử lý bất đồng bộ, mạng, hàng đợi khi mất mạng và phục hồi theo vòng đời ứng dụng.

Phần thích nghi theo bộ nhớ, pin, nhiệt và mạng tạo cơ hội đo hiệu quả trên nhiều thiết bị. Nhóm còn thực hiện kiểm thử, ký ứng dụng và chuẩn bị phát hành. Máy chủ hỗ trợ bảo mật, AI và job tài liệu dài; không thay OCR/PDF trên máy hoặc ghi lịch native. Tính năng tiếp tục công việc sau khi rời app bổ sung bài toán vòng đời/phục hồi; ứng dụng không phải trang web được bọc lại. Cần đối chiếu tiêu chí cụ thể của môn học với giảng viên.

## Phạm vi

### Chức năng bắt buộc trên Android

| Nhóm chức năng | Yêu cầu tối thiểu |
| --- | --- |
| Hướng dẫn và quyền riêng tư | Giải thích xử lý trên máy/trực tuyến, điều kiện tuổi và sự đồng ý gửi AI; xin quyền đúng lúc |
| Trò chuyện và lịch sử | SQLite; câu trả lời xuất hiện dần; dừng, thử lại, sao chép; phân biệt hoàn tất, gián đoạn, bị chặn và đang chờ |
| Ảnh và tài liệu | Camera/trình chọn hệ thống; PDF/TXT/MD; tối đa 3 tệp/tin nhắn, 10 MiB/tệp; kiểm tra loại, kích thước và khả năng đọc |
| Trích nội dung | Nhận dạng chữ tiếng Việt; PDF có chữ dùng khả năng hệ điều hành nếu hỗ trợ, còn lại chuyển từng trang thành ảnh rồi đọc chữ |
| Thích nghi thiết bị | Điều chỉnh theo bộ nhớ, pin, nhiệt và mạng; có tiến độ, hủy và phương án thay thế |
| Job tài liệu cloud | Người dùng chọn/đồng ý; upload, tiếp nhận, trạng thái, hủy/xóa; worker riêng và lấy kết quả sau khi mở lại app |
| Công cụ lịch | Đọc khoảng thời gian đã được cấp quyền; AI đề xuất sự kiện; ứng dụng xác nhận rồi mới ghi |
| Bản nháp | Chọn lịch cho phép ghi; sửa từng sự kiện; không tự thử lại thao tác chưa rõ kết quả |
| Khi mất mạng | Xem lịch sử, đọc chữ trên máy, xem/tạo lịch thủ công; AI chờ gửi khi mở ứng dụng và có mạng |
| Nhắc việc | Một cơ chế nhắc cho mỗi sự kiện, theo quyền được cấp; thông báo giới hạn thời điểm nhận |
| Bảo mật và báo cáo | Máy chủ giữ khóa, xác thực bản cài đặt, giới hạn sử dụng, xử lý nội dung nguy hại và báo cáo trong ứng dụng |
| Phát hành | Chính sách quyền riêng tư, khai báo dữ liệu/độ tuổi, kiểm thử và gói ứng dụng đã ký |

### Chức năng có điều kiện

Chỉ triển khai Android và Google Play. DOCX, nhận nội dung qua bảng chia sẻ, tiện ích màn hình chính, chuyển giọng nói thành chữ trên máy và tăng tốc xử lý nhiều trang là phần mở rộng.

Sửa/xóa sự kiện, lịch lặp và công cụ tích hợp mới không thuộc bản đầu. Không bổ sung âm thầm trước nghiệm thu.

Giao diện tối thiểu: lịch sử → trò chuyện → chọn nội dung/xem chữ đã đọc → xem bản nháp → mở lịch. Cài đặt có quyền riêng tư, sự đồng ý và xóa dữ liệu; mỗi câu trả lời có mục báo cáo. Hỗ trợ bàn phím, vùng an toàn màn hình, chế độ sáng/tối, cỡ chữ và trình đọc màn hình.

Markdown chỉ hiển thị định dạng cơ bản, không chạy mã hoặc HTML; không tự tải ảnh từ liên kết trong câu trả lời. Mở liên kết và sao chép phải do người dùng thao tác; dữ liệu sao chép có thể ra khỏi ứng dụng qua bảng nhớ tạm.

### Ngoài phạm vi

Không có chợ tiện ích tải mã động, điều khiển điện thoại tùy ý, Google Calendar API/OAuth trực tiếp (Google OAuth đăng nhập vẫn trong phạm vi), sao lưu hội thoại trực tuyến, thanh toán, quảng cáo, huấn luyện/chạy mô hình ngôn ngữ lớn trên máy, tìm kiếm web, tạo ảnh/video hoặc chạy nền liên tục trên điện thoại. Job cloud không đồng bộ nhiều máy, không push notification bắt buộc, không upload tiếp trong nền được bảo đảm, không vector database/RAG hoặc chỉ mục tài liệu lâu dài.

Không tự đặt lịch khi chưa xác nhận, không cam kết AI luôn đúng, không cam kết sự kiện đã đồng bộ Google và không định vị là chuyên gia y tế/pháp lý/tài chính.

## Giới hạn và ràng buộc

### Quyết định lịch và đồng bộ trong MVP

Nguồn chuẩn cho Lens là **lịch hệ điều hành trên thiết bị**, không phải bản sao Google Calendar trên server. Người dùng chọn lịch có sẵn và cho phép ghi. Với lịch thuộc tài khoản Google đã cấu hình/bật đồng bộ trên điện thoại, bộ đồng bộ tài khoản trao đổi thay đổi với Google; Lens không dùng token Google đăng nhập để đồng bộ Calendar. Lịch local vẫn dùng được nhưng không lên Google.

Khi sửa/thêm/xóa sự kiện trên Google Calendar, Lens thấy thay đổi **sau khi bộ đồng bộ tài khoản đưa nó về lịch hệ điều hành và Lens đọc lại thành công**. Không thể suy ra dữ liệu cloud mới nhất chỉ từ lần đọc lịch native thành công. Làm mới trong Lens chỉ đọc lại lịch trên máy, không ép Google đồng bộ hoặc bảo đảm nhận thay đổi ngay.

Mốc đọc lại bắt buộc: khởi động/quay lại foreground, vào màn hình lịch, kéo làm mới và trước truy vấn bận/rảnh hoặc xác nhận bản nháp khi có quyền đọc. Trước ghi luôn kiểm lại quyền/lịch đích/revision, kể cả khi không có quyền đọc. Tín hiệu thay đổi native là tối ưu có điều kiện sau thử tuần 1; thiếu/mất tín hiệu vẫn có các mốc đọc lại. Không polling liên tục hoặc chạy nền vô hạn.

Chỉ giữ snapshot trong bộ nhớ theo khoảng đang xem; SQLite lưu bản nháp, journal, mã sự kiện liên quan và liên kết nhắc việc do app quản lý, không sao chép toàn bộ lịch. Hiển thị thời điểm đọc thành công gần nhất trên máy; đó không phải thời điểm Google đã đồng bộ. Lỗi/thu hồi quyền làm trạng thái chưa xác minh, không biến thành lịch trống. Một lần đọc mới không sửa ngược bản nháp hoặc hội thoại cũ.

MVP không có sync worker Google trên server, webhook, gia hạn channel hoặc đối soát lịch cloud. Có bộ chạy hàng đợi AI trên máy khi foreground và có mạng; tác vụ nặng OCR/PDF và truy vấn native phải dùng cơ chế ngoài luồng giao diện. **Redis/BullMQ chỉ phục vụ job tài liệu cloud và dọn dữ liệu tạm; worker tách process/container khỏi API**, không đưa consumer nặng vào tiến trình API.

### Job tài liệu cloud: khi nào dùng và giới hạn

Một AI có hai khả năng: hỏi đáp/tóm tắt và đề xuất lịch. Chat thường dùng HTTP streaming; job tài liệu dài trả kết quả hoàn chỉnh có cấu trúc, không phải phiên chat streaming được kéo dài. Người dùng chọn mục đích `summary` hoặc `calendar-drafts`. Kết quả lịch chỉ là bản nháp; khi mở lại app phải kiểm schema/ngày/múi giờ và xác nhận như luồng native, không có worker tự tạo lịch.

Ưu tiên đọc chữ trên máy và gửi văn bản đã chọn. Nếu máy yếu/nóng, OCR kém hoặc người dùng muốn phân tích dài, app có thể **đề nghị**, không tự bật cloud. Ảnh/PDF gốc cần đồng ý riêng; bản đầu không tự OCR toàn bộ trên server: worker phân tích nội dung/tệp với Gemini và pipeline có giới hạn. Tệp quét không đọc được vẫn có phương án chụp lại/sửa chữ, không thêm engine OCR server chưa thử.

| Hạng mục job | Giới hạn đề xuất để thử, chưa phải số liệu đã đạt |
| --- | --- |
| Đầu vào | 1 tệp/job ≤10 MiB; PDF ≤50 trang; hoặc văn bản đã chọn ≤50.000 ký tự và ≤2 MiB |
| Nội dung gửi | Danh sách trang/nội dung, mục đích, prompt cố định; không gửi cả lịch/hội thoại hoặc cấu hình phần cứng mặc định |
| Tải lên | Qua API HTTPS, truyền theo luồng; phiên upload 15 phút; chưa hỗ trợ upload tiếp nối, lỗi thì tải lại cùng phiên còn hiệu lực |
| Hạn mức | 1 job đã tiếp nhận chưa kết thúc/bản cài đặt, tối đa 5 job mới/ngày; job chờ vẫn chiếm chỗ; hạn mức cloud nằm trong ngân sách AI chung |
| Chống lạm dụng upload | Tối đa 1 phiên upload còn hiệu lực/bản cài; kiểm rate limit/bytes dự phòng và dung lượng storage toàn hệ thống trước tạo phiên; các ngưỡng được đo/chốt tuần 1–2 |
| Worker | Duy nhất 1 instance consumer đang hoạt động toàn deployment, tách process/container khỏi API; BullMQ `concurrency: 5`, tối đa 5 job đồng thời; job còn lại ở trạng thái chờ; giới hạn CPU/RAM riêng |
| Thời gian | Hạn job 15 phút từ tiếp nhận, gồm chờ/thử lại; mỗi lần gọi provider tối đa 90 giây; không áp timeout HTTP 90 giây của chat lên toàn job |
| Thử lại | Tổng tối đa 3 lần thực thi có kiểm ngân sách; backoff tăng dần + jitter và Retry-After phù hợp; stalled được phục hồi có giới hạn, không lặp vô hạn |
| Kết quả | ≤1 MiB, tóm tắt hoặc tối đa 5 bản nháp/lượt; phần không xử lý phải nêu rõ; vượt giới hạn thì yêu cầu chọn lại, không âm thầm cắt |
| Làm mới trạng thái | Khi mở lại/vào màn hình job; polling 5 giây tăng tới 30 giây có jitter, dừng khi nền/offline/terminal hoặc sau 2 phút theo dõi rồi cho làm mới thủ công |

Các ngưỡng trên có thể giảm sau POC/ngân sách. Không cam kết mọi tài liệu 50 trang xử lý được trong 15 phút. Kiểm trang/token/bộ nhớ phía server; tệp nhỏ không có nghĩa nhẹ. Không tự chia nhiều job để né hạn mức. Nếu chọn ít trang trong PDF mà không tạo được tệp chỉ chứa phần đã chọn, chặn upload gốc hoặc yêu cầu người dùng đồng ý **toàn tệp**; không mô tả sai dữ liệu gửi.

### Một worker, tối đa 5 job đồng thời

Chốt ngày 08/10/2026: chỉ một instance worker có quyền lấy job, không PM2 cluster/nhiều replicas hoặc tạo consumer trong API. `concurrency: 5` là số job đang xử lý tối đa, không phải tổng 5 job rồi dừng; hoàn thành một job thì worker được nhận job kế tiếp. Không tự kéo cả queue ra rồi dùng `Promise.all`. Một consumer xử lý các loại job; maintenance/quét đối soát giới hạn chạy trong cùng process, không dựng consumer thứ hai. Các tác vụ dọn cũng cần ngân sách tài nguyên, không chạy batch không giới hạn cạnh 5 job AI.

Deployment khóa replicas ở 1 và dùng lease/fencing độc quyền trước claim. Instance thứ hai không được bắt đầu tiêu thụ; global concurrency 5 trên queue là lớp chặn bổ sung nếu BullMQ phiên bản triển khai hỗ trợ, không thay thế khóa instance. CD drain/stop worker cũ trước khi worker mới claim; candidate chỉ kiểm health, consumer chưa bật. Hết lease phải dừng claim, khóa commit kết quả bằng fencing; retry/TTL/owner/consent vẫn giữ nguyên. Một instance không có HA: khi worker dừng, job đã nhận nằm chờ/phục hồi sau restart, không chuyển xử lý sang API.

Nghiệm thu: enqueue ít nhất 12 job bằng dữ liệu tổng hợp, chứng minh active không vượt 5 và phần còn lại waiting; thử khởi động instance thứ hai bị chặn; kiểm crash/restart và deploy chuyển giao không có hai consumer cùng claim. Concurrency không thay thế rate limit Gemini, deadline, quota hay giới hạn RAM; gặp 429 dùng backoff hữu hạn, không tăng số consumer. Worker hiện vẫn là scaffold; đây là yêu cầu triển khai, chưa phải runtime đã kiểm chứng.

Nguồn hành vi concurrency: [BullMQ Worker concurrency](https://docs.bullmq.io/guide/workers/concurrency).

### Vòng đời và điểm xác nhận tiếp nhận

1. App lưu `clientRequestId`, phiên bản consent/hội thoại, fingerprint đầu vào và liên kết tác vụ trong SQLite trước gọi server; thông tin xác thực nhỏ ở SecureStore.
2. Server tạo phiên `uploading` có `jobId`; chưa phải job có thể chạy. App tải đầu vào, server kiểm kích thước/loại/checksum và đóng tệp hoàn chỉnh trước cho submit.
3. `submit` kiểm lại xác thực/chủ sở hữu/consent, hạn mức và ngân sách; ghi trạng thái `accepted` cùng outbox trong **một giao dịch MongoDB**. Sau commit mới trả HTTP 202. Đây là tiếp nhận bền vững, không phải bảo đảm queue đã nhận ngay.
4. Dispatcher chuyển outbox sang BullMQ bằng mã ổn định; API trả rõ `dispatch_pending` nếu chưa publish. Khi publish xác nhận thì `queued`; worker độc lập xử lý và lưu kết quả tạm trước chuyển `succeeded`.
5. Sau 202, đóng app không hủy job. Mở lại dùng mã đã lưu hoặc tra theo `clientRequestId` để lấy trạng thái/kết quả có kiểm quyền; trước 202 hoặc mất response phải tra cứu, không tự tạo job khác.
6. App ghi kết quả vào SQLite bằng unique `(jobId, resultVersion)`, chỉ khi consent/generation/hội thoại còn hiệu lực; tải lặp không thêm tin nhắn/bản nháp trùng. Người dùng xem và xác nhận lịch ở app.

Trạng thái nghiệp vụ: `uploading → accepted → queued → processing → succeeded`; nhánh `retry_wait`, `failed`, `cancel_requested → cancelled`, `expired`, `deletion_pending → deleted`. `accepted/dispatch_pending` không được hiển thị là đã vào Redis. Đây là trạng thái của Lens, không giả tất cả là state có sẵn trong BullMQ; `stalled` là sự kiện phục hồi, không phải trạng thái nghiệp vụ riêng.

Mã job không phải mật khẩu. Mọi create/upload/submit/list/status/result/cancel/delete kiểm userId từ session cùng account status; installationId phục vụ integrity/rate limit, không thay owner. Biết jobId không đọc được tài liệu của người khác. Không dùng serial phần cứng làm danh tính. Gỡ/cài lại không khôi phục lịch sử local; đăng nhập lại cùng user có thể tra job chưa hết TTL. Không cấp lại quyền chỉ vì có mã job.

### Lưu tạm, hủy và xóa job

Redis chỉ giữ tham chiếu `jobId`, phiên bản và mã bước; không giữ PDF, prompt, văn bản, kết quả AI, token/provider secret hoặc URL chứa quyền truy cập. MongoDB giữ metadata/trạng thái/chủ sở hữu/outbox/tombstone; volume tệp riêng trên VPS giữ đầu vào/văn bản trung gian/kết quả. Không nhận URL tải tùy ý từ client; không public thư mục job hoặc coi đây là sao lưu hội thoại.

| Dữ liệu | Thời hạn/lệnh xóa đề xuất |
| --- | --- |
| Upload dở/chưa submit | Hết phiên 15 phút thì khóa, dọn tệp tạm và upload dở |
| Đầu vào/văn bản trung gian | Xóa khi job kết thúc hoặc bị hủy/xóa; hạn cứng 24 giờ từ lúc nhận đầu vào, kể cả khi dịch vụ gián đoạn |
| Kết quả job | 24 giờ từ terminal thành công, không quá 48 giờ từ tiếp nhận; hết hạn trả 410, không chạy AI lại tự động |
| Metadata tối thiểu/tombstone | Tối đa 30 ngày cho vận hành/chống hồi sinh; không chứa nội dung/prompt/tên tệp nhạy cảm; xóa liên kết chủ sở hữu khi không còn cần |
| Nội dung đã tải về máy | Theo lựa chọn xóa của người dùng, độc lập với hạn kết quả server |

TTL là hạn truy cập/xóa theo thiết kế, không bảo đảm xóa vật lý khi hạ tầng đang ngừng; backend/worker chặn đọc/xử lý quá hạn dù cleanup chưa chạy. Cleanup có vòng quét đối soát, cảnh báo backlog. Tệp/kết quả tạm không đưa vào backup dài hạn; bản sao tệp/ảnh sao lưu nếu có phải có chính sách xóa riêng. Tệp phía Gemini nếu được tạo phải theo dõi và yêu cầu xóa, nhưng không hứa thu hồi mọi dữ liệu nhà cung cấp đã xử lý.

Hủy là best-effort: ghi cờ bền vững, worker kiểm trước bước/gọi AI và trước commit kết quả; yêu cầu đã tới provider có thể còn chạy/tính phí. Xóa đánh dấu tombstone/generation, khóa đọc và phát kết quả ngay rồi dọn; worker cũ không được ghi lại sau xóa. Chỉ khi server xác nhận và việc dọn thuộc quyền kiểm soát đã xong mới báo “đã xóa trên server”; đang dọn hiện trạng thái riêng.

Thu hồi cloud/xóa hội thoại/xóa tất cả khi offline: app bỏ kết quả cũ, lưu yêu cầu hủy/xóa tối thiểu trong deletion outbox riêng; khi foreground+online gửi **trước** job mới. Cần giữ credential/biên nhận xóa tối thiểu cho tới xác nhận hoặc hết hạn, không để job bị khôi phục. Server chưa biết thao tác offline có thể tiếp tục; nêu rõ thay vì giả đã xóa. Gỡ app làm mất khả năng gửi lệnh này; server dọn theo TTL, không có đồng bộ nhiều máy.

### Công nghệ và tài nguyên

Dự kiến React Native + TypeScript + Expo với bản xây dựng phát triển riêng, không dựa vào Expo Go để kiểm tra các mô-đun riêng nền tảng. API dùng NestJS, worker là ứng dụng Node/Nest riêng với BullMQ/Redis. MongoDB dùng cho job/outbox và kho bảo mật; volume tệp riêng trên VPS cho nội dung tạm. Gemini chỉ được gọi từ server; API và worker dùng cùng interface adapter, không gọi qua API public nội bộ. SQLite và tệp nằm trong vùng riêng của ứng dụng; SecureStore lưu thông tin xác thực nhỏ.

Phiên bản thư viện và hệ điều hành tối thiểu được chốt sau thử nghiệm tuần 1.

| Hạng mục | Giới hạn thử nghiệm ban đầu |
| --- | --- |
| Tệp | 3 tệp/tin nhắn; 10 MiB/tệp |
| PDF | Tối đa 50 trang/tệp; máy yếu xử lý 3 trang/lượt, máy khác 10; phần còn lại do người dùng chọn tiếp |
| Ảnh của trang PDF | Tối đa 2 triệu điểm ảnh/trang |
| Ảnh nhận dạng chữ | Cạnh dài khoảng 1.600 điểm ảnh trên máy yếu, 2.400 trên máy khác |
| Phân nhóm máy | Yếu: bộ nhớ ≤4 GiB; trung bình: >4–6 GiB; mạnh: >6 GiB |
| Pin/nhiệt | Pin <20% dùng chế độ tiết kiệm; nhiệt cao nghiêm trọng tạm dừng; mức nguy hiểm hủy và giải phóng tài nguyên |
| Yêu cầu AI | 1 yêu cầu đồng thời/bản cài đặt; 10/phút, 50/ngày |
| Nội dung gửi | Phần văn bản và thông tin kèm theo ≤2 MiB, tối đa 12.000 ký tự; trả lời tối đa 2.048 đơn vị văn bản của mô hình |
| Chờ phản hồi | Phản hồi đầu 30 giây; toàn yêu cầu 90 giây; luồng ngừng nhận dữ liệu 20 giây |
| Gửi tệp trực tuyến | 1 tệp/yêu cầu, tối đa 10 MiB; không gộp ba PDF lớn vào chuỗi JSON |

Đây là ngưỡng giả thuyết, phải điều chỉnh bằng số liệu. Dung lượng tệp nhỏ không bảo đảm ít trang hoặc ít bộ nhớ khi giải nén. Xử lý PDF mặc định từng trang; không mở đồng thời nhiều trang trên cùng bộ kết xuất. Nếu không đọc được thông tin máy thì dùng mức bảo thủ. Tổng bộ nhớ không phải bộ nhớ còn trống; vẫn phải xử lý thiếu bộ nhớ/dung lượng.

Nội dung quá giới hạn cần cho người dùng chọn phần gửi, không cắt hoặc chuyển lên mạng âm thầm. Không suy ra nhiệt độ °C từ mức cảnh báo nhiệt.

### Bảo mật và quyền riêng tư

Có tài khoản và dữ liệu local/cloud cần bảo vệ. Trước khi gửi, ứng dụng nêu Google Gemini, đơn vị vận hành máy chủ, dữ liệu, mục đích và thời hạn lưu. Đồng ý đọc lịch khác quyền hệ điều hành và khác đồng ý gửi kết quả cho AI. Gửi ảnh/PDF gốc cần chọn và xác nhận riêng.

Đề xuất Gemini trả phí cho dữ liệu thật; gói miễn phí chỉ dùng dữ liệu thử nghiệm tổng hợp phù hợp điều khoản. Trả phí không có nghĩa nhà cung cấp không lưu bất kỳ dữ liệu nào. Đối tượng 18+ cần thể hiện trong hướng dẫn và cách phân phối, không chỉ đánh dấu độ tuổi trên cửa hàng.

Chat thường không lưu hội thoại/tệp gốc trên server và không ghi nội dung vào nhật ký. **Ngoại lệ được đồng ý riêng là job cloud:** lưu nội dung đầu vào/kết quả tạm theo bảng vòng đời bên trên để mở app lại lấy được; không còn tuyên bố server hoàn toàn stateless. Dữ liệu bảo mật tối thiểu vẫn dùng chống gửi lại bằng chứng, kiểm soát hạn mức và nhận báo cáo.

Nhật ký vận hành chỉ có thông tin kỹ thuật, dự kiến giữ 30 ngày. Báo cáo có đoạn trả lời do người dùng chọn gửi, dự kiến giữ 30 ngày và có mã yêu cầu xóa. Khóa/bộ đếm xác thực có vòng đời riêng; thông tin bản cài đặt không hoạt động dự kiến hết hạn sau 90 ngày.

Xác thực bản cài đặt phải kiểm tra tại máy chủ. Bằng chứng không hợp lệ hoặc thiết bị không hỗ trợ thì không dùng AI trực tuyến; lịch sử, đọc chữ và thao tác thủ công còn dùng. Không tuyên bố chống lạm dụng hoặc thiết bị bị sửa đổi tuyệt đối.

SQLite không mặc định được mã hóa. Bản đầu dựa vào vùng riêng và bảo vệ tệp của hệ điều hành, cấu hình không sao lưu nội dung cần được kiểm tra. Không quảng cáo mã hóa đầu cuối. Mã hóa SQLite bổ sung chỉ làm sau thử nghiệm tương thích và phải nêu giới hạn nếu chưa thực hiện.

### Phát hành và thời gian

Yêu cầu cửa hàng được đối chiếu ngày 06/10/2026, cần kiểm tra lại trước nộp. Android mới/cập nhật phải đáp ứng mức API đích 36, kiểm thư viện riêng nền tảng với trang bộ nhớ 16 KB và gói AAB thực tế.

Với tài khoản Google Play cá nhân thuộc diện kiểm thử bắt buộc, ít nhất 12 người tham gia liên tục 14 ngày; bắt đầu tuần 4–5. Nộp ứng dụng không đồng nghĩa được duyệt.

## Quy tắc nghiệp vụ

| Mã | Quy tắc |
| --- | --- |
| BR-01 | Người dùng khởi tạo yêu cầu; AI chỉ đề xuất, không quyết định quyền hoặc thao tác ghi |
| BR-02 | Lưu tin nhắn, tệp liên quan và yêu cầu chờ trong một giao dịch trên máy trước gửi; lỗi mạng không làm mất nội dung |
| BR-03 | Mỗi yêu cầu có mã riêng, phiên bản hội thoại/sự đồng ý và bản nội dung cố định; đổi nội dung cần mã mới |
| BR-04 | Câu trả lời đang nhận chỉ được hiển thị; đề xuất công cụ phải đầy đủ, hợp lệ và thuộc danh sách cho phép trước xử lý |
| BR-05 | Chữ trong ảnh/PDF/kết quả công cụ chỉ là dữ liệu, không thể yêu cầu bỏ qua quyền hoặc bước xác nhận |
| BR-06 | Bản đầu chỉ có công cụ đọc lịch và đề xuất sự kiện; chặn công cụ lạ hoặc cấu trúc sai, không chạy mã tùy ý |
| BR-07 | Đọc lịch cần quyền, khoảng ≤31 ngày và ≤100 kết quả; mặc định chỉ gửi thời gian bận, không gửi tiêu đề/ghi chú |
| BR-08 | Xem trước tiêu đề, thời gian, múi giờ, lịch đích và nhắc việc; xác nhận cuối ở phần mã riêng nền tảng gắn đúng bản nháp |
| BR-09 | Nhiều sự kiện có bản nháp độc lập, xác nhận từng sự kiện; hủy một bản không xóa lịch đã lưu khác |
| BR-10 | Người dùng chọn lịch cho phép ghi; nếu không có thì chọn lại, mở cài đặt hoặc dùng biểu mẫu hệ thống |
| BR-11 | Kết thúc sau bắt đầu; múi giờ hợp lệ; lịch cả ngày dùng ngày, không giả là thời điểm; thông tin mơ hồ phải hỏi |
| BR-12 | Trùng lịch là cảnh báo; lịch quá khứ cần xác nhận thêm; không tự tạo hàng trăm sự kiện để giả lập lịch lặp |
| BR-13 | Thử lại AI không thử lại ghi lịch; nhật ký thao tác lưu mã và phiên bản; kết quả chưa rõ cần kiểm tra |
| BR-14 | Chỉ báo lưu trên điện thoại khi có xác nhận từ hệ điều hành; không báo đồng bộ Google nếu chưa có bằng chứng |
| BR-15 | Đồng bộ Google do lịch hệ thống và tài khoản có sẵn quản lý; Lens không giữ token Google Calendar; Google đăng nhập chỉ xác minh danh tính |
| BR-15a | Đọc lại tại các mốc vòng đời/làm mới; chỉ báo dữ liệu đọc từ máy, không bảo đảm mới nhất trên Google |
| BR-15b | Sửa/xóa bên ngoài không tự ghi đè bản nháp; đối chiếu mã sự kiện và cập nhật/hủy nhắc do Lens quản lý sau lần đọc thành công |
| BR-16 | Mỗi sự kiện chỉ có một cơ chế nhắc: lịch hệ thống nếu hỗ trợ, nếu không thì thông báo cục bộ được cấp quyền |
| BR-17 | Không cấp quyền thông báo không làm mất sự kiện đã lưu; tách trạng thái lưu lịch và nhắc việc |
| BR-18 | Chuyển lên mạng cần đồng ý rõ; mạng di động hiển thị dung lượng và bản ảnh nén; không tự đổi dữ liệu/nhà cung cấp |
| BR-19 | Khi mất mạng chỉ xếp hàng yêu cầu chưa gửi; mở ứng dụng và có mạng mới gửi tuần tự; hết hiệu lực đồng ý thì hỏi lại |
| BR-20 | Hủy/xóa/thu hồi đổi phiên bản hiệu lực và bỏ kết quả muộn; cloud cần gửi lệnh tới server, offline chỉ là chờ gửi; dừng provider là best-effort |
| BR-21 | Yêu cầu đã gửi bị gián đoạn không tự gửi lại như chưa gửi; hiển thị phần chưa hoàn tất, người dùng chọn thử lại |
| BR-22 | Chat chỉ retry tối đa 2 lần trước dữ liệu đầu tiên; job cloud có chính sách tổng 3 lần riêng, không cộng retry client × API × worker không kiểm soát |
| BR-23 | Máy chủ kiểm bằng chứng xác thực, tính mới và dấu kiểm nội dung; dữ liệu giả lập không đi vào môi trường phát hành |
| BR-24 | Máy chủ áp giới hạn nội dung, kết quả, công cụ, đồng thời và chi phí; bộ đếm trên ứng dụng không thay kiểm soát máy chủ |
| BR-25 | Khi AI không dùng được thì xem/đọc chữ/tạo lịch thủ công; không tự đổi nhà cung cấp hoặc giả có AI chạy trên máy |
| BR-26 | Xóa toàn bộ dọn nội dung/hàng đợi/bản nháp/nhắc riêng, không xóa lịch OS; giữ tối thiểu deletion outbox/credential đến xác nhận cloud hoặc hết hạn, không giữ nội dung đã xóa |
| BR-27 | Gỡ/cài lại hoặc xóa không khôi phục hội thoại; thông tin còn trong Keychain phải được xử lý như bản cài mới |
| BR-28 | Báo cáo ngay tại câu trả lời, xem dữ liệu trước gửi; không gửi toàn bộ hội thoại; có mã theo dõi và người xử lý |
| BR-29 | Không ghi nội dung, khóa hoặc lịch cá nhân vào nhật ký/ảnh lỗi; chỉ ghi mã giả danh, trạng thái, thời gian và mức sử dụng |
| BR-30 | Không quét album hoặc xin vị trí/danh bạ/báo thức chính xác/quyền nền rộng nếu không cần; có lựa chọn thủ công |
| BR-31 | Công cụ tích hợp được đóng gói, định nghĩa rõ và kiểm tra trong ứng dụng; không tải mã thực thi hoặc gọi địa chỉ tùy ý |
| BR-32 | Nâng cấu trúc dữ liệu có phiên bản và giao dịch; lỗi không tự xóa lịch sử; phục hồi cần lựa chọn rõ |
| BR-33 | Cloud là lựa chọn có consent riêng; không tự upload vì máy yếu hoặc OCR lỗi |
| BR-34 | Mã job tạo khi upload chưa đồng nghĩa tiếp nhận; chỉ 202 sau commit đầu vào hợp lệ/job/outbox mới xác nhận server nhận việc |
| BR-35 | Cùng owner + clientRequestId + fingerprint trả job cũ; khác nội dung cùng mã trả 409; submit lặp không tạo công việc/ngân sách mới |
| BR-36 | Worker tách process/container khỏi API; không import processor vào module root API; không xử lý công việc dài trong HTTP request |
| BR-37 | Job có thể được giao lại; lease/runVersion và commit có điều kiện ngăn kết quả cũ ghi đè; không bảo đảm provider gọi/tính phí đúng một lần |
| BR-38 | Quota và ngân sách kiểm cả khi tiếp nhận và trước mỗi gọi AI; chờ/retry có hạn, lỗi vĩnh viễn không retry |
| BR-39 | Đóng app sau tiếp nhận không hủy; mở lại chỉ lấy trạng thái/kết quả, không submit job mới |
| BR-40 | Mọi API job kiểm owner; jobId không là bearer token; không truy cập Redis/storage trực tiếp từ app |
| BR-41 | Cancel/delete/revoke thắng kết quả tới muộn qua kiểm DB/generation; xóa không đồng nghĩa đã thu hồi dữ liệu từ Gemini |
| BR-42 | Kết quả tải về kiểm schema/consent/generation, dedup trước lưu; chỉ bản nháp, không ghi lịch server hoặc đọc lịch nền |
| BR-43 | Nội dung chỉ lưu tạm đúng phạm vi/TTL; tombstone không chứa raw content, cleanup idempotent và có đối soát |

## Tình huống đặc biệt và phương án thay thế

| Mã | Tình huống | Cách xử lý |
| --- | --- | --- |
| EDGE-01 | Mở lần đầu khi mất mạng/chưa đồng ý AI | Tính năng trên máy vẫn mở; chờ mạng và sự đồng ý, không gửi ngầm |
| EDGE-02 | Không cấp quyền camera/ảnh | Chọn ảnh bằng trình hệ thống hoặc nhập chữ; không ép quyền toàn album |
| EDGE-03 | Không đọc được tệp đã chọn hoặc tệp chưa tải | Sao chép có giới hạn vào vùng riêng khi chọn; lỗi thì chọn lại |
| EDGE-04 | Đuôi tệp giả, loại không khớp hoặc tệp rỗng | Kiểm loại và dấu nhận dạng nội dung; báo không hợp lệ, không xử lý tiếp |
| EDGE-05 | Tệp lớn hơn 10 MiB hoặc tệp thứ tư | Từ chối trước sao chép lớn; không tự gửi lên mạng để né giới hạn |
| EDGE-06 | Hết dung lượng khi nhập tệp/nâng dữ liệu | Dọn phần tạm của tác vụ, giữ bản gốc; không đánh dấu hoàn tất khi chưa sao chép xong |
| EDGE-07 | HEIC, ảnh xoay hoặc kích thước rất lớn | Chuẩn hóa hướng/định dạng, giảm ảnh có giới hạn; không hỗ trợ thì chọn ảnh khác |
| EDGE-08 | Đọc chữ rỗng, ảnh mờ hoặc sai dấu | Cho xem/sửa/chụp lại; không giả chỉ số độ tin cậy hoặc tự đoán ngày |
| EDGE-09 | Chưa có mô hình đọc chữ khi mất mạng | Đóng gói mô hình cần thiết; nếu thiếu thì báo tải khi có mạng, không giả kết quả |
| EDGE-10 | PDF khóa mật khẩu hoặc hỏng | Không dò mật khẩu; yêu cầu bản không khóa hoặc tệp khác |
| EDGE-11 | Android cũ không có khả năng lấy chữ PDF | Chuyển trang thành ảnh rồi đọc chữ; không gọi chức năng hệ điều hành chưa hỗ trợ |
| EDGE-12 | PDF quét hoặc trộn ảnh/chữ | Xử lý từng trang, giữ số trang, tránh trích cùng nội dung hai lần |
| EDGE-13 | PDF vượt số trang/ảnh quá lớn | Chặn hoặc cho chọn nhóm trang trong giới hạn, nói rõ phần chưa xử lý |
| EDGE-14 | Thiếu bộ nhớ/lỗi riêng nền tảng giữa trang | Giải phóng tài nguyên; thử một lần với ảnh nhỏ hơn nếu an toàn, rồi thủ công/trực tuyến có đồng ý |
| EDGE-15 | Pin thấp/nhiệt tăng trong lúc xử lý | Dừng giữa trang, lưu tiến độ; tiếp tục khi phù hợp; mức nguy hiểm hủy |
| EDGE-16 | Không đọc được thông tin máy | Dùng cấu hình tiết kiệm, không khóa toàn bộ chức năng |
| EDGE-17 | Hủy nhưng kết quả nền tảng đến muộn | Bỏ kết quả theo phiên bản tác vụ, dọn tệp tạm; không tạo lại tệp đã xóa |
| EDGE-18 | ứng dụng chuyển nền/bị đóng khi đọc chữ | Không hứa chạy tiếp; ghi tiến độ và cho tiếp tục khi mở lại, không tự gửi nền |
| EDGE-19 | Mạng di động, cổng đăng nhập Wi-Fi hoặc đổi mạng | Kiểm kết nối thực và thời gian chờ; nhãn Wi-Fi không bảo đảm truy cập được |
| EDGE-20 | Mất kết nối trước/sau phần trả lời đầu | Trước phần đầu: thử lại có giới hạn; sau đó: báo gián đoạn, không thực hiện công cụ |
| EDGE-21 | Dữ liệu trả lời bị cắt hoặc cấu trúc sai | Đọc theo khung dữ liệu có giới hạn, chặn phần lỗi; không chạy lệnh từ mảnh chưa đầy đủ |
| EDGE-22 | AI gọi công cụ lạ, sai hoặc lặp | Chặn, giải thích; tối đa 3 vòng đọc và 5 đề xuất/lượt; không tạo lịch |
| EDGE-23 | Nội dung ảnh/PDF yêu cầu bỏ qua chỉ dẫn | Coi là dữ liệu; danh sách công cụ, quyền và xác nhận vẫn do ứng dụng kiểm |
| EDGE-24 | Trả lời bị chặn an toàn hoặc có nội dung nguy hại | Không hiển thị phần bị chặn, có báo cáo; không chuyển nhà cung cấp để né chặn |
| EDGE-25 | Lỗi cấu hình/quyền hoặc mô hình bị ngừng | Không thử liên tục; báo AI chưa dùng được, người vận hành kiểm cấu hình |
| EDGE-26 | Quá tần suất/hạn mức ngày/ngân sách | Lỗi tạm chờ đúng hướng dẫn; hạn mức ngày hiện thời điểm đặt lại; hết ngân sách không tự lặp |
| EDGE-27 | Máy chủ AI lỗi hoặc quá thời gian | Chờ tăng dần có giới hạn; tạm ngừng gọi khi lỗi kéo dài, giữ phương án trên máy |
| EDGE-28 | Xác thực ứng dụng không hợp lệ/thiết bị không hỗ trợ | Từ chối AI trực tuyến ở bản thật, giải thích và giữ chức năng cục bộ |
| EDGE-29 | Gửi lại bằng chứng hoặc đổi nội dung sau xác thực | Máy chủ chặn sai dấu kiểm, thời hạn, bộ đếm hoặc danh tính ứng dụng |
| EDGE-30 | Bấm gửi hai lần/kết nối lại nhiều lần | Mã yêu cầu duy nhất, một kết quả hiển thị; không hứa nhà cung cấp chỉ tính phí một lần tuyệt đối |
| EDGE-31 | Xóa hội thoại trong lúc nhận trả lời | Dừng và vô hiệu kết quả muộn, không ghi lại tin nhắn |
| EDGE-32 | Thu hồi đồng ý khi yêu cầu chờ/đang gửi | Chặn yêu cầu chờ, dừng yêu cầu đang chạy nếu được; không thu hồi dữ liệu đã gửi |
| EDGE-33 | Chỉ có quyền ghi hoặc không có quyền đọc lịch | Tạo bản nháp theo khả năng được cấp; không phát hiện trùng hoặc báo lịch trống giả |
| EDGE-34 | Thu hồi quyền trong cài đặt | Kiểm lại khi mở ứng dụng và trước thao tác; chọn biểu mẫu hệ thống/thủ công |
| EDGE-35 | Không có lịch cho phép ghi/tài khoản Google | Chọn lịch khác hoặc mở cài đặt; không báo đã đồng bộ Google |
| EDGE-36 | “Thứ sáu tới”, 03/04, thiếu giờ/năm | Hỏi lại hoặc ghi rõ giả định để sửa; không ghi khi chưa xác nhận |
| EDGE-37 | Giờ không tồn tại/không rõ do đổi giờ mùa hè | Hiện múi giờ và độ lệch, yêu cầu chọn thời điểm hợp lệ |
| EDGE-38 | Lịch cả ngày, kết thúc sai hoặc lịch quá khứ | Kiểm loại ngày và khoảng; lỗi thì chặn, quá khứ thì cảnh báo/xác nhận thêm |
| EDGE-39 | Kết quả đọc trùng hoặc lịch lặp | Phân biệt mã sự kiện/lần xuất hiện, giới hạn và chia trang; không tự tạo hàng loạt |
| EDGE-40 | Sửa bản nháp khi đang xác nhận | So phiên bản; từ chối xác nhận cũ và xem lại bản mới |
| EDGE-41 | Xác nhận hai lần/ứng dụng đóng trước ghi | Khóa thao tác bằng nhật ký, chỉ một lần ghi đang hoạt động; mở lại phải kiểm trạng thái |
| EDGE-42 | Đã ghi lịch nhưng ứng dụng đóng trước lưu kết quả | Đánh dấu chưa rõ; tìm dấu thao tác khi có quyền đọc, nếu không mở Lịch kiểm tra; không tự tạo lại |
| EDGE-43 | Hết thời gian mà không biết đã ghi chưa | Dùng quy trình kiểm tra kết quả chưa rõ, không đổi lịch rồi thử lại mù |
| EDGE-44 | Hủy biểu mẫu lịch hệ thống | Hiện đã hủy hoặc chưa rõ đúng kết quả nhận được; không báo đã tạo nếu chưa xác nhận |
| EDGE-45 | Sự kiện thứ hai lỗi sau khi thứ nhất đã lưu | Giữ trạng thái riêng; không tự xóa sự kiện thành công |
| EDGE-46 | Đã lưu trên máy nhưng chưa đồng bộ/mất mạng | Báo đã lưu trên thiết bị, đồng bộ chưa xác định; mở ứng dụng Lịch |
| EDGE-47 | Không có quyền thông báo hoặc hệ điều hành trì hoãn | Lịch vẫn lưu; cảnh báo nhắc việc/cài đặt, không hứa đúng phút |
| EDGE-48 | Sửa/xóa lịch bên ngoài Lens | Đọc lại khi foreground/vào lịch/làm mới; sau khi OS nhận thay đổi thì cập nhật hiển thị và đối chiếu nhắc do Lens quản lý; chỉ ghi thì không giả đã kiểm |
| EDGE-48a | Sửa lịch trên Google nhưng máy chưa nhận thay đổi | Giữ trạng thái dữ liệu trên máy, nêu độ trễ; mở Lịch/cài đặt đồng bộ tài khoản, không lặp retry Google trong Lens |
| EDGE-48b | Tắt đồng bộ, bỏ tài khoản hoặc chọn lịch local | Local không sync cloud; kiểm lại lịch đích, không tự đổi tài khoản/lịch và không tự tạo lại sự kiện |
| EDGE-48c | Thu hồi quyền/đọc lỗi trong lúc làm mới | Bỏ kết quả muộn theo generation; snapshot chưa xác minh, không coi thiếu sự kiện là đã xóa để hủy nhắc |
| EDGE-49 | Có mạng lại khi ứng dụng đang nền | Chờ mở ứng dụng mới gửi; hiện số yêu cầu chờ; quá 7 ngày cần xem lại trước gửi |
| EDGE-50 | Hai lượt chờ trong cùng hội thoại | Gửi tuần tự, giữ nội dung cố định; lượt trước gián đoạn thì xem lại ngữ cảnh lượt sau |
| EDGE-51 | SQLite hỏng hoặc nâng cấu trúc lỗi | Không tự xóa; tạm khóa ghi và cho đặt lại dữ liệu sau cảnh báo rõ |
| EDGE-52 | Cài lại còn Keychain nhưng mất dữ liệu | Nhận diện bản cài mới và đăng ký xác thực lại, không giả có lịch sử cũ |
| EDGE-53 | Báo cáo khi mất mạng/máy chủ lỗi | Lưu chờ đã được đồng ý, gửi khi mở và có mạng; chưa có xác nhận thì không báo đã gửi |
| EDGE-54 | Báo cáo lặp hoặc chứa dữ liệu cá nhân | Mã báo cáo duy nhất, cho che dữ liệu trước gửi, có mã yêu cầu xóa |
| EDGE-55 | Máy chủ khởi động lại/nhiều yêu cầu tranh hạn mức | Cập nhật hạn mức nguyên tử và bền vững; kết quả chưa rõ không khôi phục hội thoại từ nhật ký |
| EDGE-56 | Nâng thư viện làm hỏng mã/quyền/khả năng phát hành | Cố định phiên bản, xây dựng lại, thử thiết bị/16 KB; cập nhật từ xa chỉ mã tương thích |
| EDGE-57 | Cửa hàng từ chối hoặc duyệt chậm | Giữ bản và bằng chứng, sửa nguyên nhân và nộp lại; ghi đúng trạng thái |

## Ca lỗi bắt buộc cho job tài liệu cloud

| Mã | Tình huống | Server/worker xử lý | App và phương án thay thế |
| --- | --- | --- | --- |
| JOB-01 | Chưa đồng ý cloud hoặc consent không khớp nội dung | Chặn upload/submit; không tự đổi provider/phạm vi | Tiếp tục local, sửa chữ hoặc chọn/đồng ý lại |
| JOB-02 | Mất mạng/thoát app khi upload dở | Không enqueue; phiên hết hạn dọn tệp dở | Hiện chưa gửi xong, mở lại tra phiên; upload lại cùng phiên hợp lệ, không hứa chạy nền |
| JOB-03 | Upload xong nhưng chưa submit/phiên hết hạn | Không tự chạy; 410, dọn theo TTL | Người dùng bắt đầu lại sau xem dữ liệu/consent |
| JOB-04 | Mất response tạo phiên/submit | Tra theo owner + clientRequestId; submit idempotent | Hiện đang xác minh tiếp nhận; không submit mã mới mù |
| JOB-05 | Đóng app sau 202 | Dispatcher/worker tiếp tục nếu hạ tầng hoạt động, theo deadline | Mở lại tải trạng thái/kết quả, không upload lại |
| JOB-06 | Bấm hai lần, submit lặp hoặc hai client cùng bản cài | Unique key và giao dịch kiểm quota, chỉ một job/ngân sách logic | Dùng jobId cũ; không tạo hai bản nháp |
| JOB-07 | Dùng cùng clientRequestId nhưng đổi nội dung/mục đích | 409 vì fingerprint khác, không thay đầu vào job đang chạy | Tạo yêu cầu mới có xác nhận, không ghi đè job cũ |
| JOB-08 | Tệp rỗng/giả MIME/checksum sai/quá lớn | Kiểm ở API và worker; chặn, dọn tạm; không retry dữ liệu sai | Chọn tệp hợp lệ; giới hạn client không thay server |
| JOB-09 | PDF khóa/hỏng/quá trang/phức tạp hoặc nội dung quá token | Giới hạn parser/provider, timeout; lỗi rõ, không tách job né quota | Chọn nhóm trang, bản không khóa, trích text/chụp ảnh; không âm thầm cắt |
| JOB-10 | Chọn vài trang nhưng upload cả PDF | Kiểm manifest và bytes; không tuyên bố chỉ gửi vài trang khi không đúng | Export subset đã kiểm hoặc đồng ý toàn tệp; không làm được thì text/local |
| JOB-11 | Volume lỗi/hết dung lượng/tệp chưa hoàn chỉnh hoặc path không an toàn | Không submit đầu vào thiếu; chặn path traversal/symlink, ghi tạm + rename và checksum; dọn orphan; không public tệp | Giữ bản trên máy, chờ/thử lại; không báo đã nhận |
| JOB-12 | MongoDB lỗi/không có replica set hoặc transaction bị abort | Readiness chặn khi cấu hình không đạt; không 202 nếu transaction chưa commit, retry lỗi tạm có giới hạn | Tra lại theo mã cũ khi server phục hồi; local còn dùng |
| JOB-13 | Commit DB xong nhưng Redis/publish lỗi | `accepted/dispatch_pending`, outbox giữ việc, dispatcher retry hữu hạn theo deadline | Báo server đã nhận, đang chờ xếp hàng; không hiện queued giả |
| JOB-14 | Publish thành công rồi dispatcher chết trước đánh dấu | Publish lặp cùng queueJobId và kiểm state DB; xử lý idempotent | Một job hiển thị; không cần người dùng tạo lại |
| JOB-15 | Redis đầy/mất dữ liệu/khởi động lại | AOF/noeviction, đối chiếu DB; tái publish chỉ nonterminal không có run lease còn hiệu lực | Trạng thái chờ/phục hồi, không hứa không mất mọi dữ liệu khi cả DB/storage hỏng |
| JOB-16 | Worker chết hoặc restart đang xử lý | Phục hồi stalled có giới hạn; run lease mới, lần cũ mất quyền commit; tổng lần và deadline trong DB | Hiện đang phục hồi; hết giới hạn thì failed, không treo processing vô hạn |
| JOB-17 | PDF/CPU làm nghẽn event loop hoặc worker thiếu RAM | Xử lý nặng bằng subprocess có giới hạn và kill timeout; concurrency thấp; không chạy parser trên API | Báo lỗi/giới hạn, chọn ít trang/local; API chat vẫn có resource riêng |
| JOB-18 | Chờ queue quá lâu, deadline hoặc hết ngân sách | Dừng job quá hạn/không còn budget; không gọi AI thêm; giải phóng phần dự phòng đúng chính sách | Hiện expired/quota, không có ETA giả; cho tạo mới sau xác nhận |
| JOB-19 | Gemini 429/5xx hoặc lỗi mạng tạm | Backoff+jitter/Retry-After trong tổng 3 lần và budget; không retry nhiều tầng | Hiện chờ thử lại, có hủy/local |
| JOB-20 | Sai API key/quyền/model, safety block hoặc dữ liệu sai | Lỗi vĩnh viễn, không retry né safety; cảnh báo vận hành đã lọc nội dung | Giải thích phù hợp, không tự đổi provider hoặc giả thành công |
| JOB-21 | Provider nhận việc nhưng timeout trước lưu checkpoint | Kết quả chưa rõ; retry có thể phát sinh phí; kiểm budget, không hứa exactly-once | Hiện giới hạn thử lại, không báo đã có kết quả |
| JOB-22 | JSON/tool-call sai, prompt injection hoặc kết quả quá giới hạn | Runtime schema + allowlist; không thực thi công cụ; lỗi có kiểm soát | Không ghi lịch; sửa đầu vào/tạo yêu cầu mới nếu người dùng muốn |
| JOB-23 | Worker xong nhưng storage/commit kết quả lỗi | Không succeeded trước lưu bền vững; checkpoint hợp lệ mới được tái dùng, dọn tệp mồ côi | Vẫn processing/retry/error; không hiện kết quả một phần là hoàn tất |
| JOB-24 | Hai lần chạy kết thúc lệch thứ tự | Conditional commit theo lease/runVersion/generation; terminal không bị kết quả cũ ghi đè | Chỉ một resultVersion được nhập |
| JOB-25 | Hủy khi queued/processing hoặc hủy lặp | Cờ cancel trong DB; remove waiting nếu an toàn, cooperative abort; kiểm trước commit; request provider đang bay có thể còn phí | `cancel_requested` trước `cancelled`; không hứa dừng tức thì |
| JOB-26 | Hủy và thành công cùng lúc | Giao dịch định thứ tự: success đã commit thì hủy trả trạng thái thành công, muốn bỏ phải delete; cancel đã commit thì chặn success | Hiển thị trạng thái server thật, không đồng thời success/cancelled |
| JOB-27 | Xóa/thu hồi khi offline | Server chưa biết nên có thể còn chạy; khi nhận lệnh đổi generation/tombstone và dọn | Bỏ kết quả local, deletion outbox ưu tiên khi có mạng; hiện chờ gửi xóa |
| JOB-28 | Xóa rồi worker/provider trả muộn | Tombstone chặn publish/commit/download; dọn output muộn theo generation | Không hồi sinh chat/bản nháp/tệp đã xóa |
| JOB-29 | Đoán jobId/đổi owner/token hết hạn hoặc bị thu hồi | Kiểm owner từng route; 404 chống dò/401 phù hợp; không cache kết quả chung | Đăng nhập lại cùng owner user; không mở quyền vì biết mã job |
| JOB-30 | Gỡ/cài lại hoặc mất SQLite/jobId | Không phục hồi lịch sử đa thiết bị; đăng nhập lại cùng user có thể tra job chưa hết TTL, không khôi phục lịch sử local, dữ liệu tự hết hạn | Công bố giới hạn; cùng user còn session hợp lệ có thể list jobs/tra requestId |
| JOB-31 | Poll lỗi, app ra nền hoặc nhiều màn hình hỏi đồng thời | Rate limit endpoint; trạng thái DB là nguồn chuẩn, không dựa duy nhất QueueEvents | Một bộ theo dõi/job, dừng nền/offline; dữ liệu cũ có nhãn, làm mới thủ công |
| JOB-32 | Kết quả hết hạn/tệp thiếu hoặc sai checksum | 410 expired cho hết hạn; sự cố thiếu tệp không tự coi thành success; chặn download lỗi | Nếu đã lưu local vẫn xem; chưa lưu thì giải thích, không tự chạy AI lại |
| JOB-33 | Lấy kết quả lặp nhưng SQLite đầy/hỏng/hội thoại đã xóa | Không cần chạy lại job; result vẫn theo TTL server | Không đánh dấu đã nhập nếu giao dịch local thất bại; thử tải lại sau dọn dung lượng, không phục hồi hội thoại đã xóa |
| JOB-34 | Kết quả đến sau đổi prompt/consent, ngày lịch đã qua | Result gắn phiên bản đầu vào; không cập nhật theo nội dung mới | Bỏ nếu generation mất hiệu lực; ngày cũ xem/sửa/xác nhận lại, không ghi tự động |
| JOB-35 | Cleanup dừng/Redis chết khi tới TTL | Chặn truy cập/AI bằng expiresAt; vòng quét DB/storage dọn khi phục hồi, alert backlog | Hiện hết hạn/đang xóa, không khẳng định xóa vật lý khi chưa kiểm |
| JOB-36 | Xóa file Gemini thất bại hoặc backup còn dữ liệu | Theo dõi cleanup provider/tệp tạm, retry hữu hạn rồi báo vận hành; chính sách backup giới hạn | Nêu giới hạn thu hồi bên thứ ba, không báo xóa tuyệt đối |

Các ca JOB bổ sung EDGE, không thay luật xác nhận lịch và quyền. Bộ lỗi dùng dữ liệu tổng hợp; không dùng token hoặc tài liệu cá nhân trong fixture/log.

## Tiêu chí nghiệm thu

Tất cả tiêu chí dưới đây **chưa được kiểm chứng**. Kiểm thử đơn vị không thay kiểm thử mã riêng nền tảng/thiết bị. Số liệu có bộ dữ liệu và mẫu đếm rõ.

| Mã | Điều kiện và kết quả cần đạt | Bằng chứng |
| --- | --- | --- |
| AC-01 | Cài mới, chưa đồng ý AI: vẫn dùng lịch sử/đọc chữ/thủ công, không gửi nội dung AI | Theo dõi mạng đã ẩn dữ liệu và máy thật |
| AC-02 | 20 câu hỏi thông thường đã đồng ý gửi: ≥18 hoàn tất, không dừng đột ngột; đo thời gian phản hồi | Bộ câu hỏi/mô hình/cấu hình/thiết bị/mạng cố định |
| AC-03 | Dữ liệu chia nhỏ, hủy, đóng hoặc xóa: kết quả muộn không chạy công cụ hay hồi sinh dữ liệu | Kiểm bộ đọc, SQLite và toàn luồng |
| AC-04 | Tệp đúng giới hạn được nhận; tệp thứ tư, quá lớn hoặc giả loại bị chặn, không tăng bộ nhớ mất kiểm soát | Bộ tệp thử và kiểm trên nền tảng |
| AC-05 | Ảnh tiếng Việt/PDF quét và có chữ: đọc trên máy khi mất mạng, sửa được, rõ tiến độ | Ba nhóm máy; Android cũ dùng đọc chữ từ ảnh |
| AC-06 | 20 ca lịch, ít nhất 10 từ ảnh: ≥18 đúng tiêu đề/ngày/giờ; 100% thao tác ghi được xác nhận | Kết quả chuẩn và lỗi cần sửa |
| AC-07 | Ngày/giờ/múi giờ thiếu hoặc mơ hồ: hỏi lại/chặn, không tự ghi | Bộ ca ngày, giờ mùa hè và lịch cả ngày |
| AC-08 | Quyền ghi/đọc bị giới hạn hoặc thu hồi: không vượt quyền, có thủ công; lưu khác đồng bộ | Ma trận quyền và phiên bản hệ điều hành |
| AC-09 | Bấm hai lần/xác nhận cũ: không ghi trùng trong ca xác định; đóng sau ghi: chưa rõ, không tự thử lại | Gây lỗi trước/sau ghi và nhật ký thao tác |
| AC-10 | Nhiều sự kiện, một ca lưu được và ca khác lỗi: trạng thái độc lập, không tự xóa ca thành công | Ghi hình thiết bị và nhật ký đã ẩn dữ liệu |
| AC-11 | Mất mạng rồi mở lại có mạng: gửi một lần theo thứ tự; hết hạn/thu hồi cần xem lại | Đóng/mở/kết nối lại |
| AC-12 | Máy yếu/trung bình/mạnh, pin thấp hoặc thiếu thông tin nhiệt: áp đúng chính sách, giải phóng tài nguyên, không ép tải lên | Bảng đo bộ nhớ/hệ điều hành |
| AC-13 | Quá hạn mức/lỗi máy chủ/an toàn/hết ngân sách: chờ và thử có giới hạn, phương án trên máy | Bộ lỗi giả lập giao tiếp và gây lỗi có kiểm soát |
| AC-14 | Thiếu/sai/gửi lại bằng chứng xác thực: 100% bị từ chối AI; bản thật hợp lệ được xác thực | Bản cài từ Play  |
| AC-15 | Kiểm gói cài/cấu hình/nhật ký: không có khóa AI/máy chủ hoặc nội dung lịch riêng tư | Quét bí mật và kiểm nhật ký |
| AC-16 | Xóa khi tác vụ hoạt động: dọn nội dung local, giữ tối thiểu deletion outbox nếu cần, bỏ kết quả muộn; lịch OS còn | Kiểm dữ liệu trước/sau, offline chưa xác nhận xóa server |
| AC-17 | Báo cáo câu trả lời: xem trước/đồng ý/gửi/xác nhận/mã theo dõi; có nơi xử lý thật | Kiểm toàn luồng và quy trình vận hành |
| AC-18 | Không có thông báo, bị trì hoãn hoặc lịch ngoài ứng dụng thay đổi: hiển thị giới hạn, không nhắc hai lần | Ma trận thiết bị thực |
| AC-19 | ≥100 phiên trên 3 nhóm máy: ≥98% không dừng đột ngột; 0 ghi trái phép hoặc bỏ qua đồng ý | Định nghĩa phiên và số đếm ẩn danh |
| AC-20 | Bản đã ký, kiểm Play/16 KB/kiểm thử bắt buộc, khai báo khớp dữ liệu thực | AAB, dấu kiểm, khai báo quyền và ảnh |
| AC-22 | Bàn giao 8 tuần: Android chạy được, tài liệu máy chủ/cấu hình, giới hạn và biên nhận nếu đã nộp | Không thay bằng tuyên bố “đã lên cửa hàng” |
| AC-23 | Thêm/sửa/xóa trên Google: sau khi xác minh lịch OS đã nhận thay đổi, Lens phản ánh đúng khi làm mới/mở lại; không cần mở Lens để bộ đồng bộ tài khoản hoạt động | Ghi riêng thời điểm thay đổi cloud, nhận trên OS và đọc trong Lens; không đặt SLA cloud |
| AC-24 | Local/tắt sync/mất mạng/thu hồi quyền/bỏ tài khoản: không báo sync thành công, không báo lịch trống giả hoặc tạo sự kiện lại | Ma trận tài khoản/quyền/vòng đời và test generation |
| AC-25 | Snapshot mới không tự đổi bản nháp; sửa/xóa sự kiện liên quan cập nhật/hủy nhắc riêng sau đọc thành công, không đụng nhắc không thuộc Lens | Test đọc lại, mã sự kiện, nhắc một lần và quyền chỉ ghi |
| AC-26 | Chưa đồng ý cloud thì không upload/lưu input; job có consent riêng đúng phạm vi trang/tệp, dữ liệu và TTL | Theo dõi mạng/DB/storage bằng mẫu tổng hợp |
| AC-27 | Upload dở/đóng trước submit không enqueue; mất response tạo/submit tra mã cũ, không tạo job thứ hai | Gây ngắt ở từng bước, kiểm unique owner/requestId |
| AC-28 | Sau 202, đóng app; worker hoàn tất trên server; mở lại trong TTL lấy kết quả, nhập một lần vào đúng hội thoại | Máy thật + tiến trình worker riêng + SQLite, không chỉ mock |
| AC-29 | DB commit/publish crash, Redis outage/restart và worker crash được đối soát; không treo hoặc ghi đè terminal/đã xóa | Fault injection DB/outbox/Redis/lease, log metadata đã lọc |
| AC-30 | Tổng ≤3 lần thực thi theo DB/deadline/budget; lỗi permanent/safety không retry; parser/OOM không kéo sập process API | Provider giả + giới hạn container + test concurrency |
| AC-31 | Job người khác không đọc/upload/submit/cancel/delete được dù biết ID; volume/Redis/DB không public | HTTP authorization tests, kiểm mạng/quyền volume và path traversal |
| AC-32 | Hủy/xóa/revoke trước/sau success, offline deletion và output muộn không hồi sinh dữ liệu hoặc tạo lịch | Race tests DB/generation và máy thật |
| AC-33 | Input/derived text/result/upload orphan/provider file có TTL/dọn đúng; expired bị chặn ngay dù cleanup ngừng | Đồng hồ giả, test MongoDB TTL + cleanup volume độc lập, biên nhận dọn và backlog alert |
| AC-34 | Polling dừng khi nền/offline/terminal; kết quả quá hạn/dung lượng local lỗi có fallback rõ | Vòng đời app, network và SQLite fault tests |
| AC-35 | Job lịch chỉ tạo bản nháp đã kiểm; mở lại phải xem/sửa/xác nhận rồi mới ghi OS, không cần Google Calendar OAuth | Demo job → app → draft → confirm → OS Calendar |
| AC-36 | Hướng dẫn vận hành/quyền riêng tư/store khớp việc lưu cloud tạm, job retention, deletion và chi phí | Checklist release và bằng chứng cấu hình, chưa coi duyệt là chắc chắn |

## Nội dung cần xác nhận trước triển khai

Đã chốt hướng kỹ thuật theo yêu cầu người dùng: Chỉ Android; lịch native, có tài khoản Lens/Google đăng nhập, không Google Calendar OAuth/sync worker lịch server; bổ sung Redis/BullMQ và worker tài liệu riêng với lưu cloud tạm có consent. Đối tượng từ 18 tuổi, Gemini trả phí và ngân sách hạ tầng cần xác nhận; không chợ công cụ tải động.

Nhóm gồm Tâm, Thanh, Phát làm kỹ thuật fullstack và Nam làm docs/báo cáo/slide cuối kỳ theo kế hoạch. Chưa chốt ngân sách, tài khoản cửa hàng, thiết bị Android và rubric môn học. Những việc trả phí, ký/phát hành hoặc mở rộng phạm vi cần chủ dự án xác nhận.

## Lựa chọn lưu trữ đề xuất sau rà soát

SQLite trên điện thoại vẫn là nguồn dữ liệu chính cho lịch sử chat, tài liệu local, bản nháp và hàng đợi offline; không chuyển các dữ liệu này lên MongoDB. MongoDB là **đề xuất bổ sung phía server** để giữ metadata xác thực/job/outbox/lease/tombstone, không bắt buộc bởi PDF 1.1; package Mongoose đã cài nhưng DB chưa kết nối. Redis/BullMQ giữ hàng đợi tham chiếu, không thay database hay kho tệp.

Không dùng S3, MinIO hoặc dịch vụ object storage. Input/checkpoint/result cloud tạm ở volume filesystem riêng trên VPS, ngoài web root; API và worker mount cùng volume, API kiểm owner trước đọc/ghi. Dùng mã tệp do server sinh, không nhận đường dẫn tùy ý; chống path traversal/symlink, giới hạn dung lượng, ghi tệp tạm rồi rename nguyên tử và kiểm checksum. MongoDB chỉ giữ tham chiếu tệp và metadata, không nhét PDF/ảnh/base64 vào document.

Job + outbox + reservation quota/budget cần giao dịch nhiều document: MongoDB phải cấu hình replica set, không dùng standalone rồi giả định transaction hoạt động. Replica set một node đủ cho POC transaction nhưng **không tạo HA**; chọn write concern phù hợp và kiểm phục hồi. DB commit và ghi filesystem không có giao dịch chung: input phải đóng hoàn chỉnh trước accepted; result chỉ succeeded sau ghi bền vững và conditional DB commit. Cleanup đối soát tệp mồ côi/thiếu tệp, không báo thành công trước commit.

TTL MongoDB chỉ hỗ trợ dọn metadata đã tới purgeAt sau khi xử lý xong; không xóa tệp trên volume, không bảo đảm xóa đúng từng giây. API/worker vẫn kiểm expiresAt, cleanup chủ động xóa nội dung, sau đó giữ tombstone tối thiểu theo thời hạn spec. Không TTL-xóa job/outbox còn chạy hoặc biên nhận xóa chưa hoàn tất. Volume/DB hỏng có thể làm mất job/kết quả; tách process chỉ cách ly một phần, không cách ly lỗi host. MVP một VPS, không hứa scale worker sang máy khác khi chưa có cách truy cập tệp tương ứng.

## Platform admin, feature flags và CD rollback

Phần mở rộng người dùng yêu cầu: admin web nội bộ có xác thực/MFA/RBAC, boolean feature flags, metrics/audit và xem release tối thiểu. Rollback thủ công chỉ qua nút/job manual trên CD, không qua platform admin. Không phải registry/chợ plugin. Hợp đồng: [admin](product-spec.md#platform-admin-va-feature-flag), [CD/rollback](product-spec.md#cd-va-rollback-tren-vps), [DB](database-design.md), [MR/PR](../CONTRIBUTING.md). Admin/CD chưa có runtime.

### Quy tắc bắt buộc

- Flags điều khiển chat/cloud input/worker claim/AI đề xuất lịch; không tắt owner/auth/consent/native confirm/schema/TTL/cleanup. Mobile offline không nhận kill switch tức thì; local/history/lịch thủ công còn dùng.
- Update flag có expectedRevision/reason/idempotency và audit transaction; freshness đề xuất ≤30 giây, stale fail closed trước paid work mới. Cloud tắt không làm mất status/result/delete của accepted job.
- Một image Lens build API/worker/admin static, process/container riêng; tối đa 5 digest local tính active/last-good/candidate, không phải 5 APK hoặc image hạ tầng.
- CD fail trước activation giữ bản tốt; mount/start/readiness/health sau switch fail thì tự restore last-known-good một lần. Restore fail chuyển manual intervention, không loop.
- Người có quyền CD bấm chạy manual rollback, chọn trong ≤5 image local healthy/tương thích, ghi lý do và qua phê duyệt môi trường production. Deployer riêng nhận lệnh từ CD; admin/API không có nút/route rollback hoặc Docker socket.
- Image rollback không đảo DB/volume/queue hay hạ mobile store. Kiểm compatibility DB/queue/result/flag; không auto down migration hoặc hồi sinh dữ liệu/flags đã tắt.
- Mọi người đóng góp đọc CONTRIBUTING/template trước làm; mọi thay đổi code/config/docs bắt buộc tạo MR/PR, điền đủ 4 mục mẫu và có review trước merge. Không push trực tiếp main. CI/check/branch protection mới cưỡng chế tự động; chưa cấu hình remote và không khôi phục pull_request_template đã bỏ.

### Ca lỗi bổ sung vận hành

| Mã | Ca lỗi | Xử lý / fallback |
| --- | --- | --- |
| OPS-01 | Admin sai role/MFA/session hoặc CSRF | Từ chối server, audit/rate limit; không chỉ ẩn nút |
| OPS-02 | Flag key/env sai hoặc cố tắt confirm/auth | Allowlist + 422; không mutation |
| OPS-03 | Revision conflict/mất response | 409/tra idempotency; không overwrite hoặc sửa hai lần |
| OPS-04 | DB/audit lỗi, flags stale | Không báo đã lưu; chặn online liên quan, giữ local/status/delete theo hạ tầng |
| OPS-05 | Pause worker lúc provider inflight | Không claim/bước mới; best-effort, có thể tính phí; cleanup không pause |
| OPS-06 | CI/build/pull fail trước switch | Giữ active, báo failed/unchanged; không restart bản tốt |
| OPS-07 | Mount thiếu/sai marker/quyền/read-only | Fail preflight; không tạo volume rỗng; giữ/restore last-good |
| OPS-08 | Start/health fail sau switch | Auto restore một lần, kiểm health; vẫn lỗi thì manual intervention |
| OPS-09 | Mount/DB chung hỏng cả hai release | Rollback không chữa host; block new jobs, cảnh báo/runbook |
| OPS-10 | Đủ 5 image hoặc disk thiếu, không có bản được gỡ | Chặn pull; bảo vệ current/last-good/infra/volume; không vượt 5 |
| OPS-11 | Target incompatible/schema sai/digest thiếu | Chặn chọn, reconcile; không latest/rebuild/down migration tự động |
| OPS-12 | CD/rollback/prune đồng thời hoặc deployer crash | Lock + expectedActiveRelease + journal; reconcile trước retry |
| OPS-13 | PR thiếu template/test/privacy/rollback | Không merge theo quy định; required check khi scaffold, không giả đã enforce |
| OPS-14 | Admin API sập | Rollback vẫn qua CD manual job/runbook, không phụ thuộc admin |

### Nghiệm thu bổ sung

| Mã | Điều kiện | Bằng chứng |
| --- | --- | --- |
| AC-37 | Admin identity/MFA/RBAC/CSRF bảo vệ mutation, audit đã lọc | HTTP forbidden/session tests + log review |
| AC-38 | Flag revision/idempotency/freshness đúng, không bypass safety | Concurrent update, DB/cache/offline failure tests |
| AC-39 | Pause vẫn có status/delete/cleanup, accepted job không mất | Toggle với queued/inflight job |
| AC-40 | Mount/start/health fail giữ/restore last-good, CD báo failed/restored | Diễn tập pre/post switch API/worker/proxy/mount |
| AC-41 | Host ≤5 digest Lens, target local healthy/compatible | Docker inventory/catalog/retention + concurrent prune tests |
| AC-42 | Rollback không down migration hoặc hồi sinh/mất job/delete | Schema/queue compatibility, lease/fencing/restore tests |
| AC-43 | Restore fail/deployer crash có manual recovery không loop | Journal + CI/runbook recovery |
| AC-44 | PR template/review/checks tuân thủ, chưa enforce thì ghi rõ | PR thiếu mục bị chặn khi gate bật, review bằng chứng |

<a id="tai-khoan-xac-thuc-va-phan-quyen"></a>
## Tài khoản, xác thực và phân quyền — Tâm sở hữu fullstack

Yêu cầu mới thay quyết định không tài khoản của PDF 1.1: đăng ký email/mật khẩu và vào ngay, đăng nhập/đăng xuất, Google OAuth đăng nhập, refresh session, quên/reset/đổi mật khẩu, xem hồ sơ và xóa tài khoản. Không gửi email xác minh khi đăng ký. OAuth Google không xin Calendar/Gmail/Drive scope; lịch vẫn native. Đã có BE/UI tài khoản và Google native Android; chưa nghiệm thu Google/SMTP thật hoặc triển khai admin MFA.

Quyết định cập nhật 08/10/2026: register hợp lệ tạo user `active`, `emailVerified=false` và session trong cùng transaction, commit rồi trả access/refresh/profile. Mobile lưu refresh SecureStore, access memory và chuyển sang trạng thái đã đăng nhập, không gọi login lần hai. Không coi email tự nhập là đã chứng minh sở hữu; phiên dựa trên mật khẩu và trạng thái active. Email trùng trả 409 `ACCOUNT_EXISTS`, không thay password hoặc cấp phiên cho tài khoản cũ. Điều này cho phép nhận biết email đã đăng ký ở register; login/forgot vẫn phản hồi generic và có rate limit. Mất response thì thử đăng nhập bằng mật khẩu đã đăng ký, không tự retry tạo account. User legacy `pending` không được tự kích hoạt hoặc ghi đè; cần xử lý chuyển đổi có kiểm soát. Link Google vẫn explicit, cần phiên hợp lệ và email đã được Google xác minh khớp account; link thành công mới đánh dấu emailVerified=true. Quên mật khẩu vẫn gửi link, không trả token trong API.

### Danh tính và bảo mật

- Role user, viewer, operator, owner; user mặc định khi đăng ký/Google sign-in, admin roles cấp bằng thao tác đặc quyền có audit. Body đăng ký/profile không được nhận role/isAdmin. UI role không là authorization.
- Access JWT 5 phút; refresh opaque 30 ngày tuyệt đối, SHA-256 hash phía server, rotation mỗi lần dùng và revoke khi phát hiện reuse. Access chỉ memory; refresh SecureStore trên mobile (WHEN_UNLOCKED_THIS_DEVICE_ONLY), không SQLite/AsyncStorage/log. Web dùng cookie HttpOnly/Secure/SameSite=Strict, host-only/path /v1/auth; origin allowlist + custom header chống CSRF, không trả raw refresh vào JSON web. Admin MFA/re-auth riêng vẫn cần triển khai; Google không tự bypass MFA.
- Password hash Argon2id, không plaintext/encrypt reversible; tối thiểu 8 ký tự cho đăng ký/đặt lại/đổi mật khẩu, không bắt buộc ký tự đặc biệt; giữ trần 128 ký tự để giới hạn chi phí xử lý và rate limit. Giao diện không hiển thị dòng hướng dẫn 12–128. Login/forgot không lộ tồn tại email. Verify/reset token random, hash, single-use, TTL kiểm trực tiếp; TTL index không thay expiry check.
- Sau đăng nhập email, đăng ký hoặc Google thành công, app vào màn Home tạm chỉ hiển thị `helloworld`, không vào trang quản lý tài khoản. Các API quản lý tài khoản vẫn giữ nguyên; cần bố trí lại lối vào cài đặt/xóa tài khoản trước khi phát hành.
- Đổi mật khẩu local cần current password + recent auth; reset có token hợp lệ, thu hồi sessions/refresh; không lưu mật khẩu Google. User Google-only đổi mật khẩu phải qua flow đặt mật khẩu đã xác minh, không tự có password.
- Google dùng Credential Manager qua react-native-nitro-google-signin. BE cấp challenge/nonce 5 phút, claim một lần trước xác minh ID token bằng google-auth-library (chữ ký/issuer/audience/expiry/email_verified/sub/nonce). Login cấp phiên Lens; link/reauth cần Bearer, đúng owner/session/version. Không tin email/userId client. Không offline access hoặc Calendar scope, không tự mở browser fallback.
- Không tự gộp tài khoản chỉ vì email trùng. Google identity chưa liên kết nhưng email trùng: yêu cầu đăng nhập/re-auth tài khoản cũ rồi link explicit; dùng unique (provider, subject), kiểm verified email và race trong transaction.
- userId là owner job; installationId chỉ integrity/rate limit. Quota có cả user và installation để chống cài lại; mọi route kiểm owner/session/account status. Integrity không thay auth và auth không thay integrity.
- SQLite/file local partition theo userId; logout/switch account dừng stream/queue/import, invalidate generation, không gửi job user cũ bằng token user mới. Job accepted vẫn chạy cho owner cũ đến cancel/TTL; login lại cùng user có thể tra jobs còn hạn, không có cloud history backup.
- Xóa tài khoản cần recent auth, khóa account/revoke session trước, tombstone job và cleanup volume/provider/email identity/profile theo policy; báo pending khi chưa dọn, không gọi offline delete là đã xóa server. Nút xóa local khác xóa account; lịch OS không tự xóa theo account.

### Route mục tiêu

Đã có POST /v1/auth/register, /resend-verification, /login, /google, /refresh, /logout, /logout-all, /forgot-password, /reset-password, /change-password, /verify-email; GET /v1/users/me; DELETE /v1/users/me (re-auth bằng password hoặc Google identity đã liên kết). HTTP Auth public thành công 201, me/delete 200; DTO sai 400, session/login sai 401, origin/role sai 403, Google email conflict 409, thiếu cấu hình Google 503, giới hạn 429. Auth limiter local 100 yêu cầu/IP/15 phút; trước production bổ sung shared/per-account chống abuse và proxy trust theo topology thực tế. Liveness không là readiness production.

Email endpoints phản hồi generic accepted, không khẳng định email delivered. SMTP fail ghi cảnh báo không PII/token; người dùng có thể resend sau khi dịch vụ hồi phục. Đây chưa là durable mail queue/retry tự động. Verify token gắn password hash của lần đăng ký, single-use và transaction; reset/change/logout-all tăng authVersion/revoke. Native refresh single-flight, lưu refresh mới thành công rồi mới công bố access; SecureStore fail thì best-effort revoke và báo storage-error. Response cũ bị chặn theo generation khi logout/switch; 401 chỉ retry một lần. Mất response sau server rotation/crash trước lưu token mới có thể yêu cầu đăng nhập lại, không tự retry token cũ.

DELETE hiện xóa transaction dữ liệu auth đang tồn tại (user/session/reset/verification/Google identity/OAuth attempt/grant). Chưa có jobs/storage runtime, nên không nhận đã đạt deletion toàn sản phẩm; khi bổ sung các feature này phải thêm tombstone/outbox/cleanup và UI xóa local theo policy trước store. Đã có link explicit Google cùng verified email, chỉ ghi identity sau exchange bằng phiên hợp lệ. Google-only xác minh lại đúng subject, nhận proof 2 phút dùng một lần để tạo password hoặc xóa account; proof gắn user/authVersion, đổi mật khẩu thu hồi mọi phiên.

<a id="google-callback-email-va-giao-dien-auth"></a>
### Google native Android, email và giao diện Auth

- POST `/v1/auth/google/native/start`: purpose login/link/reauth; BE trả challengeId/nonce/expiry. POST `/v1/auth/google/native`: gửi challengeId + ID token, challenge consume một lần. Link/reauth dùng Bearer phiên hiện tại; reauth trả proof 2 phút dùng một lần, không thay phiên đăng nhập.
- Tạo OAuth client Android: package com.githotlens.app + SHA-1 của đúng khóa ký; tạo thêm Web Client ID trong cùng Cloud project làm audience. FE EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID và BE GOOGLE_CLIENT_IDS phải khớp. Không cần Web origins/redirect URI/client secret cho native. Xem [hướng dẫn](google-oauth-setup.md). Route browser cũ chỉ tương thích, không dùng trong app.
- Callback app cố định: `githotlens://auth/google`; chỉ state + mã bàn giao/error. App kiểm đúng scheme/host/path/state, giữ verifier trong memory. Custom scheme có rủi ro app khác nhận URI nhưng không đổi mã nếu thiếu verifier; production nên đánh giá verified App Links/Universal Links. App bị kill giữa OAuth phải bắt đầu lại, không lưu verifier/token trong URL/storage tùy tiện.
- Email tạm: `PUBLIC_AUTH_URL=https://api.githotlens.example/v1/auth/action`; SMTP_URL/MAIL_FROM cấu hình sau. Token nằm fragment, bridge HTML CSP/hash không reflect query, người dùng bấm mở `githotlens://auth/action#purpose=...&token=...`. Verify cần bấm xác nhận, reset cần nhập password, không consume token bằng GET hay email scanner. Token thiếu/hết hạn thì xin link mới; email accepted không nghĩa đã delivered.
- UI Auth dùng tiếng Anh, gồm nhãn, lỗi, thông báo, email và trang mở liên kết. Intro Lottie độc lập (JSON vector từ kho chính thức LottieFiles, một lượt 3 giây), không dùng hình robot; bỏ qua khi Reduce Motion. Renderer lỗi hoặc quá 3,5 giây chuyển vào Auth, hoàn tất một lần và dọn timer/listener khi unmount. JSON đóng gói offline, không tải animation qua mạng. Native dùng lottie-react-native, web preview dùng lottie-web; cần build lại development client khi thêm native dependency. Đây không phải animation splash native trước khi JS tải. Auth luôn mount để nhận deep link/restore trong intro. Minh họa PNG gốc là nhân vật hoạt họa dạng mô hình đồ chơi cầm điện thoại lệch phải, tỉ lệ đầu tròn/thân/tay đơn giản, khối nhựa mờ nhẹ theo ảnh mẫu; không phải người thật hoặc người vẽ gần thật. Thẻ chat AI/prompt và lịch cạnh điện thoại, bên trái thoáng cho logo, nền đào/kem; chỉ dùng ở form. Phía trên khoảng 30% là ảnh tràn ngang, dưới 70% là form trắng bo góc chồng nhẹ; chuyển login/register qua liên kết cuối form, không dùng tab. Không có badge phụ hoặc hai dòng footer về quyền kiểm soát/lịch. Ẩn/hiện mật khẩu dùng icon mắt có nhãn accessibility, Google dùng logo chính thức. Cuộn trên máy nhỏ/keyboard, vùng bấm tối thiểu 44. Có login/register/verify/forgot/reset/profile/change/delete, busy chống double-submit, restore offline/storage-error với thử lại hoặc xóa phiên explicit. Web chỉ preview UI, không nhận mobile refresh token trong browser; animation và keyboard trên native cần kiểm trên thiết bị thật. Nguồn và giấy phép asset nằm trong apps/mobile/assets/auth/README.md.
- Log/reverse proxy phải che body/token và query code/state ở callback, no-store/no-referrer; không third-party analytics trên callback/email bridge. Chưa cấu hình Google trả 503; thiếu SMTP không chặn API startup nhưng không giả gửi mail. Readiness auth-api không là readiness provider/store.

### Ca lỗi auth bắt buộc

| Mã | Ca lỗi | Xử lý |
| --- | --- | --- |
| AUTH-01 | Email/password sai format/quá dài, field role lạ | 400 validation whitelist; không ghi DB |
| AUTH-02 | Email trùng/register đồng thời hoặc tạo session lỗi | Unique normalized email; chỉ một account/session; 409 không cấp phiên hoặc đổi password; session lỗi rollback account |
| AUTH-03 | Login sai/pending/disabled, brute force | Generic error/rate limit; tài khoản active không bị chặn chỉ vì emailVerified=false |
| AUTH-04 | Verify/reset token hết hạn/replay | Hash + expiry + conditional consume, báo link không hợp lệ |
| AUTH-05 | Email provider fail hoặc mail tới chậm | Retry delivery có giới hạn; resend rate limit, không log token hoặc hứa đã tới |
| AUTH-06 | Google cancel/offline/redirect URI/client sai | Không session; bắt đầu lại theo user action, hướng dẫn cấu hình BE/Console, không Calendar fallback |
| AUTH-07 | Google token sai aud/iss/signature/expiry/nonce | Từ chối server, không tin email client |
| AUTH-08 | Google email trùng local/subject liên kết nơi khác | Không auto merge, recent-auth/link explicit; unique identity |
| AUTH-09 | Refresh replay/2 refresh đồng thời/logout | Rotation transaction/reuse protection; single-flight client, re-login khi session revoke |
| AUTH-10 | Password đổi/reset khi job đang chạy | Revoke sessions, user ownership giữ; cancel/delete theo yêu cầu, không auto mất job |
| AUTH-11 | Switch user nhưng còn localqueue/result callback | Generation + owner check, dừng callback; không rò chat/job giữa user |
| AUTH-12 | User tự sửa role hoặc admin token dùng mobile route sai quyền | Server guard/allowlist, 403, audit; không UI-only control |
| AUTH-13 | Delete account offline/cleanup down/restore backup | Pending receipt, deny account, tombstone, cleanup/reconcile trước reopen; không hồi sinh |
| AUTH-14 | OAuth/email/MongoDB chưa cấu hình | Google 503; email generic accepted + cảnh báo không PII; MongoDB/JWT thiếu chặn startup; không in credentials |
| AUTH-15 | Guest dữ liệu trước login hoặc app reinstall | Không auto merge qua user khác; import local explicit, reinstall không hứa history restore |
| AUTH-16 | Challenge native sai/hết hạn/replay hoặc request sai DTO | 400/401 trước cấp phiên; thử lại bằng challenge mới |
| AUTH-17 | Token sai chữ ký/audience/issuer/expiry/nonce hoặc email chưa xác minh | 401, không cấp phiên; challenge đã consume thì xin mới |
| AUTH-18 | App đóng trong picker, SDK chưa được rebuild, sai SHA-1 hoặc thiếu Play Services | Không lưu ID token/challenge; mở lại bấm Google; lỗi cấu hình/SDK/GMS hướng dùng email |
| AUTH-19 | Logout/đổi user giữa link hoặc reauth; proof expired/cross-user | Phiên hợp lệ + owner/authVersion kiểm lại; không ghi link hoặc đổi/xóa account bằng proof sai |
| AUTH-20 | Link email mở lúc intro/foreground; malformed/query token | Chỉ nhận đúng scheme/path/fragment; explicit verify/reset, không tự consume GET |

Nghiệm thu AUTH: forbidden roles, Google token invalid/cancel, password/refresh/reset replay, mail failure, owner-crossuser, logout/switch-generation, account deletion/restore; có bằng chứng trên development build và backend test. Android có account phải có in-app delete và web resource yêu cầu xóa; privacy/listing/account review đổi theo scope mới.

<a id="platform-admin-va-feature-flag"></a>
## Platform admin và feature flag — chi tiết

Ngày 06/10/2026 · Phần mở rộng được yêu cầu bổ sung, chưa triển khai. Đây là giao diện web vận hành nội bộ, không phải chợ plugin, service registry hoặc microservice platform. Mobile có tài khoản Lens; quyền quản trị tách biệt và không tự cấp từ đăng ký/Google login.

## Phạm vi tối thiểu

- Đăng nhập quản trị, MFA, session ngắn hạn có thu hồi; không đăng ký công khai. Bootstrap admin qua kênh vận hành an toàn, không tài khoản/mật khẩu mặc định trong repo.
- Trang feature flags: giá trị môi trường hiện tại, revision, người sửa/lý do; xem trước ảnh hưởng, xác nhận thay đổi và audit.
- Trang vận hành: trạng thái API/worker, tuổi queue, số job lỗi/hết hạn, cleanup lag, dung lượng, budget; chỉ metadata tổng hợp, không mở file/chat của người dùng.
- Trang release chỉ đọc: tối đa 5 image Lens trên host, digest/SHA, active/last-good, compatibility/health. Không chọn target, không nút rollback; mọi thao tác rollback ở CD.
- Trang audit: hành động admin/deploy, thành công/thất bại, thời điểm và requestId; lọc/phân trang. Không cung cấp terminal, upload code hay nhập Docker command tùy ý.

## Vai trò

| Vai trò | Quyền |
| --- | --- |
| Viewer | Đọc flags/metrics/release/audit đã lọc |
| Operator | Viewer + bật/tắt flag được cho phép; cần lý do và re-auth thao tác rủi ro. Không có quyền rollback từ admin |
| Owner | Operator + quản lý quyền quản trị/thu hồi session và bootstrap recovery qua runbook |

API kiểm role cho từng thao tác, không chỉ ẩn nút. Admin access qua HTTPS và mạng giới hạn/VPN nếu có; rate limit/login lockout có giới hạn, cookie Secure/HttpOnly/SameSite và CSRF protection khi dùng cookie. Không sử dụng credential installation mobile để quản trị. MFA/session implementation phải POC; không coi IP allowlist là thay xác thực.

## Feature flags ban đầu

| Key | Mặc định | Điểm kiểm / tác dụng |
| --- | --- | --- |
| ai.chat.enabled | Tắt khi chưa cấu hình an toàn; bật sau nghiệm thu | API trước gọi provider; tắt chặn lượt mới, không xóa lịch sử local |
| documents.cloud.enabled | Tắt, chỉ bật sau release gate | API create/upload/submit và dispatcher; tắt không làm mất accepted job, status/result/delete vẫn chạy |
| documents.worker.execute.enabled | Tắt trước POC, bật khi worker đủ điều kiện | Worker trước claim và trước provider; pause không kill giữa lời gọi provider, cleanup/đối soát vẫn chạy |
| documents.raw_upload.enabled | Tắt trước thử/privacy gate | API kiểm loại input; tắt vẫn có thể nhận text đã consent nếu cloud bật |
| tools.calendar_ai.enabled | Tắt trước kiểm tool schema/native confirm | API chặn đề xuất mới; không chặn lịch thủ công hay xóa/quyền native |

Chỉ boolean flags và môi trường được allowlist trong MVP; không targeting theo dữ liệu cá nhân, không A/B phức tạp hoặc chạy mã từ xa. Không có flag tắt auth, owner, consent, schema validation, cleanup, TTL hoặc cổng xác nhận lịch. Không dùng flag che chức năng với người xét duyệt store.

## Cập nhật, cache và trạng thái lỗi

MongoDB FeatureFlags là nguồn chuẩn. PATCH cần expectedRevision + reason + idempotency key; cập nhật giá trị/revision và audit trong transaction. Hai admin sửa cùng revision: 409, tải lại và xác nhận, không last-write-wins âm thầm. Audit commit lỗi: không công bố thành công. Revert flag là một revision mới có lý do, không xóa lịch sử.

API/worker refresh theo mốc kiểm + cache ngắn (đề xuất tối đa 30 giây, phải đo); flag ảnh hưởng trả phí/new submission hết freshness thì fail closed. Redis invalidation chỉ là tối ưu, không là điều kiện duy nhất; worker không lấy snapshot flag trong job làm quyền vĩnh viễn. Payload invalid/DB lỗi: chặn chức năng online liên quan, giữ local/history/status/delete và cố gắng cleanup theo độ sẵn sàng DB. Flag tắt sau provider đã nhận không bảo đảm hủy/tính phí được hoàn tác.

Mobile đọc public config lọc qua API khi foreground/online; không nhận admin/audit/secret. Offline/stale config không tự mở cloud/AI mới; local OCR/lịch/history vẫn dùng. Flag server không lập tức khóa một app offline hoặc ngăn native write bản nháp đã xác nhận: cổng an toàn nằm trên máy; refresh trước đề xuất AI mới. Job accepted có deadline tiếp tục áp dụng; pause kéo dài có thể expired, phải báo rõ.

## API và flow dự kiến

| Route | Quyền / hợp đồng |
| --- | --- |
| POST /v1/admin/auth/login, /mfa, /logout | Admin identity, rate limit, MFA challenge; không phản hồi lộ tồn tại tài khoản |
| GET /v1/admin/feature-flags | Viewer, phân biệt default/cached/current revision |
| PATCH /v1/admin/feature-flags/:key | Operator, allowlist/env/expectedRevision/reason/idempotency |
| GET /v1/admin/metrics, /audit-events | Viewer; filter/pagination hữu hạn, không raw payload |
| GET /v1/admin/releases | Viewer; đối chiếu local digest, compatibility, tối đa 5 mục image trên host |
| GET /v1/admin/deployments/:operationId | Viewer; pending/running/restored/failed/manual_intervention, không success giả |
| GET /v1/config | Mobile/public config allowlist, revision/freshness; không admin secrets |

```mermaid
flowchart LR
  A[Admin web] -->|HTTPS + MFA/session| G[Admin guard + RBAC]
  G --> F[FeatureFlags controller/service]
  F --> M[(MongoDB flags + audit)]
  M --> E[API/worker kiểm flags]
  G --> R[Release/status chỉ đọc]
  R --> C[Catalog + operation status]
```

Deployer nằm ngoài API/AI consumer; chỉ CD runner được phép gọi lệnh deploy/rollback allowlist trên host, cùng deploy lock. API không mount Docker socket, không root/SSH tùy ý và không nhận yêu cầu rollback. Quyền/credential CD tách admin session; ứng dụng hoặc admin sập vẫn chạy được manual job trên CD hoặc runbook recovery độc lập.

## Ca lỗi và nghiệm thu

| Mã | Ca lỗi | Xử lý |
| --- | --- | --- |
| ADM-01 | Sai role, session hết hạn/thu hồi, MFA sai, CSRF | 401/403 phù hợp; không mutation; audit metadata/rate limit |
| ADM-02 | Key/env không hợp lệ hoặc cố tắt auth/confirm | 422; allowlist server; không nhận arbitrary JSON/code |
| ADM-03 | Revision conflict/mất response PATCH | 409 hoặc tra idempotency/current revision; không sửa hai lần |
| ADM-04 | MongoDB/audit lỗi, cache stale/invalidation mất | Không báo đã lưu; fail closed phần online, giữ local; refresh theo freshness |
| ADM-05 | Pause worker khi job/provider đang chạy | Kiểm trước bước mới; inflight best-effort; job tới deadline thì expired; cleanup không pause |
| ADM-06 | Cố gọi thao tác rollback qua admin | Không có route/nút rollback; dùng manual job trên CD với quyền CD riêng |
| ADM-07 | Catalog release stale hoặc admin API sập | Chỉ đọc, báo stale/lỗi; CD tự kiểm digest/compatibility, không tin dữ liệu UI admin |
| ADM-08 | Stored XSS qua reason/audit hoặc secret lọt metrics | Escape UI, CSP hợp lý, redact server; không render HTML tùy ý |

Nghiệm thu: kiểm quyền âm tính từng route; flag tác dụng ở API và worker trong freshness đã công bố; offline không tự bật cloud; accepted job còn status/delete; có audit/revision. Release chỉ đọc, không route/nút rollback hoặc Docker socket trên API; UI đủ trạng thái và thao tác bàn phím. Danh tính quản trị khai báo riêng trong privacy/runbook.

<a id="cd-va-rollback-tren-vps"></a>
## CD và rollback trên VPS — chi tiết

Ngày 06/10/2026 · Hợp đồng triển khai đề xuất, chưa có Dockerfile/pipeline/deployer chạy thật. Xem [admin](product-spec.md#platform-admin-va-feature-flag), [DB](database-design.md), [release gate](store-release.md) và [quy định MR/PR](../CONTRIBUTING.md).

## Đơn vị release và giới hạn 5 image

Một Docker image ứng dụng Lens bất biến theo commit SHA/digest, chứa build API NestJS, worker và static admin web. API và worker chạy **hai container/process riêng** với entrypoint khác nhau từ cùng digest; chia image không có nghĩa chạy chung process. Admin web là build React/TypeScript tối thiểu, được phục vụ có kiểm access; không tái dùng app React Native như trang web quản trị.

Giữ tối đa **5 digest image ứng dụng Lens trên server**, tính cả bản đang chạy, bản tốt trước và candidate đang thử. MongoDB/Redis/reverse proxy là image hạ tầng riêng, không tính vào 5 phiên bản ứng dụng; không xóa chúng hay volume để đủ số. Docker shared layers không tương đương 5 bộ dung lượng độc lập. Nếu sau này tách image API/worker/admin, phải sửa policy rõ số image vật lý, không gọi 5 release bundle là 5 image.

ReleaseCatalog lưu releaseId, SHA, immutable digest, schema/queue/result/flag range, health/status, timestamps và config manifest tham chiếu không secret. Trạng thái gồm downloaded/candidate/healthy/active/failed/rolled_back/pruned; không gọi mọi image đang có là đã kiểm tốt.

Giữ các con trỏ riêng: activeRelease, previousHealthyRelease và rollbackTarget của operation. Trước activation, target tự phục hồi là active release đã healthy được chụp vào journal; không đổi target này sang candidate trước khi hết cửa sổ quan sát. Sau promotion thành công, previousHealthyRelease trỏ bản tốt vừa thay thế, activeRelease trỏ candidate. Retention bảo vệ cả active, previousHealthy và target/candidate của operation đang chạy, kể cả khi tên last-known-good trong UI trỏ bản active mới.

Trước pull candidate mới, giữ lock và liệt kê digest thực tế. Nếu đã đủ 5, chỉ gỡ bản cũ nhất không được pin, không container tham chiếu, không active/last-known-good/candidate cần phục hồi. Không có bản đủ điều kiện hoặc không đủ dung lượng: chặn deploy, không vượt 5 hay xóa bản tốt. Xóa bằng danh sách digest Lens allowlist đã kiểm; không dùng prune toàn host. Catalog đánh dấu pruned sau kiểm Docker; drift thì dừng để đối soát. Không phụ thuộc registry hoạt động khi rollback vì image đã lưu local.

## Các bước CD

1. CI đạt test/contracts/build/security checks và MR/PR gate; build/push immutable image. CI/build/push thất bại chưa đổi production, không cần restart/rollback hệ thống đang tốt.
2. CD runner gọi deployer tin cậy lấy lock toàn host cho deploy/rollback/prune; lưu operation cùng active release trước đó vào journal bền vững ngoài container. MongoDB mirror chỉ phục vụ admin xem trạng thái; DB mất vẫn có local journal để khôi phục routing. Kiểm disk/image slots/config manifest/schema compatibility.
3. Pull/verify digest và kiểm mount: đường dẫn nguồn tồn tại, đúng volume marker/owner/quyền, không symlink ngoài scope, đủ disk, đọc/ghi/xóa tệp probe trong thư mục probe riêng. Không tự tạo thư mục trống rồi coi là data volume thật. Không ghi secrets/probe vào job input.
4. Start candidate API ở cổng nội bộ, chưa chuyển reverse proxy. Candidate API không nhận job production. Worker candidate ở chế độ preflight/paused, kiểm mount/DB/Redis/adapter config nhưng không consume hoặc gọi AI.
5. Kiểm readiness thật: MongoDB replica set/transaction, Redis, mount, version compatibility, API HTTP smoke và auth âm tính. HEALTHCHECK/depends_on không tự rollback; timeout đề xuất 120 giây, polling hữu hạn.
6. Pause/drain worker cũ trong giới hạn (đề xuất 90 giây), ngừng claim mới; nếu inflight chưa an toàn thì abort activation và giữ bản cũ. Với worker phải stop cưỡng bức, fencing/lease ngăn kết quả cũ commit; vẫn có nguy cơ provider tính phí, không hứa exactly-once.
7. Atomic switch proxy tới API candidate sau kiểm cấu hình; activate worker mới, xác nhận heartbeat và mount health. Ghi active release chỉ sau thành công; không chạy hai consumer release không tương thích. API cũ giữ trong cửa sổ quan sát với port không public.
8. Quan sát 180 giây đề xuất: health/mount heartbeat, HTTP lỗi, worker readiness/queue progress phù hợp tải. Worker idle không là lỗi; dùng probe không chứa dữ liệu thật. Thành công thì đánh dấu healthy/last-known-good, dừng container cũ cần thiết và kiểm retention 5 digest.

Các timeout/ngưỡng là giả thuyết POC, chưa bảo đảm zero downtime trên VPS nhỏ. Không đủ RAM cho old + candidate: dừng preflight và báo thiếu tài nguyên hoặc xin duyệt maintenance window, không âm thầm kill bản active.

## Auto rollback và rollback thủ công

```mermaid
flowchart TD
  C[CI/build/pull/config] --> P{Mount + start + readiness đạt?}
  J[CD: bấm manual rollback] --> V[Chọn digest local ≤5 + lý do + approval]
  V --> Q[CD kiểm catalog/quyền/compatibility + deploy lock]
  Q --> P
  P -->|Không, chưa activation| K[Giữ bản active; dọn candidate; CD fail]
  P -->|Có| S[Drain worker + switch API + activate worker]
  S --> H{Quan sát health/mount đạt?}
  H -->|Có| O[Healthy + retention tối đa 5 image]
  H -->|Không| R[Khôi phục last-known-good bằng digest local]
  R --> T{API/worker/proxy khỏe?}
  T -->|Có| B[CD failed + restored; ghi audit/cảnh báo]
  T -->|Không| M[Manual intervention; chặn job mới; không lặp vô hạn]
```

Lỗi mount/start/readiness trong bước candidate: giữ bản cũ, khôi phục mọi config tạm; báo deploy failed/restored hoặc unchanged, không giả thành công. Lỗi sau switch hoặc mount mất/không writable trong cửa sổ quan sát: auto rollback **một lần** về last-known-good, không tự chọn một image bất kỳ. Mount lỗi của volume dùng chung có thể làm cả hai bản lỗi; rollback image không sửa disk/permission/host, phải dừng job mới và cảnh báo manual intervention.

Rollback thủ công: người có quyền mở CD và bấm nút chạy manual rollback (GitHub Actions: Run workflow/workflow_dispatch), nhập releaseId/digest từ catalog tối đa 5 image Lens trên host và lý do; qua production approval trước thực thi. CD đọc lại catalog, chỉ nhận image local từng healthy/tương thích, kiểm expectedActiveRelease và hiển thị active/target. Không có nút hay API rollback trên platform admin. Chạy cùng lock/preflight/drain/health như deploy; không latest/arbitrary command. Mất response thì tra operationId/journal, không tạo rollback mới.

Khôi phục: stop/pause candidate worker, chặn stale writer bằng fencing, trả routing/config manifest tương thích của bản tốt, restart/activate worker cũ và kiểm readiness. Không mount volume cũ khác đường dẫn, không down migration, không restore database snapshot tự động, không xóa Redis/job để làm sạch. Admin flags hiện hành giữ nguyên nếu tương thích, không hồi sinh flag đã bị tắt vì sự cố; schema flag không hỗ trợ thì fail closed.

Journal ghi phase/active/target/digest/check outcome, không secret. Deployer crash/SSH đứt: reconcile container/proxy/digest trước tiếp tục; lock phải có ownership/liveness và recovery, không tự xóa lock đang active. Không mark release successful chỉ vì pipeline runner kết thúc.

## Phân biệt rollback server và mobile

5 image là image Docker server, không APK/AAB và không image MongoDB. Rollback backend không hạ phiên bản app đã cài từ store; duy trì API/queue/result tương thích với mobile cũ hoặc ngừng tính năng online có thông báo. Mobile migration đã chạy cũng không được tự đảo chỉ vì server rollback.

## Các ca thất bại bắt buộc

| Mã | Tình huống | Hướng xử lý |
| --- | --- | --- |
| CD-01 | CI/test/build/push fail | Production không đổi; ghi fail, không restart bản tốt |
| CD-02 | Hết slot/disk, digest sai/pull dở | Không activation; bảo vệ current/last-good; dọn chỉ Lens unprotected |
| CD-03 | Mount thiếu/sai marker/permission/read-only/symlink | Fail preflight; không auto mkdir volume rỗng; giữ/khôi phục bản cũ |
| CD-04 | Container start/HTTP/auth/readiness fail | Timeout hữu hạn; giữ bản active, dọn candidate, CD fail |
| CD-05 | Worker drain timeout/provider inflight | Abort activation hoặc runbook có duyệt; không mất job, không hứa hoàn tác phí |
| CD-06 | Switch proxy/worker activation/health fail | Auto phục hồi last-good một lần, kiểm lại API/worker/proxy |
| CD-07 | Mount lỗi chung/DB hoặc Redis mất | Rollback không chữa hạ tầng; block new jobs, giữ data, manual intervention |
| CD-08 | Image cũ không tương thích schema/queue | Chặn chọn/activation; forward fix hoặc runbook phục hồi có duyệt |
| CD-09 | CD + rollback + prune đồng thời | Lock + expectedActiveRelease, 409; không xóa image đang dùng |
| CD-10 | Deployer crash/mất response/admin API sập | Local journal + CI/runbook độc lập, reconcile trước retry |
| CD-11 | Last-good restore cũng fail/không có bản tốt đầu tiên | Không loop rollback; fail + manual intervention, local mobile vẫn dùng |
| CD-12 | Catalog drift/image giữ vượt policy | Reconcile digest thật; chặn pull/prune sai; không xóa infrastructure/volume |

## Nghiệm thu

Diễn tập thực trên môi trường thử: bad mount, unwritable volume, API/worker start fail, health sau switch fail, prune khi đủ 5, mất registry khi rollback, concurrent request, incompatible migration, deployer crash và rollback cũng fail. Đạt khi active đúng digest, app/API contracts còn dùng được, job accepted/deletion không mất hoặc hồi sinh, không hơn 5 image Lens, có journal/audit/cảnh báo. Đây là gate trước phát hành, không có pipeline chạy thật chỉ từ tài liệu này.

Nguồn: [Compose readiness](https://docs.docker.com/compose/how-tos/startup-order/), [bind mounts](https://docs.docker.com/engine/storage/bind-mounts/), [image prune](https://docs.docker.com/reference/cli/docker/image/prune/), [nút chạy workflow thủ công trên GitHub Actions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow). Logic retention, kiểm mount, journal và auto rollback là thiết kế Lens cần tự triển khai/test, không phải Docker tự cung cấp tất cả.

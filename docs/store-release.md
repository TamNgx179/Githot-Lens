# Danh sách kiểm tra phát hành và vận hành — Githot Lens

Ngày 06/10/2026 · Chưa xây dựng hoặc nộp cửa hàng. Danh sách kỹ thuật không bảo đảm được duyệt. Kiểm tra lại nguồn chính thức, bảng quản lý cửa hàng và thư viện thực tế trước nộp. Tạo tài khoản, trả phí, ký thỏa thuận, tải lên hoặc phát hành phải được chủ dự án cho phép.

## Chuẩn bị chung

- [ ] Chỉ định người chịu trách nhiệm thông tin chủ sở hữu, liên hệ, hỗ trợ, thanh toán và khóa ký.
- [ ] Chốt mã ứng dụng và kiểm quyền sử dụng tên/biểu tượng; không sao chép thương hiệu ChatGPT.
- [ ] Chốt đối tượng từ 18 tuổi và thị trường Việt Nam ban đầu theo [điều khoản Gemini](https://ai.google.dev/gemini-api/terms) và [khu vực hỗ trợ](https://ai.google.dev/gemini-api/docs/available-regions). Đánh dấu độ tuổi cửa hàng không thay điều kiện nhà cung cấp.
- [ ] Phê duyệt Gemini trả phí cho dữ liệu thật; có ngân sách, giới hạn cứng và người theo dõi. Chưa được duyệt chỉ dùng dữ liệu tổng hợp.
- [ ] Dự trù Google Play, Apple, EAS, máy chủ, cơ sở dữ liệu và AI; kiểm giá, tiền tệ và gia hạn khi đăng ký: [Google Play](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en), [Apple](https://developer.apple.com/programs/enroll/).

## Google Play

### Gói ứng dụng và quyền

- [ ] AAB phát hành đã ký, mã phiên bản tăng; tách khóa tải lên và khóa ký Google Play; sao lưu/khôi phục ngoài kho mã, không phát bản phát triển.
- [ ] Mức API đích 36 cho ứng dụng mới/cập nhật; mức Android tối thiểu để cài chọn riêng theo thiết bị. [Yêu cầu API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en).
- [ ] Kiểm đóng gói, căn chỉnh và chạy mọi thư viện riêng nền tảng trên môi trường trang bộ nhớ 16 KB; AAB xây dựng thành công chưa đủ. [Hướng dẫn 16 KB](https://developer.android.com/guide/practices/page-sizes).
- [ ] Bản thật chạy trên máy yếu: mở mới, mất mạng, đọc ảnh/PDF, xác nhận lịch, thu hồi quyền, báo cáo và xóa.
- [ ] Kiểm thêm/sửa/xóa từ Google Calendar sau khi lịch OS đã nhận; Lens cập nhật khi mở lại/vào lịch/làm mới. Thử lịch local, tắt sync, bỏ tài khoản và chỉ có quyền ghi; không quảng cáo realtime/cloud sync được Lens xác nhận.
- [ ] Nhãn thời điểm là đọc trên máy, không phải đồng bộ Google. Làm mới không ép Google sync; hướng dẫn mở Lịch/cài đặt tài khoản nếu thay đổi chưa về thiết bị.
- [ ] Ưu tiên nhắc hệ thống; nhắc riêng của Lens chỉ đối chiếu khi có thể đọc/xác minh. Nêu giới hạn nếu sửa bên ngoài khi app đóng; không nhân đôi nhắc hoặc tự tạo lại sự kiện.
- [ ] Kiểm quyền đã gộp trong bản cuối: camera/lịch/mạng/thông báo đúng mục đích; không xin toàn album, vị trí, danh bạ, định danh quảng cáo, báo thức chính xác hoặc quyền nền rộng nếu không cần.
- [ ] Điền biểu mẫu quyền theo yêu cầu thực tế của bảng quản lý, không mặc định mọi quyền lịch cần biểu mẫu đặc biệt.
- [ ] Quyền thông báo Android 13+ và giới hạn nhắc việc; không xin báo thức chính xác mặc định.
- [ ] Kiểm quy tắc sao lưu DB/tệp/thông tin xác thực; mã hóa SQLite bổ sung nếu có phải kiểm tương thích riêng.
- [ ] Xác thực Play Integrity tại máy chủ, đúng mã/chữ ký ứng dụng, nội dung và thời hạn; thử bản cài từ Google Play, không chỉ cài trực tiếp.

### Chính sách và thông tin xét duyệt

- [ ] Trang chính sách quyền riêng tư công khai qua HTTPS, không đăng nhập, có liên kết trong ứng dụng; mô tả đúng dữ liệu/AI/mục đích/thời hạn lưu/xóa/liên hệ.
- [ ] Khai báo an toàn dữ liệu xét cả SDK, máy chủ và Gemini; không chọn “không thu thập” chỉ vì SQLite trên máy. [Khai báo dữ liệu](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).
- [ ] Báo cáo nội dung nguy hại ngay trong ứng dụng, có nơi tiếp nhận và người xử lý thật. [Chính sách nội dung AI](https://support.google.com/googleplay/android-developer/answer/13985936?hl=en).
- [ ] Hoàn tất đối tượng, phân loại nội dung, khai báo không quảng cáo và hướng dẫn truy cập; không quảng bá tư vấn chuyên môn. [Chuẩn bị xét duyệt](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en).
- [ ] Hướng dẫn người duyệt: cài → điều kiện tuổi → đồng ý AI → ảnh mẫu → bản nháp → xác nhận. Không bắt dùng lịch Google cá nhân; giải thích xác thực, khu vực và hạn mức.
- [ ] Mô tả tích hợp lịch hệ điều hành, Google OAuth chỉ đăng nhập, không OAuth Calendar/backend sync. BullMQ consumer chỉ cho tài liệu dài có consent, không webhook/Google Calendar token hoặc ghi lịch server; khai báo quyền lịch native theo hành vi thực tế.
- [ ] Bản đầu không thanh toán/quảng cáo; bổ sung sau cần nghiên cứu chính sách riêng, không ẩn rồi bật sau duyệt.

### Kiểm thử và phát hành

- [ ] Thử nội bộ trước, sau đó đợt giới hạn đúng loại tài khoản. Thử nội bộ không thay kiểm thử giới hạn.
- [ ] Tài khoản cá nhân thuộc diện tạo sau 13/11/2023: ít nhất 12 người tham gia liên tục 14 ngày trước xin quyền phát hành; lưu bằng chứng và phản hồi. [Yêu cầu kiểm thử](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en).
- [ ] Bắt đầu tuần 4–5; đủ 14 ngày không tự động được cấp quyền chính thức.
- [ ] Chuẩn bị tên, mô tả, biểu tượng, ảnh giới thiệu, ảnh điện thoại, liên hệ và quyền riêng tư; dùng chức năng thật/dữ liệu mẫu, kiểm kích thước biểu mẫu hiện tại.
- [ ] Xử lý báo cáo trước phát hành, lỗi dừng ứng dụng, không phản hồi và tương thích; máy chủ/hạn mức đủ cho người thử và người duyệt.
- [ ] Phân biệt tải lên, đã nộp, đã duyệt và đã phát hành. EAS Submit không thay việc cấu hình hoặc duyệt. [Hướng dẫn nộp](https://docs.expo.dev/deploy/submit-to-app-stores/).

## ứng dụng Store — chỉ khi đủ điều kiện iOS

- [ ] iPhone thật, tài khoản, quyền ký/cấu hình phân phối. EAS xây dựng từ Windows được nhưng không thay thử trên thiết bị.
- [ ] Xcode 26+/SDK iOS 26+ khi tải lên theo yêu cầu hiện tại; mức iOS tối thiểu để cài là lựa chọn riêng. [Yêu cầu Apple](https://developer.apple.com/news/upcoming-requirements/).
- [ ] Quyền EventKit đọc/ghi/chỉ ghi và thông báo mục đích đúng phiên bản; không xin đọc đầy đủ nếu chỉ tạo lịch.
- [ ] ứng dụng Attest kiểm chữ ký, khóa, bộ đếm và yêu cầu lặp tại máy chủ; tách môi trường phát triển/phát hành, xác thực lỗi chỉ khóa AI trực tuyến.
- [ ] Chính sách quyền riêng tư, khai báo dữ liệu và sự đồng ý rõ trước chia sẻ với AI bên thứ ba. [Hướng dẫn duyệt](https://developer.apple.com/app-store/review/guidelines/), [khai báo quyền riêng tư](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/).
- [ ] Kiểm bản kê quyền riêng tư SDK, lý do API và chữ ký SDK theo thư viện thật; không giả Expo xử lý hết. [Yêu cầu SDK](https://developer.apple.com/support/third-party-SDK-requirements/).
- [ ] Có tài khoản Lens/Google login: kiểm Guideline 4.8, Sign in with Apple hoặc ngoại lệ hợp lệ trước nộp iOS; có in-app account deletion, không chỉ logout/xóa local.
- [ ] TestFlight, duyệt người thử bên ngoài khi áp dụng, kiểm tính năng iOS, ghi chú, hỗ trợ, ảnh và biểu mẫu tuổi hiện hành.
- [ ] Thể hiện chức năng di động thực: đọc ảnh, lịch, thiết bị và mất mạng; không chỉ bọc trang web.
- [ ] Phạm vi thị trường và thỏa thuận theo bảng quản lý; nếu mở châu Âu kiểm khai báo chủ thể phù hợp. Không tự phân phối toàn cầu.

## Bản đồ dữ liệu để khai báo

Đây là thiết kế, chưa phải biểu mẫu đã hoàn tất. Sau khi có thư viện thực tế phải kiểm dữ liệu truyền đi; định nghĩa thu thập/chia sẻ/xử lý tạm cần xét từng trường hợp.

| Dữ liệu | Trên máy | Ra khỏi máy khi nào | Lưu và xóa dự kiến |
| --- | --- | --- | --- |
| Hội thoại/chữ đã trích | SQLite | Đồng ý gửi → máy chủ → Gemini | Local đến khi xóa; chat thường không lưu server; văn bản job cloud theo TTL riêng, AI theo điều khoản |
| Ảnh/PDF gốc/job input | Thư mục riêng | Chọn cloud và đồng ý đúng toàn tệp/subset | Volume tệp riêng; upload dở 15 phút; input/checkpoint dọn khi terminal và ≤24 giờ từ nhận |
| JobId/clientRequestId/state/consent | SQLite + MongoDB; Redis chỉ tham chiếu | Tạo/upload/submit/status/result/cancel/delete | Metadata tối thiểu/tombstone ≤30 ngày, không raw content; owner kiểm từng route |
| Result tóm tắt/bản nháp | Volume tệp riêng → SQLite khi tải | App lấy kết quả đã tiếp nhận sau mở lại | Server 24 giờ sau succeeded và ≤48 giờ từ accepted; local đến khi xóa; không tự ghi lịch |
| Yêu cầu xóa cloud đang chờ | Deletion outbox tối thiểu/SecureStore | Foreground + online gửi trước job mới | Giữ đến xác nhận/hết hạn, không giữ nội dung; offline không báo đã xóa server |
| Khoảng bận trong lịch | Lịch hệ thống/bộ nhớ | Câu hỏi liên quan và đồng ý | Không lưu lịch trên máy chủ |
| Tiêu đề/địa điểm/ghi chú | Lịch/bản nháp | Chỉ trường người dùng chọn hoặc nhập | Không quét toàn bộ lịch |
| Sự kiện/dấu thao tác | Lịch/nhật ký trên máy | Hệ điều hành đồng bộ tài khoản nếu cấu hình | Xóa Lens không xóa sự kiện; quản lý qua ứng dụng Lịch |
| Định danh/khóa xác thực | SecureStore/mã nền tảng | Máy chủ và dịch vụ xác thực hệ điều hành | Theo vòng đời hoạt động; đề xuất hết hạn sau 90 ngày không hoạt động |
| Địa chỉ mạng/thông tin kỹ thuật/mức dùng | Máy chủ | Kết nối bình thường | Nhật ký 30 ngày; yêu cầu kiểm chứng ngắn hạn 120 giây |
| Đoạn trả lời báo cáo | Chờ trên máy → máy chủ | Người dùng đồng ý báo cáo | 30 ngày, mã yêu cầu xóa; không toàn bộ hội thoại |
| Bộ nhớ/pin/nhiệt/mạng | Quyết định trên máy | Không mặc định gửi cấu hình phần cứng | Đo kiểm bằng dữ liệu mẫu |
| Thông tin lỗi ứng dụng | Theo SDK được chọn | Nếu thêm SDK phải cập nhật khai báo | Loại nội dung/khóa/ảnh nhạy cảm, công bố thời hạn thực |

Không quảng cáo hoặc theo dõi hành vi mặc định. Đọc chữ trên máy không chứng minh SDK không có kết nối kỹ thuật: kiểm tài liệu và mạng. Định danh bản cài ẩn danh không tự động được coi là dữ liệu không liên kết.

### Các màn hình xin sự đồng ý

1. AI: nhà cung cấp, đơn vị vận hành, nội dung, mục đích, thời hạn lưu, tuổi; nút đồng ý hoặc chỉ dùng trên máy, không đánh dấu sẵn.
2. Cloud tài liệu: xem nội dung/tệp/trang/dung lượng/mạng, nhà vận hành + Gemini, mục đích và TTL; chọn/từ chối riêng. Nếu upload toàn PDF phải nói toàn tệp, không giả chỉ vài trang. Nêu sau 202 worker có thể chạy khi app đóng; trước đó upload dở không bảo đảm. Đổi dữ liệu/nhà cung cấp cần hỏi lại.
3. Đọc lịch: quyền OS khác đồng ý gửi AI; bận/rảnh mặc định, tiêu đề/ghi chú tự chọn.
4. Báo cáo: xem đoạn trả lời, lý do và che dữ liệu trước gửi; có mã sau xác nhận tiếp nhận.
5. Hủy/xóa: phân biệt local, chờ gửi lệnh cloud, cancel_requested, đang dọn, đã dọn và hết hạn. Dữ liệu server có thể còn xử lý khi app offline; lịch OS và nội dung đã gửi provider không tự thu hồi. Gỡ/cài lại mất quyền/tham chiếu cũ, server dọn theo TTL.

Lưu phiên bản/thời điểm/phạm vi đồng ý; thu hồi làm yêu cầu chờ mất hiệu lực. Không quảng cáo AI hoàn toàn không mạng, mã hóa đầu cuối hoặc đã đồng bộ Google khi chưa có bằng chứng.

## Vận hành và hỗ trợ

### Cổng phát hành cho cloud job

- [ ] API và worker là hai process/container, không đăng ký processor ở API root; giới hạn CPU/RAM/concurrency, health/heartbeat/restart/graceful shutdown và deadline được kiểm thật.
- [ ] Test upload dở, mất response create/submit, đóng app sau 202, tải result lặp, hủy/xóa/revoke offline và output muộn; không chỉ mock API.
- [ ] Mọi route job kiểm owner userId/session; proof/auth/credential không đưa vào queue. JobId không là mật khẩu; status/result không qua cache công khai.
- [ ] MongoDB job/outbox/lease/tombstone đã migration/backup metadata; Redis AOF/noeviction/private network và volume tệp riêng có quyền filesystem; không public dashboard/Redis/DB/thư mục tệp.
- [ ] Input/checkpoint/result/provider file có hạn truy cập/dọn; cleanup/reconciliation hoạt động khi Redis ngừng và cảnh báo backlog; kiểm tệp mồ côi/upload dở nếu có. Không backup raw nội dung tạm dài hạn.
- [ ] DB commit ↔ enqueue crash, stalled/worker restart, expired, quota/budget và duplicate được kiểm. Không quảng cáo bảo đảm thành công/exactly-once hoặc luôn chạy khi VPS ngừng.
- [ ] Đường dẫn tệp nội bộ, tên tệp, raw provider errors, payload/result không lọt vào queue/log/crash SDK/ảnh dashboard. Metrics chỉ metadata giả danh và thời gian/lượng dùng.
- [ ] Policy/Data safety/App Privacy phản ánh **lưu cloud tạm để lấy kết quả sau**, không mô tả mọi xử lý là chỉ trên máy hoặc chỉ forwarding không lưu. Xét phân loại dữ liệu theo hành vi/SDK/storage/provider thực tế, không mặc định miễn khai báo vì TTL ngắn.
- [ ] Nút xóa job và xóa tất cả có biên nhận/trạng thái offline, credential tối thiểu đến hoàn tất; chỉ báo đã xóa server sau kiểm. Có account: xóa user/profile/identity/session/cloud qua receipt, không chỉ dữ liệu bản cài.
- [ ] Hướng dẫn người duyệt có PDF/text tổng hợp, jobId sau tiếp nhận, đóng/mở app và trạng thái result/expiry; không bắt upload tài liệu cá nhân. Kết quả calendar-drafts vẫn xác nhận native.
- [ ] Budget tính upload/storage/Redis/MongoDB/worker và AI retry/chunk; có tắt tiếp nhận cloud mới mà không phá status/delete/cleanup hoặc chat/local.
- [ ] Độ trễ upload/chờ/chạy/tải hiển thị riêng; UI không hiển thị queued nếu accepted đang chờ publish, không tạo progress/ETA giả. Không thêm quyền nền rộng để giữ app sống.

Các TTL theo [spec](product-spec.md); đây là thiết kế cần kiểm, không biên nhận đã dọn dữ liệu hay cấu hình cửa hàng đã khai xong.

- Mục báo cáo luôn mở dù AI hết hạn mức/xác thực lỗi; có trạng thái chờ, chống lạm dụng riêng và nơi tiếp nhận.
- Người vận hành xem báo cáo hàng ngày trong thử/phát hành. Mục tiêu phản hồi ≤48 giờ là cam kết nội bộ cần người chịu trách nhiệm, chưa phải kết quả đã thực hiện.
- Mẫu nội dung nguy hại → sửa bộ lọc và kiểm lại; có nút ngừng AI khi khẩn cấp mà vẫn giữ chức năng trên máy.
- Theo dõi trạng thái, thời gian, mức dùng, chi phí, lỗi xác thực, cơ sở dữ liệu và số báo cáo; không ghi nội dung cá nhân.
- Dọn dữ liệu theo thời hạn phải chạy và kiểm thật; bản sao lưu có thời hạn/cấp quyền rõ, không hứa xóa vật lý tức thì.
- Khóa ký, khóa AI và quản trị ngoài kho mã, quyền tối thiểu, có thay/thu hồi/khôi phục.
- Hội thoại mất sau gỡ/xóa cần công bố; khôi phục trực tuyến là phạm vi mới.

## Chặn phát hành, bị từ chối và phục hồi

Không phát hành chính thức nếu còn: ghi lịch chưa xác nhận, gửi/lưu job chưa đồng ý, đọc job sai owner, bỏ qua xác thực, lộ khóa/nội dung, storage public, chi phí vô hạn, deletion/TTL sai hoặc dữ liệu hồi sinh, báo cáo giả hay lỗi nền tảng nghiêm trọng. Cloud chưa an toàn phải dừng tiếp nhận mới và dọn job đã nhận; không chỉ ẩn nút trên UI.

Bị từ chối: đọc đúng lý do, tái hiện trên bản nộp, sửa tối thiểu, cập nhật khai báo nếu luồng dữ liệu đổi, kiểm lại và nộp phiên bản mới. Không che chức năng từ xa để qua duyệt. Duyệt chậm thì ghi đúng trạng thái và bàn giao bản thử/bằng chứng.

Bản mới lỗi: dừng phân phối theo quyền, ngừng AI nếu cần, giữ tính năng cục bộ và phát bản sửa. Không bảo đảm hạ phiên bản ứng dụng. Cập nhật từ xa chỉ mã/tài nguyên tương thích, không thay quyền hoặc mã nền tảng; thử ở môi trường riêng trước.

## Bằng chứng bàn giao

Phiên bản mã/thư viện/bản xây dựng/dấu kiểm AAB và thông tin ký không chứa khóa; quyền/16 KB/thiết bị; kết quả thử và dữ liệu truyền đã ẩn thông tin; chính sách/biểu mẫu/ảnh cửa hàng; thời gian người thử tham gia; trạng thái duyệt; số liệu lỗi và hướng dẫn ngân sách/hỗ trợ/phục hồi.

Các bằng chứng phát hành chưa tồn tại ở thời điểm viết tài liệu.

### Cổng nghiệm thu MongoDB và volume riêng

- [ ] MongoDB replica set đã POC transaction job/outbox/quota; không public cổng DB, có auth và kiểm restore metadata. Một node trên cùng VPS không là HA.
- [ ] API/worker mount volume riêng đúng quyền; không phục vụ bằng static URL, không cho client chọn path; kiểm path traversal/symlink, disk full, orphan và crash giữa ghi tệp/commit DB.
- [ ] TTL metadata không xóa trước biên nhận cleanup; API chặn expired ngay, worker dọn tệp trên volume và provider file. MongoDB TTL không được dùng thay cleanup filesystem.
- [ ] Policy phản ánh file cloud tạm trên VPS dù không dùng object storage; không backup raw content dài hạn, có cảnh báo dung lượng và shared-host failure.

## Gate admin, DB và CD trước phát hành

Chi tiết: [admin](product-spec.md#platform-admin-va-feature-flag), [DB](database-design.md), [rollback](product-spec.md#cd-va-rollback-tren-vps), [MR/PR](../CONTRIBUTING.md).

- [ ] Admin MFA/session/RBAC/CSRF/rate limit đủ; không login mặc định/raw file-chat trong UI/metrics/audit hoặc Docker socket/root trên API.
- [ ] Flags revision/audit/idempotency/freshness đạt; stale fail closed, không bypass consent/auth/native confirm/TTL hoặc che chức năng với reviewer store.
- [ ] Privacy policy có admin identity/session/audit và thời hạn riêng; khai báo dữ liệu cả user mobile lẫn admin.
- [ ] MongoDB replica set/transaction/index và SQLite migration đạt; restore không hồi sinh tombstone/content; không object storage.
- [ ] ≤5 digest Lens trên host gồm active/last-good/candidate; target local healthy/compatible; không prune infra/volume/toàn host.
- [ ] Mount marker/quyền/probe/start/readiness/heartbeat test thật; fail trước switch giữ active, fail sau switch restore một lần và kiểm lại health.
- [ ] Drain/fencing và schema/queue/result/flag compatibility đạt; không auto down migration/restore DB/Redis/volume.
- [ ] Nút/manual job rollback trên CD chọn ≤5 image allowlist với quyền/phê duyệt riêng; không nút/API rollback trên admin. Deployer lock/journal/recovery đạt, admin sập vẫn dùng CD/runbook, restore fail có manual intervention.
- [ ] CONTRIBUTING/template/review/check/protection có bằng chứng hoặc ghi rõ chưa enforce, không chỉ có file template là đạt.
- [ ] Mobile/store phát bản sửa riêng; Docker rollback không hạ AAB/app đã cài.

## Gate auth/account/OAuth mới

- [ ] In-app account deletion và web resource yêu cầu xóa cho Play, link store/policy đúng; account data retention/deletion exceptions minh bạch.
- [ ] Email/profile/userId/session và OAuth identity bổ sung Data safety/App Privacy; không dùng khai báo không account cũ.
- [ ] Google login development build/SHA/client/audience/issuer/expiry/cancel/replay đã test thật; không Calendar/Gmail/Drive scope.
- [ ] Password reset/verify email delivery/refresh rotation/revoke/RBAC/cross-user local isolation được kiểm; có review access instructions an toàn.
- [ ] iOS Sign in with Apple/ngoại lệ Guideline 4.8 được đánh giá và implementation/test trước nộp; chưa có thì iOS chưa release-ready.
- [ ] Test Auth API/MongoDB đã chạy không thay bằng chứng native/Google-SMTP thật/UI/xóa dữ liệu toàn sản phẩm; readiness auth-api không là store-ready.

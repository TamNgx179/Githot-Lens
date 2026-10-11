# Đặc tả yêu cầu — Githot Lens

## 1. Mục tiêu (Objective)

Xây dựng trợ lý AI Android giúp hỏi đáp, đọc ảnh/tài liệu và chuyển nội dung thành bản nháp lịch có xác nhận. Ưu tiên dữ liệu trên máy, thích nghi thiết bị yếu và có phương án khi mất mạng. Đồ án 8 tuần thể hiện UI mobile, lưu trữ, API, quyền hệ điều hành, xử lý bất đồng bộ và kiểm thử thiết bị.

Đây là yêu cầu nghiệm thu, không phải tuyên bố mọi tính năng đã hoàn thành. Kiến trúc, nghiên cứu, tiến độ và phát hành nằm trong tài liệu riêng.

## 2. Ràng buộc (Constraints)

- Chỉ Android/Google Play, không iOS/App Store; 8 tuần, 3 người kỹ thuật; Nam hỗ trợ tài liệu/báo cáo cuối kỳ.
- React Native/Expo và NestJS; SQLite lưu lịch sử/bản nháp local, MongoDB lưu tài khoản/trạng thái server, Redis/BullMQ cho job dài. Không object storage; nội dung job lưu tạm trong volume riêng trên VPS.
- Lịch hệ điều hành là nguồn chuẩn. Google đồng bộ qua tài khoản trên điện thoại; không Google Calendar REST/webhook hoặc sync worker server.
- Duy nhất 1 worker consumer toàn deployment, tách process/container và giới hạn tài nguyên khỏi API; concurrency: 5, tối đa 5 job active. Không consumer trong API hoặc worker thứ hai khi deploy.
- Local: tối đa 3 tệp/tin nhắn, 10 MiB/tệp, PDF 50 trang. Máy yếu giảm trang/ảnh; pin <20% tiết kiệm, nhiệt nguy hiểm dừng. Ngưỡng phải xác nhận bằng đo thực tế.
- Thích nghi dùng Android version/API level, app version/build, khả năng native, RAM, pin/sạc/tiết kiệm, thermal status, dung lượng, mạng và vòng đời. Thiếu chỉ số dùng chế độ tiết kiệm; không suy RAM trống từ tổng RAM, không bịa nhiệt độ °C và không gửi cấu hình máy cho AI.
- Chat: 1 yêu cầu đồng thời/bản cài, 10/phút, 50/ngày; tối đa 12.000 ký tự/2 MiB; phản hồi đầu 30 giây, tổng 90 giây, stream ngừng 20 giây báo gián đoạn.
- Cloud: 1 tệp/job ≤10 MiB/PDF ≤50 trang hoặc text ≤50.000 ký tự/2 MiB; 1 job chưa kết thúc/bản cài, 5 job mới/ngày. Upload/deadline job 15 phút; provider ≤90 giây/lần, tổng ≤3 lần thực thi trong ngân sách; kết quả ≤1 MiB/5 bản nháp.
- RAG bản đầu: một tài liệu đã chọn/đồng ý gửi, text ≤50.000 ký tự, ≤100 đoạn và tối đa 5 đoạn truy xuất/câu hỏi; embedding và trả lời cùng chịu quota/budget. Dữ liệu dẫn xuất theo TTL input, không thêm vector DB riêng trong MVP.
- Input/trung gian xóa khi kết thúc, hạn cứng 24 giờ; kết quả 24 giờ sau thành công, không quá 48 giờ từ accepted; metadata tối thiểu ≤30 ngày. Hết hạn chặn truy cập dù cleanup chưa chạy.
- Khóa AI/SMTP/FCM chỉ server; access token mobile trong memory, refresh trong SecureStore. Không log token/tài liệu/lịch riêng tư.
- Phát hành cần AAB ký, policy công khai, khai báo dữ liệu/quyền, báo cáo AI và xóa tài khoản đầy đủ. Test mock không thay bằng chứng thiết bị/provider thật.

## 3. Phạm vi (Scope in/out)

### Trong phạm vi

- Email/password, Google native sign-in; đăng ký cấp phiên ngay, quên/reset/đổi mật khẩu, refresh, đăng xuất, role và xóa tài khoản.
- Intro Lottie; giao diện cam đồng nhất; tab Chat/Tài liệu/Lịch/Profile; Light/Dark và EN/VN.
- Edit profile riêng: avatar, tên hiển thị, số điện thoại, địa chỉ; email chỉ đọc. Change password ở Profile, không dành cho Google OAuth.
- Chat streaming, lịch sử local, dừng/thử lại/sao chép và báo cáo câu trả lời.
- Camera/picker, PDF/TXT/MD; OCR tiếng Việt, trích/xem/sửa chữ và thích nghi cấu hình thiết bị.
- RAG hỏi đáp trên tài liệu đã chọn: chia đoạn, embedding/truy xuất và trích nguồn mở đúng trang/đoạn; không đủ nguồn thì nói rõ.
- Đọc lịch được cấp quyền, đề xuất bản nháp, xác nhận từng sự kiện rồi ghi native; nhắc theo quyền.
- Offline: lịch sử, xử lý local/lịch thủ công; AI chờ gửi khi foreground và có mạng.
- Job tài liệu cloud có consent riêng, tiếp nhận bền vững, trạng thái/hủy/xóa và lấy kết quả sau khi mở lại.
- Push FCM tùy chọn; foreground refetch vẫn dùng khi push không đến.
- Admin nội bộ: RBAC/MFA, boolean flags, metrics/audit/release chỉ đọc. CD manual/auto rollback và tối đa 5 image Lens.

### Ngoài phạm vi

- Google Calendar API/OAuth đồng bộ trực tiếp; sửa/xóa sự kiện và lịch lặp trong bản đầu.
- Chợ plugin/mã tải động, chạy code/URL tùy ý, web search, tạo ảnh/video, thanh toán/quảng cáo hoặc LLM local.
- Sao lưu/đồng bộ hội thoại nhiều máy, kho RAG nhiều tài liệu/chỉ mục dài hạn và vector DB riêng.
- Bảo đảm upload tiếp khi app đóng hoặc mobile chạy nền vô hạn.
- DOCX/voice/widget/share extension chỉ mở rộng khi lõi đã nghiệm thu và còn thời gian.
- Tự ghi lịch, cam kết AI luôn đúng, Google sync tức thì hoặc thông báo đúng giây.

## 4. Quy tắc nghiệp vụ (Business rules)

| Mã | Quy tắc |
| --- | --- |
| BR-01 | Người dùng khởi tạo; AI chỉ đề xuất. Tài liệu/tool output không được bỏ qua quyền, consent hoặc xác nhận. |
| BR-02 | Email chuẩn hóa/duy nhất; đăng ký hợp lệ cấp phiên ngay, không gửi mail xác minh. Không chuyển đăng nhập sang username. |
| BR-03 | Google chỉ identity, không Calendar scope; BE kiểm token/nonce, challenge single-use. Không tự gộp account trùng email. |
| BR-04 | Change password chỉ khi có password và không có Google identity; BE 403 với Google OAuth, kể cả account cũ có password. Đổi/reset thu hồi phiên và đăng nhập lại. |
| BR-05 | Forgot phản hồi chung, gửi tới email account đủ điều kiện; reset link 15 phút/single-use. GET không consume token. |
| BR-06 | API kiểm session/owner/role; đăng ký không cấp admin. Logout/switch user vô hiệu callback/queue cũ, không rò dữ liệu. |
| BR-07 | Profile không sửa email/role; tên ≤80, phone ≤24, địa chỉ ≤240 ký tự. Avatar JPEG ≤256×256/128 KiB, bỏ EXIF/GPS, thumbnail MongoDB; không gửi PII này cho AI. |
| BR-08 | Lưu nội dung/request ID trước gửi; chống double-submit. Chat chỉ retry tối đa 2 lần trước dữ liệu đầu, không tự retry stream partial. |
| BR-09 | Cloud cần consent đúng nội dung/trang/tệp, không tự upload khi OCR lỗi/máy yếu. Gửi cả PDF dù chỉ chọn vài trang phải xin consent toàn tệp hoặc chặn. |
| BR-10 | Chỉ accepted sau input hợp lệ và job/outbox commit bền vững. JobId/uploading chưa nghĩa đã nhận việc; mất response tra request ID cũ. |
| BR-11 | Đóng app sau accepted không hủy job. Worker xử lý/retry/đối soát/cleanup hữu hạn, API không xử lý thay khi worker sập. |
| BR-12 | Một consumer, ≤5 active; dư ở queue. Lease/generation chặn stale result; không hứa provider xử lý/tính phí exactly-once. |
| BR-13 | Cancel best-effort; delete/revoke chặn kết quả muộn. Offline hiện chờ gửi xóa; chỉ báo xóa server khi đã xác nhận cleanup. |
| BR-14 | Kết quả kiểm schema/owner/consent/generation và dedup trước import. Lịch chỉ là draft, worker không đọc/ghi lịch điện thoại. |
| BR-15 | Đọc lịch cần quyền, khoảng ≤31 ngày/≤100 kết quả; mặc định chỉ gửi thời gian bận, không title/note. Lỗi đọc không coi là lịch trống. |
| BR-16 | Draft có tiêu đề, thời gian/múi giờ, lịch đích/nhắc; ngày mơ hồ hỏi lại, kết thúc sau bắt đầu; trùng/quá khứ cảnh báo. Xác nhận từng sự kiện và đúng phiên bản. |
| BR-17 | Chỉ báo lưu khi native xác nhận; ghi chưa rõ phải đối chiếu, không tạo lại mù. Một sự kiện lỗi không xóa sự kiện khác thành công. |
| BR-18 | Đọc lại khi mở/foreground/vào lịch/làm mới và trước bận-rảnh/xác nhận. Google thay đổi chỉ hiện sau OS sync; không tự sửa draft cũ. |
| BR-19 | Một cơ chế nhắc/sự kiện; thiếu notification không làm mất lịch. Push chỉ metadata, không PII/AI content; lấy kết quả vẫn kiểm owner. |
| BR-20 | Push token gắn session, ≤5 thiết bị/user; logout/reset/delete không gửi phiên cũ. Push lỗi không đổi job completed thành failed. |
| BR-21 | Xóa local/account không xóa lịch OS. Account deletion cần xác nhận danh tính, revoke và dọn dữ liệu app; chưa xong hiện pending. |
| BR-22 | Flag boolean/allowlist, revision/lý do/audit; không bypass auth/owner/consent/TTL/native confirm. Stale fail closed online, không chặn local. |
| BR-23 | Rollback chỉ manual job trên CD, không nút/API admin. ≤5 digest Lens, bảo vệ active/bản tốt/target; không prune hạ tầng/volume. |
| BR-24 | CD lỗi trước switch giữ active; lỗi sau switch auto restore bản tốt một lần. Chặn version không tương thích, không down migration/xóa DB/queue. |
| BR-25 | Markdown không chạy HTML/code/tải ảnh remote; link do user mở. Report AI có preview/consent, không gửi cả hội thoại. |
| BR-26 | RAG chỉ truy xuất tài liệu thuộc owner/phiên bản/consent còn hiệu lực; nguồn phải thuộc đoạn đã truy xuất. Không đủ nguồn báo thiếu dữ liệu; chỉ đổi sang chat thường khi user chọn. Tài liệu không được ra lệnh cho tool. |
| BR-27 | Xóa/hết hạn tài liệu vô hiệu chunk/embedding/cache và job liên quan; chặn đọc ngay, dọn vật lý có biên nhận. Index dài chạy trên worker singleton hiện có; retry không tạo bản chỉ mục trùng. |

## 5. Tình huống biên (Edge cases)

| Mã | Tình huống | Xử lý |
| --- | --- | --- |
| E-01 | Email trùng/register đồng thời/session lỗi | Unique/transaction; 409 hoặc rollback, không ghi đè password. |
| E-02 | Login sai/brute force/expiry/refresh replay | Lỗi chung/rate limit; single-flight refresh, revoke/re-login, không retry vô hạn. |
| E-03 | Google cancel/offline/client/SHA-1/SDK/Play Services sai | Không session giả; bắt đầu lại hoặc dùng email. |
| E-04 | Token/nonce/challenge sai/replay/email conflict | BE từ chối; challenge mới hoặc xử lý conflict, không auto link. |
| E-05 | Google gọi change-password/FE thiếu eligibility | Không hiện nút; BE 403, không tạo password qua proof Google. |
| E-06 | SMTP thiếu/lỗi/mail chậm/link hết hạn/replay | Response chung không hứa delivered; xin link mới có rate limit. |
| E-07 | SecureStore lỗi/logout/switch giữa response | Không công bố phiên chưa lưu; bỏ response cũ, revoke best-effort/re-login. |
| E-08 | Xóa tài khoản Google: hủy chọn/sai identity/proof hết hạn/mất mạng | Chỉ DELETE sau proof mới đúng owner; không xóa/logout khi hủy hoặc lỗi. Chặn store release đến khi nghiệm thu in-app và web deletion. |
| E-09 | Profile/avatar lỗi/hủy picker/mất mạng/response | Giữ draft, không saved giả; đọc lại trước gửi lặp, hỏi khi rời draft. |
| E-10 | Quyền denied/revoked | Không vượt quyền; picker/thủ công/Settings, giữ local dùng được. |
| E-11 | Tệp giả/rỗng/quá lớn/thứ tư/PDF khóa-hỏng-vượt trang | Reject/chọn ít trang/bản khác, không tự upload né giới hạn. |
| E-12 | OCR rỗng/mờ/sai/ảnh xoay/PDF quét/native thiếu | Chuẩn hóa trong giới hạn; sửa/chụp lại, không tự đoán ngày. |
| E-13 | RAM/disk thiếu/pin thấp/nhiệt cao/thiếu thông tin máy | Giảm tải/dừng/giữ tiến độ; default tiết kiệm, không mất bản gốc. |
| E-14 | App đóng giữa OCR/upload/kết quả sau cancel | Không hứa chạy nền; mở lại tiếp tục/tra trạng thái, bỏ kết quả cũ. |
| E-15 | Network/captive portal/stream cắt | Timeout hữu hạn, giữ input/báo partial; không chạy tool từ mảnh thiếu. |
| E-16 | AI 429/5xx/timeout/quota/budget/safety | Retry hữu hạn lỗi tạm, permanent/safety không retry; local/thủ công, không tự đổi provider. |
| E-17 | Injection/tool lạ-lặp/schema sai | Allowlist/schema, ≤3 vòng đọc/5 đề xuất; chặn thao tác. |
| E-18 | Ngày mơ hồ/DST/cả ngày/giờ sai/trùng/quá khứ | Hỏi lại/chặn/cảnh báo; user sửa/xác nhận, không tự ghi. |
| E-19 | Không lịch ghi/quyền chỉ ghi/lịch đích đổi | Kiểm lại quyền/chọn lịch/biểu mẫu hệ thống; không bận-rảnh giả. |
| E-20 | Double confirm/draft đổi/đóng sau ghi | Journal/version, đối chiếu khi chưa rõ; không tạo lại mù. |
| E-21 | Google sync chậm-tắt/sửa-xóa ngoài Lens | Đọc sau OS sync, báo freshness; đối chiếu nhắc riêng, không tạo lại sự kiện. |
| E-22 | Upload dở/checksum-path sai/disk đầy | Không accepted/enqueue; dọn tạm, chặn traversal/symlink, không public volume. |
| E-23 | DB commit lỗi/Redis mất/publish response mất | Không 202 trước commit; outbox/reconcile/idempotency, không queued giả. |
| E-24 | Worker crash/instance thứ hai/deploy giao nhau | Singleton/lease/fencing, phục hồi hữu hạn; không hai consumer hoặc >5 active. |
| E-25 | Queue lâu/provider nhận rồi timeout/commit result lỗi | Deadline/budget; không succeeded trước lưu, không hứa phí exactly-once. |
| E-26 | Cancel/delete/revoke race success hoặc offline | State/generation xác định thứ tự; pending/tombstone, không hồi sinh dữ liệu. |
| E-27 | Job khác owner/result expired-thiếu/import SQLite lỗi | Owner check/410; không AI rerun tự động; import một lần, thử tải trong TTL. |
| E-28 | Push denied/invalid/force-stop/mất-trùng/đổi user | Không bật giả; dọn binding, foreground refetch, không PII user cũ/ghi lịch qua push. |
| E-29 | Flag conflict/audit DB lỗi/cache stale | 409/tải lại; không saved giả; fail closed online, giữ local/status/delete theo quyền. |
| E-30 | CD mount/start/health lỗi/disk-slot đầy/rollback fail | Giữ/restore bản tốt một lần; lock/journal, giữ data; manual intervention nếu hạ tầng lỗi. |
| E-31 | Migration lỗi/version không tương thích/reinstall | Không tự xóa history để sửa; chặn release; reinstall không hứa history restore. |
| E-32 | Màn nhỏ/keyboard/font lớn/dark/VN/Reduce Motion | Cuộn/safe-area/contrast/accessibility, bỏ motion khi cần, không mất thao tác. |
| E-33 | Trích chữ rỗng/index lỗi/embedding sai phiên bản/quota hết | Không báo ready giả; retry hữu hạn hoặc sửa input, vẫn cho đọc local; không tự gửi toàn tệp. |
| E-34 | Không tìm nguồn/citation bịa/nguồn không liên quan | Kiểm citation ID/trang theo tập truy xuất; báo thiếu nguồn, không cam kết AI đúng chỉ vì có citation. |
| E-35 | Đổi tài liệu/xóa/TTL/logout khi index hoặc trả lời đang chạy | Owner/version/generation/tombstone chặn kết quả cũ và truy xuất chéo; dọn chunk/vector/cache. |

## 6. Tiêu chí nghiệm thu (Acceptance criteria)

| Mã | Điều kiện đạt |
| --- | --- |
| AC-01 | Android build chạy; auth email/Google/register/reset/replay/refresh/logout/owner/RBAC có test thành công và âm tính. |
| AC-02 | Profile lưu/đọc lại avatar/thông tin; Edit riêng; password chỉ trên Profile account đủ điều kiện, Google bị chặn UI/BE; từng field có mắt độc lập. |
| AC-03 | Light/Dark và EN/VN giữ khi mở lại; intro fallback, keyboard/font lớn/màn nhỏ/Reduce Motion không mất thao tác. |
| AC-04 | Chưa consent/offline không gửi ngầm; local dùng được. 20 câu hỏi chuẩn có ≥18 hoàn tất, ghi model/thiết bị/mạng/thời gian. |
| AC-05 | OCR Việt/PDF chữ-quét sửa được; tệp lỗi/giới hạn chặn. Kiểm 3 nhóm máy, RAM/disk/pin/nhiệt và hủy không treo UI. |
| AC-06 | 20 ca lịch (≥10 từ ảnh), ≥18 đúng nội dung/ngày/giờ; 100% ghi có xác nhận. Ca quyền/mơ hồ/partial/unknown không ghi trái phép/retry mù. |
| AC-07 | Sau OS nhận Google change, Lens refresh đúng, không SLA cloud. AI/push/sync lỗi vẫn có lịch thủ công và không nhắc trùng. |
| AC-08 | Sau accepted, đóng/mở app lấy/import đúng một lần trong TTL; upload dở không enqueue, mất response không tạo job mới, cross-user bị chặn. |
| AC-09 | ≥12 job: một consumer, ≤5 active, dư waiting; instance thứ hai chặn. Crash/Redis outage/deploy không mất accepted hoặc hồi sinh deleted result. |
| AC-10 | Retry ≤3, quota/budget/deadline/TTL cưỡng chế; cancel/delete/cleanup/race có test. Worker không chạy trong API process. |
| AC-11 | FCM kiểm Android thật về quyền/token/session/opt-in; lock screen không PII, push lỗi có refetch. Mock không đủ để đánh dấu đạt. |
| AC-12 | Admin role/MFA/session/revision âm tính; flag audit/freshness/fail closed; không rollback admin hoặc flag bypass bảo mật. |
| AC-13 | CD manual rollback và fault tests mount/start/post-switch/restore fail; ≤5 image Lens, không xóa hạ tầng/volume, có journal/health thật. |
| AC-14 | ≥100 phiên/3 nhóm máy, ≥98% không crash; 0 ghi lịch trái phép/consent bypass; bằng chứng/log không secret hoặc PII. |
| AC-15 | Report AI và deletion email/Google đầy đủ; policy/web deletion, data safety/quyền khớp, AAB ký và Google Play gates. Nộp store phải có biên nhận. |
| AC-16 | RAG có bộ 20 câu hỏi (15 có nguồn, 5 ngoài tài liệu): ≥12/15 trả lời đúng và dẫn đúng đoạn, 5/5 báo thiếu nguồn. Citation mở được; cross-owner/version/TTL/delete/injection bị chặn; index không tạo worker thứ hai hoặc vượt 5 active. Ghi model/budget/thời gian và evidence thật. |

Chỉ đánh dấu đạt khi có bằng chứng tương ứng; scaffold/chưa cấu hình giữ trạng thái chưa nghiệm thu.

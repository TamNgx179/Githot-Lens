# Đặc tả yêu cầu — Githot Lens

## 1. Mục tiêu (Objective)

Xây dựng trợ lý AI Android giúp hỏi đáp, đọc ảnh/tài liệu và chuyển nội dung thành bản nháp lịch có xác nhận. Ưu tiên dữ liệu trên máy, thích nghi thiết bị yếu và có phương án khi mất mạng. Đồ án 8 tuần thể hiện UI mobile, lưu trữ, API, quyền hệ điều hành, xử lý bất đồng bộ và kiểm thử thiết bị.

Đây là yêu cầu nghiệm thu, không phải tuyên bố mọi tính năng đã hoàn thành. Kiến trúc, nghiên cứu, tiến độ và phát hành nằm trong tài liệu riêng.

## 2. Ràng buộc (Constraints)

- Chỉ Android/Google Play, không iOS/App Store; 8 tuần, 3 người kỹ thuật; Nam hỗ trợ tài liệu/báo cáo cuối kỳ.
- React Native/Expo và NestJS; SQLite lưu lịch sử/bản nháp local, MongoDB lưu tài khoản/trạng thái server, Redis/BullMQ cho job dài. Không object storage; nội dung job lưu tạm trong volume riêng trên VPS.
- Google Calendar là nguồn chuẩn cho lịch Google đã kết nối; Calendar Provider là nguồn chuẩn cho lịch thiết bị. Lens không sao chép hai chiều hai nguồn. Source CalendarModule/native authorization/worker chạy local đã được bổ sung; kiểm thử Google thật cần cấu hình và người dùng cấp quyền, webhook chỉ bật khi có HTTPS public.
- Duy nhất 1 worker consumer toàn deployment, tách process/container và giới hạn tài nguyên khỏi API; concurrency: 3, tối đa 3 job active. Không consumer trong API hoặc worker thứ hai khi deploy.
- Các sự kiện được phép trùng ngày và trùng hoàn toàn hoặc chồng một phần thời gian. Mỗi yêu cầu tạo độc lập giữ thành một sự kiện riêng, không tự gộp theo tiêu đề/giờ. Chỉ kiểm tra giờ kết thúc sau giờ bắt đầu của chính sự kiện đó. Mã yêu cầu cũ vẫn dùng để khôi phục đúng thao tác, không tạo bản sao khi gửi lại. Với lịch máy, trở về sau hộp cấp quyền không tự được coi là đổi nguồn; chỉ tiếp tục thao tác đã xác nhận khi app đang hoạt động, đúng tài khoản, đúng nguồn và định danh lịch ban đầu. Từ chối quyền, đổi nguồn hoặc đổi tài khoản thì không ghi vào nguồn cũ.
- Calendar MVP: 1 kết nối Google/tài khoản Lens, 1 lịch sở hữu được chọn; tạo/sửa/xóa sự kiện thường một ngày sau xác nhận, nhận sửa/xóa bên ngoài. Sửa dùng GET kiểm etag/loại rồi PATCH If-Match, tính 3 quota units. Xóa dùng GET kiểm nguồn/etag/loại rồi DELETE If-Match, thông báo cho khách mời bằng sendUpdates=all; retry không rõ kết quả kiểm tra lại đúng ID trước khi gửi tiếp. Native xóa đúng nguồn/ID với điều kiện phiên bản dữ liệu, không dùng quyền sync adapter. Sự kiện lặp/cả ngày/nhiều ngày chỉ xem, thao tác trong ứng dụng lịch của nguồn. Sync/gia hạn/đối soát dùng worker chung. Làm mới được nhận sẽ enqueue ngay sau commit, webhook hợp lệ coalesce/enqueue view theo cooldown, không chờ scheduler. Scheduler kiểm due metadata mỗi 60 giây là dự phòng, không gọi Google cho mọi user mỗi tick. UI giữ thẻ lịch cũ, loading nhỏ trong khung ngày và từng thẻ chỉ khi người dùng bấm làm mới; đồng bộ nền im lặng và không hiện đếm ngược cooldown, backend vẫn giữ giới hạn; metadata cache kiểm mỗi 3 giây khi foreground, không gọi Google mỗi lần. Loading thủ công giới hạn 30 giây hoặc dừng khi job hoàn tất/bị hoãn/lỗi, không quay vô hạn hay báo thành công giả; quá trình theo dõi và xử lý nền tiếp tục độc lập. Cursor/checkpoint chỉ cho sync/view nhiều trang, không thêm cursor giả vào write job. Cache cap 5.000 event/snapshot, quá cap không publish success.
- Calendar cache chỉ field phục vụ UI; 7 ngày không dùng là trần nội bộ đề xuất, không phải quyền lưu do Google cấp. Thời hạn thực phải theo điều khoản/quyền nội dung/cache directive áp dụng và nhu cầu tối thiểu; chưa xác minh thì không bật persistent cache production. Expire chặn đọc/cleanup/watch rồi rebuild hợp lệ; token mã hóa, revoke/xóa khi không cần. Connection 90 ngày không hoạt động là trần cleanup nội bộ, không cho phép giữ dữ liệu trái policy.
- Attachment local/cloud: tối đa 3 tệp/tin nhắn, mỗi tệp ≤25 MB = 25.000.000 bytes (không MiB), tổng ≤75.000.000 bytes; PDF ≤50 trang/tệp. Không tăng giới hạn sau nén/chia request; context/token/trang/RAM có thể chặn sớm hơn.
- Thích nghi dùng Android version/API level, app version/build, khả năng native, RAM, pin/sạc/tiết kiệm, thermal status, dung lượng, mạng và vòng đời. Thiếu chỉ số dùng chế độ tiết kiệm; không suy RAM trống từ tổng RAM, không bịa nhiệt độ °C và không gửi cấu hình máy cho AI.
- Chat: 1 yêu cầu đồng thời/bản cài, 10/phút, 50/ngày; tối đa 12.000 ký tự/2 MiB; phản hồi đầu 30 giây, tổng 90 giây, stream ngừng 20 giây báo gián đoạn.
- Cloud: 1 tệp/job ≤25.000.000 bytes/PDF ≤50 trang hoặc text ≤50.000 ký tự/2 MiB; tối đa 3 tệp/tin nhắn xử lý tuần tự trong batch tham chiếu. 1 batch chưa kết thúc/user, 5 file-jobs mới/ngày/user dùng chung thiết bị; atomic reserve đủ số tệp trước upload, không nhận một phần ngầm. Upload/deadline job 15 phút; provider ≤90 giây/lần, tổng ≤3 executions/job kể cả retry/fallback trong ngân sách; kết quả ≤1 MiB/5 bản nháp.
- AI provider chọn theo môi trường (chốt 12/10/2026, chưa có runtime): **local/dev** dùng Gemini API Free; **demo giảng viên** dùng GPT qua Codex theo cách Hermes Agent, đăng nhập bằng tài khoản ChatGPT của nhóm trên server demo để có quota, tốc độ và chịu tải tốt hơn. Đây là đồ án môn học; cấu hình Codex chỉ dùng cho buổi demo do nhóm vận hành, không phát hành store/public.
- Gemini Free chỉ nhận dữ liệu tổng hợp/công khai không cá nhân, nhạy cảm hoặc bí mật; chặn private chat/file/Calendar và context dẫn xuất vào unpaid. Demo giảng viên dùng tài khoản/dữ liệu demo của nhóm. Groq là lựa chọn dự phòng tùy chọn có eligibility/consent/quota riêng, không tự chuyển.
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
- Đọc lịch thiết bị được cấp quyền và lịch Google qua kết nối riêng; đề xuất bản nháp, xác nhận từng sự kiện rồi ghi đúng một nguồn. Google sign-in không tự cấp quyền Calendar; tài khoản Lens email/password vẫn kết nối Google được, có thể khác email.
- Google thay đổi qua webhook + incremental sync; mở/foreground/vào lịch/làm mới cũng sync. Lịch thiết bị dùng observer khi active và đọc lại theo vòng đời, không scheduler mobile liên tục.
- Offline: lịch sử, xử lý local/lịch thủ công; AI chờ gửi khi foreground và có mạng.
- Job tài liệu cloud có consent riêng, tiếp nhận bền vững, trạng thái/hủy/xóa và lấy kết quả sau khi mở lại.
- Push FCM tùy chọn; foreground refetch vẫn dùng khi push không đến.
- Admin nội bộ: RBAC/MFA, boolean flags, metrics/audit/release chỉ đọc. CD manual/auto rollback và tối đa 5 image Lens.

### Ngoài phạm vi

- Sửa/xóa sự kiện trong Lens, tạo/sửa lịch lặp, lịch Google chia sẻ hoặc nhiều kết nối/lịch Google trong bản đầu. Hiển thị recurrence bên ngoài vẫn cần kiểm timezone/instance.
- Sao chép/di chuyển tự động sự kiện Google ↔ lịch thiết bị; tự fallback Google sang local hoặc tự gửi Google write khi mạng trở lại.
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
| BR-03 | Google sign-in chỉ identity, không Calendar scope; BE kiểm token/nonce, challenge single-use. Calendar authorization riêng, không gộp/đổi danh tính Lens theo email Google kết nối. |
| BR-04 | Change password chỉ khi có password và không có Google identity; BE 403 với Google OAuth, kể cả account cũ có password. Đổi/reset thu hồi phiên và đăng nhập lại. |
| BR-05 | Forgot phản hồi chung, gửi tới email account đủ điều kiện; reset link 15 phút/single-use. GET không consume token. |
| BR-06 | API kiểm session/owner/role; đăng ký không cấp admin. Logout/switch user vô hiệu callback/queue cũ, không rò dữ liệu. |
| BR-07 | Profile không sửa email/role; tên ≤80, phone ≤24, địa chỉ ≤240 ký tự. Avatar JPEG ≤256×256/128 KiB, bỏ EXIF/GPS, thumbnail MongoDB; không gửi PII này cho AI. |
| BR-08 | Lưu nội dung/request ID trước gửi; chống double-submit. Chat chỉ retry tối đa 2 lần trước dữ liệu đầu, không tự retry stream partial. |
| BR-09 | Cloud cần consent đúng nội dung/trang/tệp, không tự upload khi OCR lỗi/máy yếu. Gửi cả PDF dù chỉ chọn vài trang phải xin consent toàn tệp hoặc chặn. |
| BR-10 | Chỉ accepted sau input hợp lệ và job/outbox commit bền vững. JobId/uploading chưa nghĩa đã nhận việc; mất response tra request ID cũ. |
| BR-11 | Đóng app sau accepted không hủy job. Worker xử lý/retry/đối soát/cleanup hữu hạn, API không xử lý thay khi worker sập. |
| BR-12 | Một consumer, ≤3 active; dư ở queue. Lease/generation chặn stale result; không hứa provider xử lý/tính phí exactly-once. |
| BR-13 | Cancel best-effort; delete/revoke chặn kết quả muộn. Offline hiện chờ gửi xóa; chỉ báo xóa server khi đã xác nhận cleanup. |
| BR-14 | Kết quả kiểm schema/owner/consent/generation và dedup trước import. Lịch chỉ là draft, worker không đọc/ghi lịch điện thoại. |
| BR-15 | Đọc lịch thiết bị cần quyền; Google cần connection/owner/scopes hợp lệ. UI khoảng ≤31 ngày, ≤100 kết quả/trang, không cắt ngầm; sync provider phân trang riêng. Mặc định chỉ gửi thời gian bận cho AI, không title/note; lỗi đọc không coi là lịch trống. |
| BR-16 | Draft có tiêu đề, thời gian/múi giờ, lịch đích/nhắc; ngày mơ hồ hỏi lại, kết thúc sau bắt đầu; trùng/quá khứ cảnh báo. Xác nhận từng sự kiện và đúng phiên bản. |
| BR-17 | Chỉ báo lưu khi đúng provider xác nhận: Google qua BE/API, lịch thiết bị qua native; không ghi cả hai. clientRequestId/journal và Google event ID hợp lệ ổn định phục vụ đối chiếu unknown-write trước retry. Không hứa exactly-once; một sự kiện lỗi không xóa sự kiện khác thành công. |
| BR-18 | Mở/foreground/vào lịch/làm mới và trước bận-rảnh/xác nhận: Google yêu cầu sync API, thiết bị đọc native. Webhook/observer chỉ báo thay đổi, không thay dữ liệu chuẩn. Sửa Google qua app Lịch Android vẫn chờ OS đẩy lên Google; không SLA realtime, không tự sửa draft cũ. |
| BR-19 | Một cơ chế nhắc/sự kiện; thiếu notification không làm mất lịch. Push chỉ metadata, không PII/AI content; lấy kết quả vẫn kiểm owner. |
| BR-20 | Push token gắn session, ≤5 thiết bị/user; logout/reset/delete không gửi phiên cũ. Push lỗi không đổi job completed thành failed. |
| BR-21 | Ngắt Calendar/xóa account khóa connection generation trước, dừng watch/revoke token/dọn cache và job; không tự xóa sự kiện đã lưu trong Google/OS. Account deletion cần xác nhận danh tính và biên nhận cleanup; offline/chưa xong hiện pending. |
| BR-22 | Flag boolean/allowlist, revision/lý do/audit; không bypass auth/owner/consent/TTL hoặc user confirm với provider đã chọn. Stale fail closed online, không chặn local. |
| BR-23 | Rollback chỉ manual job trên CD, không nút/API admin. ≤5 digest Lens, bảo vệ active/bản tốt/target; không prune hạ tầng/volume. |
| BR-24 | CD lỗi trước switch giữ active; lỗi sau switch auto restore bản tốt một lần. Chặn version không tương thích, không down migration/xóa DB/queue. |
| BR-25 | Markdown không chạy HTML/code/tải ảnh remote; link do user mở. Report AI có preview/consent, không gửi cả hội thoại. |
| BR-26 | RAG chỉ truy xuất tài liệu thuộc owner/phiên bản/consent còn hiệu lực; nguồn phải thuộc đoạn đã truy xuất. Không đủ nguồn báo thiếu dữ liệu; chỉ đổi sang chat thường khi user chọn. Tài liệu không được ra lệnh cho tool. |
| BR-27 | Xóa/hết hạn tài liệu vô hiệu chunk/embedding/cache và job liên quan; chặn đọc ngay, dọn vật lý có biên nhận. Index dài chạy trên worker singleton hiện có; retry không tạo bản chỉ mục trùng. |
| BR-28 | Calendar consent riêng trước authorization: scope calendar.calendarlist.readonly + calendar.events.owned; BE chỉ dùng lịch đã chọn dù grant cho phép nhiều lịch owned và sửa/xóa. Android ưu tiên AuthorizationClient/server auth code, connection attempt single-use gắn session/owner; không gộp sign-in. Từ chối/revoke vẫn dùng local; không mặc định gửi lịch AI/training. |
| BR-29 | Webhook HTTPS kiểm channelId/resourceId/token và generation; không tin header đơn lẻ. ACK sau lưu sync request bền vững, queue chỉ tham chiếu. Gộp/khóa theo lịch; cursor chỉ tiến sau mọi trang commit, kể cả page rỗng có nextPageToken. 410 cursor invalid rebuild cache đúng lịch, không xóa draft/journal; không coi mọi 410 đều là cursor lỗi. |
| BR-30 | Calendar offline chỉ cache đúng owner với freshness và draft; Google write cần user xác nhận lại khi online. Không hiện bản sao native của lịch Google đã kết nối; nếu mapping không chắc, tách nguồn rõ, không tự ghép theo title/time. |
| BR-31 | Google incremental sync query ổn định, lưu event gốc/recurring master/exception, không gắn viewport filter vào syncToken. Instance cho khoảng xem ≤31 ngày dùng query riêng, invalidate theo revision; vắng trong range không là deleted. Cache/cap thiếu không được ready giả. |
| BR-32 | Calendar rate budget theo project + Google connection, cooldown/coalesce và retry reason-aware hữu hạn. Scheduler 60 giây chỉ due; đối soát mặc định đề xuất 15 phút ±25% jitter cho connection active, có thể chỉnh bằng POC/quota. Renew theo expiration thực tế, không polling mọi lịch mỗi phút; không hứa SLA. |
| BR-33 | Manual refresh/foreground provider refresh cùng lịch dùng cooldown tối thiểu 60 giây từ lần được nhận, khóa atomic ở BE và dùng chung mọi thiết bị. GET cache không gọi Google được dùng trong cooldown nếu retention còn hợp lệ. Webhook gộp dirty, không tạo thêm job cho mỗi lần bấm; create/lookup/renew có budget riêng nhưng không bypass rate budget chung. |
| BR-34 | Calendar rate-limit tạm: blockedUntil theo scope user/project; thời gian chờ đề xuất 60 →120 →240 →300 giây + jitter, không sớm hơn Retry-After hợp lệ nếu có. Tối đa 3 attempts cho một HTTP request lỗi trong một recovery cycle (không giới hạn pagination ở 3 trang), sau đó paused/error + hành động user; không tạo cycle tự động vô hạn, retry thủ công không xóa budget/cooldown. Rate/quota giữ draft/stale/pending đúng trạng thái, write unknown lookup trước retry. |
| BR-35 | Hết ngân sách request/ngày hoặc project breaker mở: ngừng provider calls/job dispatch, giữ một pending sync marker, trả retryAt/retryAfterSeconds hoặc quota_paused khi chưa biết reset. Không hứa hết sau 60 giây, không nhầm billing threshold là quota hard stop. Local/cache hợp lệ và disconnect/delete còn dùng; không đổi project/account/token để né giới hạn, không tự gửi draft khi hồi phục. |
| BR-36 | Disclosure trong luồng trước consent nêu fields/server/background sync/retention/chia sẻ/cleanup; dismiss không là consent. Privacy public + Limited Use statement, scope/client/domain và environment khớp Console. Calendar không đi AI/RAG/log/analytics mặc định; consent không cho phép training model chung hay mục đích bị cấm. Human access bị giới hạn và audit không chứa nội dung lịch. |
| BR-37 | Có đường export dữ liệu Google tương đương đang giữ, đúng owner/nguồn và phạm vi thực tế, không giả export đầy đủ khi cache partial; không gọi thêm API nếu không có quyền/budget. Disconnect/delete vô hiệu generation và xóa cache/derived data/bản sao theo lịch cleanup đã công bố; backup không hồi sinh dữ liệu/token. Xóa dữ liệu Lens không tự xóa event Google/OS. |

| Mã | Quy tắc bổ sung |
| --- | --- |
| BR-38 | Native READ khi đọc, WRITE chỉ ghi trực tiếp; kiểm độc lập mỗi thao tác/catch revoke. Intent INSERT không cần WRITE nhưng quay lại app không chứng minh saved. Không provider/handler/lịch ghi thì giữ draft, không tạo calendar/account mới hoặc insert lại mù. |
| BR-39 | Nhánh thiết bị hiện account/source/đích: Google/Exchange có thể được OS sync cloud; chỉ local khi chọn lịch local thực. Recheck ID/account/type/access, thay đích cần confirm lại. Không đổi VISIBLE/SYNC_EVENTS, giả sync adapter hoặc vượt work-profile policy. |
| BR-40 | Instances đọc occurrence trong khoảng ≤31 ngày/projection giới hạn ngoài UI thread. All-day domain giữ date/end exclusive, adapter Android ghi UTC midnight đúng contract. Observer dirty/coalesce kể cả URI null, foreground refetch/quyền; reminder lỗi sau insert là partial, không tạo event lại. |
| BR-41 | Tier thử nghiệm: yếu RAM ≤4 GB; trung >4–8 GB; mạnh >8 GB. lowMemory/pin <20%/battery saver/thermal cao thắng tier, giảm ảnh/tuần tự; severe/critical pause/checkpoint/giải phóng. Sensor thiếu dùng tiết kiệm; sạc không bỏ guard. Tối đa 2 page tasks chỉ sau POC. Cloud chỉ đề nghị với consent + provider/data eligibility. |
| BR-42 | UI ghi “Tối đa 3 tệp • 25 MB/tệp”, slot/kích thước/lỗi từng tệp. Đủ3 khóa thêm nhưng cho bỏ/thay; hết quota khóa cloud upload với lý do/retryAt nếu biết, không khóa local/draft. FE/BE kiểm bytes thực/count/MIME/signature và atomic quota trước body; stream vượt trần abort/dọn temp, không Content-Length/base64 bypass. |
| BR-43 | Limiter shared user + provider/project/model. Gemini (local) theo RPM/TPM/RPD/context thực AI Studio, không theo key; Codex (demo) theo lượt plan ChatGPT của tài khoản nhóm và giới hạn Lens (BR-08/chat/cloud). Rate-limit cooldown ≥60s + retry hint/jitter; daily/plan quota chỉ retry theo reset đã biết, không giả 60s hồi phục. Mọi embedding/tool/retry/fallback tính budget; không đổi key/project/tài khoản né quota. |
| BR-44 | Không tự chuyển provider giữa request khi provider đang bật hết lượt; pause/local và báo lỗi. Nhóm có thể đổi `AI_PROVIDER` bằng cấu hình; Groq chỉ dùng khi chủ động bật, có consent đúng provider/payload, policy/capability/context/budget đạt; một switch/request trong tổng ≤3 executions/job. Không fallback safety/permission/policy/input errors hoặc nối stream partial khác model. Không đổi embedding index ngầm, lưu provider/model/version. |
| BR-45 | Provider chọn bằng cấu hình server (`AI_PROVIDER` = `gemini` hoặc `codex`), không do mobile gửi lên; đổi provider không đổi contract chat/job/RAG. Credential Codex (token đăng nhập ChatGPT kiểu Hermes) chỉ nằm trên server demo, không commit/log/queue/mobile/ảnh MR; hết hạn thì thành viên phụ trách đăng nhập lại. |
| BR-46 | Codex chỉ dùng như model provider qua AiProvider interface: không chạy Codex agent shell/tools/sandbox hay worker thứ hai trên server; tool-call vẫn theo allowlist/schema Lens và user confirm. Hết lượt plan (429) thì pause/báo lỗi, không retry vòng lặp; có thể chủ động chuyển `AI_PROVIDER` sang Gemini cho phần demo còn lại. |

### Bổ sung worker recovery — 23/10/2026

[Đặc tả worker recovery và kế hoạch tuần 3](worker-recovery-spec.md) bổ sung BR-11/14/27/43/44 và AC-08/09/10: durable retry budget, checkpoint resume, unknown-commit reconciliation, worker health, bounded shutdown/replacement và process fault tests. Đây là yêu cầu cần triển khai, không xác nhận các mục đã đạt.

Với **cloud document/RAG**, giới hạn là tối đa **3 executions tổng cộng gồm lần đầu**, tính chung retry/fallback; diễn đạt “retry ≤3” ở AC-10 không cho phép lần gọi thứ tư. Calendar giữ retry/cycle và unknown-write policy riêng ở BR-34, không bị thay bởi giới hạn cloud này. Restart/queue reconstruction/manual retry không được reset budget để né giới hạn. Bản intake 24h/execution 10 phút hiện tại phải được đối chiếu và chuyển đổi theo giới hạn job 15 phút/provider ≤90 giây trong spec, không coi hiện trạng là yêu cầu mới.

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
| E-08 | Xóa tài khoản Google-only: phiên hết hạn/bị thu hồi, hủy xác nhận hoặc mất mạng | Không mở Google reauth; dùng phiên Lens hợp lệ và xác nhận xóa. BE kiểm session/owner/authVersion, từ chối phiên lỗi và không nhận userId từ client. Không báo thành công/logout khi DELETE chưa xác nhận. Account có password vẫn cần mật khẩu. Không gỡ Google khỏi máy hoặc xóa Google/OS events. Chặn store release đến khi nghiệm thu in-app và web deletion. |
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
| E-21 | Sửa/xóa ngoài Lens hoặc Google qua app Lịch Android chưa lên cloud | API sync/observer theo nguồn, freshness trung thực; chờ OS upload ở nhánh Android, không tạo lại sự kiện hay nhắc trùng. |
| E-22 | Upload dở/checksum-path sai/disk đầy | Không accepted/enqueue; dọn tạm, chặn traversal/symlink, không public volume. |
| E-23 | DB commit lỗi/Redis mất/publish response mất | Không 202 trước commit; outbox/reconcile/idempotency, không queued giả. |
| E-24 | Worker crash/instance thứ hai/deploy giao nhau | Singleton/lease/fencing, phục hồi hữu hạn; không hai consumer hoặc >3 active. |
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
| E-36 | Calendar consent thiếu scope/revoke/token hết hạn/code hoặc callback replay | Connection attempt single-use gắn phiên Lens; browser nếu dùng có state riêng. Không tự link identity, chặn Google feature và giải thích reconnect. External Testing token 7 ngày không là production proof; revoke mọi scope cần kiểm tác động sign-in; local vẫn dùng được. |
| E-37 | Webhook giả/trùng/mất/channel hết hạn/Redis outage | Kiểm binding, outbox/dedupe/gia hạn/đối soát hữu hạn trong worker chung; không ack thành công khi chưa lưu bền vững. |
| E-38 | Google syncToken 410/pagination/429/5xx/cache đầy/ngắt kết nối giữa sync | Rebuild cache riêng, retry/backoff hữu hạn, giới hạn payload/event và chặn ready khi dữ liệu thiếu; không commit token sớm hay ghi kết quả generation cũ. |
| E-39 | Đổi timezone/đi du lịch/DST giờ không tồn tại hoặc lặp | Lưu instant + timezone IANA của sự kiện; hiển thị timezone khi khác thiết bị, hỏi lại giờ mơ hồ. All-day giữ ngày và end-date exclusive, không đổi sang UTC midnight làm lệch ngày. |
| E-40 | Ngày AI đoán sai/end ≤ start/thời lượng hoặc reminder sai | Validate lại cả FE/BE trước confirm; thiếu timezone/ngày thì hỏi user. Giữ draft khi sửa, confirmation cũ mất hiệu lực; không tự sửa rồi ghi. |
| E-41 | Google calendar bị xóa/mất quyền owner/chuyển read-only giữa chọn và tạo | Kiểm đích và quyền ngay khi ghi; refresh danh sách/chọn lại/xác nhận lại. Không chuyển đích mặc định hoặc ghi local thay thế. |
| E-42 | Calendar API trả 401/403/404/409/410/429 hoặc timeout | Phân loại status + reason: 401 refresh hữu hạn/single-flight; 403 rate/userRateLimitExceeded và 429 backoff+jitter, 403 permission không retry mù. 404 kiểm quyền/đích/operation; 409 duplicate lookup ID cố định; 410 cursor invalid mới rebuild, event deleted không rebuild; write timeout giữ unknown. |
| E-43 | Tạo thành công nhưng mất response/worker chết trước commit/bấm tạo ở hai máy | Unique operation theo owner + clientRequestId; giữ provider event ID cố định. Tra đúng operation/đích trước retry; nếu chưa xác định thì pending/unknown, không báo failed chắc chắn, không tạo ID mới hoặc tự xóa sự kiện. |
| E-44 | Ngoài app sửa/xóa event trong lúc sync/create đang trả về | Áp dụng snapshot từ provider theo sync generation; response tạo cũ không ghi đè cache mới. Tombstone không bị hồi sinh, giữ kết quả operation tách khỏi trạng thái event hiện tại; cache phục vụ đọc, không tự đẩy bản cũ lên Google. |
| E-45 | Recurring event/exception/canceled occurrence/all-day nhiều ngày | Hiển thị instance theo recurringEventId + originalStartTime và timezone; phân biệt xóa một instance với xóa series. Pagination đầy đủ; không tự tạo/sửa recurrence hoặc gộp theo tiêu đề/giờ. |
| E-46 | Đổi tài khoản Lens/disconnect/reconnect cùng Google khi request còn chạy | Session/owner/connection generation chặn response/job/channel cũ, xóa cache user cũ. Callback OAuth cũ không được gắn lại connection; cleanup grant/watch không làm mất connection mới. |
| E-47 | Watch thành công nhưng DB lỗi/initial webhook đến trước response/channel overlap | Lưu pending binding trước watch, xử lý tín hiệu init theo binding xác minh. Dọn channel orphan; hai channel overlap chỉ đánh dấu một sync request theo revision, channel cũ không kéo dài retention. |
| E-48 | Webhook đến giữa pagination hoặc scheduler/manual refresh cùng chạy | Lease theo connection/calendar, coalesce dirty revision; sau commit còn revision mới thì sync tiếp. Không mất tín hiệu, không commit cursor của partial pages hoặc chạy hai writer cache. |
| E-49 | Token bị thu hồi hoặc quota/retry deadline hết khi app đóng | Dừng retry khi permanent/retry budget hết, lưu trạng thái cần kết nối/làm mới; lần mở sau hiển thị cache stale và hành động rõ ràng. Không giữ spinner, không dồn retry đồng loạt khi provider hồi phục. |
| E-50 | Native permission revoked/observer lặp/provider đọc lỗi/app bị kill | Gỡ listener đúng lifecycle, gộp dirty và đọc ngoài UI thread; foreground kiểm quyền + đọc lại. Không dùng snapshot cũ để ghi/báo rảnh; app đóng không hứa nhận mọi thay đổi tức thời. |
| E-51 | Một lịch Google xuất hiện qua API lẫn native/mapping không chắc | Chỉ loại bản native khi mapping account/calendar chắc chắn; nếu không thì chọn một nguồn, không ghép bằng title/time. Hai event nội dung giống nhau chưa chắc là duplicate. |
| E-52 | Cache SQLite/Mongo hết dung lượng/hết hạn hoặc event không còn trong khoảng xem | Giới hạn/pagination theo owner; không đánh dấu ready hoặc tiến syncToken khi lưu thiếu. Hết hạn chặn đọc và rebuild đúng connection; vắng trong viewport không là deleted. Giữ draft/journal, không dọn dữ liệu Google/native. |
| E-53 | Nhắc trùng/mất quyền notification/đổi giờ hoặc event bị xóa | Một cơ chế nhắc đã chọn cho mỗi event; không cộng FCM vào nhắc Google/OS. Đối chiếu provider trước sửa/hủy nhắc Lens, không hủy nhắc app khác; denied vẫn cho xem/tạo lịch, không hứa delivery khi OS chặn. |
| E-54 | Bấm refresh liên tục/hai thiết bị/đổi account Lens cùng Google/restart BE | Atomic cooldown + bucket theo user Lens, Google principal và project; không theo installation/IP đơn lẻ. Tái sử dụng pending request, UI countdown theo giờ BE; logout/đổi đồng hồ/restart không reset limit. Không chia sẻ cache/token giữa owner. |
| E-55 | 403/429 lặp hoặc Retry-After dài hơn cooldown | Dời nextEligibleAt, backoff+jitter hữu hạn; không reconnect để sửa lỗi quota. Project limit mở breaker dự án, user limit chỉ user tương ứng; lý do chưa rõ giảm tải bảo thủ. Không tạo chuỗi auto retry/job mới vô hạn. |
| E-56 | Ngân sách ngày/project cạn, reset chưa rõ hoặc Redis limiter lỗi | quota_paused kèm thời điểm chỉ khi đã biết; không countdown 60 giây giả. Limiter lỗi fail closed provider calls mới, DB giữ accepted/outbox/dirty; không chuyển sang counter memory. Cache/local và yêu cầu xóa/ngắt vẫn hoạt động, revoke/watch stop còn pending thì báo thật. |
| E-57 | Quota hồi phục nhưng draft/đích/consent đã đổi hoặc event create còn unknown | Background chỉ sync đã được consent trong retention; draft chưa gửi cần xác nhận lại. Operation đã confirm chỉ recovery theo journal/deadline/generation và lookup, không tạo ID mới hoặc gửi payload draft mới; hết hạn giữ cần user xử lý. |
| E-58 | Cache header/điều khoản/quyền nội dung không cho giữ, user export/delete hoặc restore backup | Không coi TTL 7 ngày là ngoại lệ policy; chặn lưu/đọc sai, giảm scope/cache và kiểm trước release. Export owner-safe nêu partial/phạm vi; cleanup derived/log/backup, restore áp tombstone/generation trước phục vụ. |
| E-59 | Yêu cầu gửi lịch AI/provider unpaid/admin muốn xem lịch hoặc policy thay đổi | Không gửi mặc định; chặn provider không đủ điều kiện kể cả user tick consent. Không training model chung, không admin đọc tùy ý; cập nhật disclosure/consent trước dùng dữ liệu cho mục đích mới. Khi chưa rõ policy, tắt riêng tích hợp và giữ local, không đổi provider ngầm. |

| Mã | Tình huống bổ sung | Hướng xử lý |
| --- | --- | --- |
| E-60 | Native thiếu provider/app/lịch ghi, intent hủy/đổi đích | Giữ draft, launched/returned không là saved; không đoán success bằng title/time hoặc auto insert. |
| E-61 | READ có/WRITE thiếu/revoke/auto-reset giữa thao tác | Kiểm từng quyền/catch SecurityException, dừng listener và chặn cache lách quyền; không ép grant hoặc chặn toàn app. |
| E-62 | Account gỡ/ID stale/ẩn/read-only/work profile locked/restore | Invalidate mapping/recheck source, không coi ID cùng số là cùng lịch sau restore; không vượt profile/đổi cloud ngầm. |
| E-63 | Native recurring/all-day/DST/observer URI null hoặc burst/query cancel | Date→UTC midnight đúng adapter, Instances bounded/dirty revision; close cursor/cancel tác vụ, bỏ response owner/session cũ. |
| E-64 | Event inserted/reminder failed/disk full/crash trước journal | Partial/unknown, tra URI khi có bằng chứng; không duplicate/compensating delete mù, capability reminder độc lập permission calendar. |
| E-65 | RAM cao nhưng lowMemory/nóng/sensor thiếu/metered/offline | Safety thắng tier, tuần tự/checkpoint/pause; không tự cloud, chọn trang/text hoặc nhập tay, không báo PDF đầy đủ khi partial. |
| E-66 | Tệp thứ4/25.000.001 bytes/size thiếu/MIME giả/decompress bomb | Reject rõ FE/BE bounded stream/pixels/pages/time/disk, không load cả75MB vào RAM, không nén để lách raw-size/nhận partial ngầm. |
| E-67 | Hai thiết bị dùng quota cuối/cancel upload/reservation stale | Atomic theo user, server quyết định; reject không enqueue. Dọn temp/release reservation chưa tiêu thụ idempotent; đã gọi provider không hoàn quota mù. |
| E-68 | Gemini Free nhận private context/file/Calendar, dưới18/khu vực sai | Chặn trước provider/upload kể cả consent, không coi classifier/redaction là proof sạch PII; demo fixture tổng hợp/công khai, private giữ local. |
| E-69 | Codex hết lượt plan (429)/Gemini429 minute/day/503/model unavailable/partial/Groq429 | Classify/reset/retry hữu hạn; hết lượt plan không retry vòng lặp, pause + báo user. Đổi provider chỉ bằng cấu hình `AI_PROVIDER` do nhóm chủ động đổi; không chain/key rotation/nối stream/né safety. |
| E-70 | Groq/Codex thiếu PDF/vision/tools/schema/embedding tương thích/consent revoke | Không chuyển raw file ngầm; text đã trích cần review/consent. Embedding version/dimension nhất quán; cancel/generation chặn fallback/dọn provider file. |
| E-71 | Token Codex hết hạn/bị thu hồi/refresh invalid_grant, 403 không đủ điều kiện hoặc 429 hết lượt ngay trong buổi demo | Dừng refresh lặp với token chết, báo lỗi rõ cho người demo; local/history vẫn dùng. Có checklist trước demo (đăng nhập lại, kiểm quota) và đường lui chuyển `AI_PROVIDER=gemini`. |
| E-72 | Nhiều người dùng demo cùng lúc vượt hạn mức plan/concurrency | Giới hạn Lens (chat 1 yêu cầu/bản cài, worker ≤3 active) vẫn áp dụng; 429 thì pause/báo, không retry dồn. |

## 6. Tiêu chí nghiệm thu (Acceptance criteria)

| Mã | Điều kiện đạt |
| --- | --- |
| AC-01 | Android build chạy; auth email/Google/register/reset/replay/refresh/logout/owner/RBAC có test thành công và âm tính. |
| AC-02 | Profile lưu/đọc lại avatar/thông tin; Edit riêng; password chỉ trên Profile account đủ điều kiện, Google bị chặn UI/BE; từng field có mắt độc lập. |
| AC-03 | Light/Dark và EN/VN giữ khi mở lại; intro fallback, keyboard/font lớn/màn nhỏ/Reduce Motion không mất thao tác. |
| AC-04 | Chưa consent/offline không gửi ngầm; local dùng được. 20 câu hỏi chuẩn có ≥18 hoàn tất, ghi model/thiết bị/mạng/thời gian. |
| AC-05 | OCR Việt/PDF chữ-quét sửa được; tệp lỗi/giới hạn chặn. Kiểm 3 nhóm máy, RAM/disk/pin/nhiệt và hủy không treo UI. |
| AC-06 | 20 ca lịch (≥10 từ ảnh), ≥18 đúng nội dung/ngày/giờ; 100% ghi có xác nhận. Ca quyền/mơ hồ/partial/unknown không ghi trái phép/retry mù. |
| AC-07 | Email/Google Lens đều kết nối Calendar riêng; Google tạo qua API một lần, local qua native. Webhook + refetch nhận sửa/xóa, observer + lifecycle nhận local changes; OS sửa Google chỉ thấy cloud sau OS sync. Offline/revoke/unknown-write không saved giả, trùng UI/sự kiện/nhắc. |
| AC-08 | Sau accepted, đóng/mở app lấy/import đúng một lần trong TTL; upload dở không enqueue, mất response không tạo job mới, cross-user bị chặn. |
| AC-09 | ≥12 job: một consumer, ≤3 active, dư waiting; instance thứ hai chặn. Crash/Redis outage/deploy không mất accepted hoặc hồi sinh deleted result. |
| AC-10 | Retry ≤3, quota/budget/deadline/TTL cưỡng chế; cancel/delete/cleanup/race có test. Worker không chạy trong API process. |
| AC-11 | FCM kiểm Android thật về quyền/token/session/opt-in; lock screen không PII, push lỗi có refetch. Mock không đủ để đánh dấu đạt. |
| AC-12 | Admin role/MFA/session/revision âm tính; flag audit/freshness/fail closed; không rollback admin hoặc flag bypass bảo mật. |
| AC-13 | CD manual rollback và fault tests mount/start/post-switch/restore fail; ≤5 image Lens, không xóa hạ tầng/volume, có journal/health thật. |
| AC-14 | ≥100 phiên/3 nhóm máy, ≥98% không crash; 0 ghi lịch trái phép/consent bypass; bằng chứng/log không secret hoặc PII. |
| AC-15 | Report AI và deletion email/Google đầy đủ; policy/web deletion, data safety/quyền khớp, AAB ký và Google Play gates. Nộp store phải có biên nhận. |
| AC-16 | RAG có bộ 20 câu hỏi (15 có nguồn, 5 ngoài tài liệu): ≥12/15 trả lời đúng và dẫn đúng đoạn, 5/5 báo thiếu nguồn. Citation mở được; cross-owner/version/TTL/delete/injection bị chặn; index không tạo worker thứ hai hoặc vượt 3 active. Ghi model/budget/thời gian và evidence thật. |
| AC-17 | Calendar fake/mất-trùng webhook/gia hạn/410/pagination/retry/outage/delete-race có test; singleton tổng ≤3 active và document job không starvation. Có bằng chứng Google/native thật, token mã hóa, cleanup và consent; OAuth verification/Privacy/Data safety/release gate đạt trước store. |
| AC-18 | Calendar có test E-18–21, E-36–53: timezone/DST/all-day/recurrence, đích bị xóa/read-only, unknown create, sync/write/disconnect race và cache đầy/hết hạn. Dùng fault injection + provider/native thật để chứng minh không tạo trùng, không hồi sinh deleted event, không rò dữ liệu user cũ hoặc mất dirty revision; cursor chỉ tiến sau lưu đầy đủ và UI phân biệt stale/pending/unknown. |
| AC-19 | POC Calendar chứng minh scope đúng các API chọn, native server-code exchange/granted scopes/replay; sync query không viewport filter, master/instance cache tách khóa và invalidation đúng. Có test 403 quota vs permission, 409/410 reason, trang rỗng còn cursor, renewal expiration, lịch lớn/cap/fairness; ghi quota/billing thực project, không dùng con số docs làm bằng chứng Console. |
| AC-20 | E-54–57 có fake-clock/fault/concurrency tests: refresh tại 0/59/60 giây, ≥2 thiết bị chỉ một request được nhận; atomic gate trước mỗi provider call, page/retry đều tính budget. 403/429/backoff/Retry-After/3-attempt pause/project limit/Redis outage không vượt budget, không spam queue hoặc saved giả; hồi phục không tự gửi draft. |
| AC-21 | E-58/59 có evidence retention/cache directive/quyền nội dung, export partial/owner, cleanup derived/backup/restore và no Calendar→AI/log leak. Disclosure trong luồng + Limited Use/public policy/consent version kiểm được; Gemini unpaid bị chặn dữ liệu Calendar thực; demo Codex chỉ dùng lịch demo của nhóm. |
| AC-22 | Trước release đối chiếu chính văn ToS Console Calendar/universal, OAuth/Workspace/AI terms và Console quota/billing; record ngày/phiên bản/bằng chứng, không ghi đã duyệt nếu chưa đọc. Domain/homepage/client dev–staging–prod đúng; scope verification/incident response và quyền người chấp thuận ToS có evidence, không coi checklist là bảo đảm store approval. |

| Mã | Tiêu chí bổ sung |
| --- | --- |
| AC-23 | E-60–64 test native/provider thật: quyền tách/revoke/no-handler/intent cancel/lịch removed/recurring/all-day/observer/unknown insert/reminder partial/work profile khi khả dụng; không saved giả/double-write/rò cache. |
| AC-24 | E-65 fake device-state + đo máy yếu/trung/mạnh: time/page, peak RAM, pin lô, bytes gửi, draft latency và baseline không adaptive. Thermal/lowMemory thắng tier, thiếu sensor an toàn/không auto cloud; chỉ tăng song song sau số đo. |
| AC-25 | E-66–67 boundary 25.000.000 nhận/25.000.001 reject, 3 nhận/4 reject; UI lock/remove/quota/retryAt, stream/MIME/decompress/disk/cancel/multi-device atomic. 3 file-jobs tuần tự đủ reservation, không partial ngầm. |
| AC-26 | E-68–70 eligibility/consent/data-flow evidence Gemini Free demo-only, model/quota thật và fault429/minute/day/503/partial/safety/both exhausted. Không unpaid PII leak/implicit switch/embedding mismatch; ≤3 executions/job, một switch, cancel/revoke không retry. |
| AC-27 | Cùng bộ 20 câu hỏi AC-04 chạy được với cả `AI_PROVIDER=gemini` (local) và `codex` (server demo), ghi model/thời gian phản hồi/số lỗi để so sánh. Codex có test stream partial/cancel/tool schema/429/token hết hạn; chuyển provider bằng cấu hình không cần sửa mobile. Credential Codex không xuất hiện trong repo/log/artifact. |

Chỉ đánh dấu đạt khi có bằng chứng tương ứng; scaffold/chưa cấu hình giữ trạng thái chưa nghiệm thu.

## Bổ sung lịch cả ngày, lặp lại và màu sự kiện

Điều chỉnh form theo yêu cầu sau cùng: dropdown chỉ còn lựa chọn có sẵn, không có Tùy chỉnh. Quy tắc tùy chỉnh đã tồn tại vẫn được giữ khi sửa nội dung khác, không tự chuyển thành quy tắc mới. Bỏ dòng mô tả nguồn dưới tiêu đề form để dồn nội dung lên. Chấm chọn màu chưa chọn có màu xanh dương nhạt để dễ thấy, đây là màu của nút mở bảng màu, không phải một màu RGB tự ghi lên nguồn. Màu sự kiện thật vẫn là key đã chọn hoặc mặc định của lịch nguồn. Nghiệm thu thao tác nguồn thật do người dùng thực hiện sau, không tính compile/unit test là đã nghiệm thu.

Giới hạn native: khi sự kiện đã có màu riêng, Lens cho chọn màu có sẵn khác nhưng chưa hỗ trợ bỏ màu về mặc định một cách đáng tin cậy qua mọi CalendarProvider. Nút mặc định sẽ bị khóa trong trường hợp này và hướng dẫn sửa ở ứng dụng lịch nguồn. Không xóa key rồi báo đã xóa màu nếu màu nguồn còn nguyên. Sửa tiêu đề/thời gian không đổi màu phải giữ màu hiện có.

Form gọn: ngày bắt đầu/kết thúc chia đôi một hàng, tiêu đề nhiều dòng và nút chấm màu trong ô nhập. Cả ngày có công tắc lớn hơn. Dropdown lặp lại bổ sung cuối tháng, thứ theo vị trí trong tháng (ví dụ thứ Ba thứ hai), ngày cụ thể trong tháng và cuối tuần. Tên lựa chọn dựa trên ngày bắt đầu. Nếu ngày đầu không khớp quy tắc, phải xác nhận đổi sang ngày phù hợp kế tiếp hoặc hủy để giữ nguyên bản nhập. Không tự thêm lần xuất hiện trái quy tắc. Ngày/thứ không có trong tháng được bỏ qua, không tự chuyển ngày. Model/API và build native không thay thế nghiệm thu nguồn thật.

Ngày 17/10/2026. Form lịch có Cả ngày, ngày bắt đầu/ngày kết thúc, quy tắc lặp và màu theo nguồn. Cả ngày dùng ngày kết thúc loại trừ ở adapter, UI ghi “Đến hết ngày” để không nhầm. Tắt công tắc giữ lại giờ đang nhập. Sự kiện có giờ được phép qua ngày và vẫn được trùng giờ với sự kiện khác.

Lặp lại gồm ngày, tuần/chọn thứ, tháng theo ngày, năm và khoảng lặp tùy chỉnh1–99. Có kết thúc theo ngày hoặc1–999 lần, hoặc không giới hạn; chỉ một điều kiện kết thúc. Ngày31/năm nhuận không tự dời sang cuối tháng. Chuỗi là một sự kiện nguồn với RRULE, không phải một job cho mỗi lần lặp. Đọc các lần xuất hiện trong cửa sổ có giới hạn. Sửa/xóa cần chọn Chỉ lần này hoặc Cả chuỗi, luôn xác nhận lại đích/phạm vi; chưa có tách “lần này và các lần sau”. Quy tắc ngoài tập hỗ trợ phải giữ nguyên và hướng dẫn dùng ứng dụng nguồn.

Màu không là RGB tùy ý áp cho mọi nguồn. Google dùng colorId từ colors.get; nhãn eventLabelId hiện có được giữ nguyên, không sửa danh mục nhãn hoặc thêm scope để đổi màu. Android dùng EVENT_COLOR_KEY có sẵn của đúng account/type; không ghi EVENT_COLOR trực tiếp, không giả sync adapter hoặc thêm Colors row. Không có bảng màu thì dùng màu nguồn và hiện giới hạn rõ. Màu card trong Lens đọc từ nguồn, không giả đã đồng bộ nếu nguồn không nhận màu. Việc render chính xác trong từng ứng dụng/OEM phải có kiểm thử thực, không bảo đảm chỉ từ unit test.

Giữ worker chung tối đa3 job, quota/retry/backoff/jitter, journal và fencing. Fingerprint/payload hash bao gồm loại ngày, giới hạn, lặp, phạm vi/anchor và màu. Contract review v1 giữ timed shape cũ, rich review v2 bắt buộc allDay/endDate và vẫn chỉ mở xác nhận, không tự ghi lịch. Dữ liệu Calendar không gửi AI. Native/provider end-to-end của phần mở rộng phải được nghiệm thu riêng trước khi đánh dấu đạt.
# Device calendar multi-account viewing

### All-device viewing and retained color overlay (2026-10-18)

Google entry flow: the source picker labels native calendars only “Lịch trên máy”. An explicit Google tap checks connection state, starts native account authorization directly for a new connection, or offers Continue with the known account / Use another account. Valid Continue reuses the selected calendar; required renewal pins the known account, while new/other authorization explicitly requests account selection. New authorization uses the actual primary calendar from owned provider metadata, never the first arbitrary list item. Later calendar changes remain available in management. No Lens sign-out or pre-emptive revoke/disconnect is used. Cancellation or failed authorization before a successful exchange preserves the existing link. After exchange has succeeded, a list/selection failure is an honest connected-but-not-ready recovery, not a claim that old credentials were restored.

Confirmed actions reuse Profile's compact top-right FeedbackProvider notice, including a host above the Android calendar Modal: source selection/connection/disconnection, confirmed create/edit/delete and successful manual refresh. A queued request is not success. Multi-account partial completion uses an informational partial count and keeps unresolved results visible. Background sync, repeated polling and restored historical operations do not generate success spam. Per-calendar timezones and native/Google identity separation remain unchanged. Native authorization changes require a rebuilt Android binary; unit/compile checks do not prove a real Google authorization flow.

Compact display refinement: the multi-account creation form no longer shows normal independent-copy/timezone explanatory paragraphs. Independent per-account copies and each calendar's own timezone remain unchanged, with real validation/recovery messages retained. The palette has one localized heading. Native calendar management summarizes connected/watched accounts by distinct email only, not child-calendar names/read-only suffixes or update timestamps. Local-only or missing account metadata use an honest localized fallback, not an invented Gmail address. Event-origin labels, management selection controls and Google connection status are unchanged.

Connecting device calendars now defaults to “Xem tất cả lịch đang bật trên máy”. While enabled, Lens re-reads Android's calendar catalog on provider notifications (debounced), foreground, and manual refresh. It includes native-visible calendars with sync enabled, including later accounts after Android exposes their calendar rows. Local-only calendars do not require an account sync flag. Android login alone does not prove that CalendarProvider has downloaded that account's calendars; Lens cannot bypass native synchronization, account/profile boundaries or permission requirements. No calendar/account IDs are fabricated.

Existing explicit multi-calendar filters remain filtered on upgrade; users can enable all-device viewing in calendar management. Legacy single-calendar connections migrate to all-device viewing. Filtering individual accounts/calendars disables all-device viewing. Missing or hidden calendars are removed from the current all-device agenda; the connection remains active even when no calendars are available, so later native changes can repopulate it. Each event keeps its source identity/email; equal titles/times across accounts remain separate cards.

Automatic discovery is read-only. The existing writable default is kept only while valid; new accounts are not automatically selected for creation. Creation continues to require checked destinations, while edits/deletes remain scoped to the original calendar. This supersedes the historical statement below that discovery never expands watched calendars: that remains true only in filtered mode.

The color picker is an overlay inside the existing event dialog. The form remains mounted but unavailable to touch/accessibility while colors are open. X, Back or backdrop dismiss only the palette and preserve the draft. Equal columns are computed from the bounded dialog/window width before the first frame, including font scaling. Refresh is orange with white icon/text, ten-point corners and at least a 48dp target; existing busy and authoritative quota locks remain unchanged. Native visible/sync metadata requires rebuilding the Android app; automated checks do not substitute for live OEM/provider visual acceptance.

### Source-blue creation and compact controls

Device source selection is a compact account dropdown: Device calendar heading with top-right X, bold Accounts to show, checkboxes on expansion and explicit Save. No introductory Choose calendar copy, all-device switch, default-destination section, permanent Reload/Disconnect, Cancel or footer Close. Dismissal discards unsaved edits. Native catalog still refreshes on entry/foreground/observer; existing all/filtered view configuration and valid stored default retain their validation semantics without visible advanced controls. Creation destinations remain independently checked in the event form. Linked management retains Change calendar and confirmed Disconnect, but not a redundant Google Choose calendar action. Selection never disconnects a source.

New-create dropdown discovers all calendars Android exposes rather than only Lens watched calendars; account checkboxes follow text at the right edge. Read-only groups remain visible/disabled. Only explicitly checked targets receive independent copies; successful destinations join the agenda, discovery alone opts in nobody. Missing device metadata requires user Android sync/setup, not invented Gmail destinations. The color circle opens actual supported source choices: missing target asks to choose an account, palette failure allows retry, disjoint palettes request compatible targets. No fake provider colors.

Refresh has icon+text. Automatic scheduling cooldown does not disable manual refresh on entry. Manual work coalesces with an existing request; actual provider backoff and atomic rolling project/account request budgets remain authoritative. The button disables for active manual work or actual unavailable admission, with compact feedback rather than a persistent retry-time sentence. Known deadlines use server time and monotonic elapsed time; unknown resets are not invented. The automatic scheduler retains its minimum60s spacing. This supersedes the general manual cooldown/countdown wording in E-54: request budgets, not a fixed number of button presses, enforce provider policy. Native local refresh is distinct from cloud quota. Console allocations and provider acceptance are never inferred from tests.

The returning Google account choice has a top-right close icon and two actions: continue with the linked account or use another account. Do not repeat the email above those actions or add settings/footer close controls. Authorization reports its actual opening, account-selection, exchange and primary-selection phases. A confirmed connection returns before the initial event sync finishes; background sync is not reported as completed by the connection notice.

New events select a real supported blue from the active source palette, preferring light blue #90CAF9 and otherwise a supported blue shade; the title swatch shows the actual choice rather than an unselected blue affordance. Multi-account creation maps a shared supported RGB to each account's key. No common blue requires explicit supported color choice; no shared palette/loading/failure blocks colored new-event confirmation with guidance, not fake blue success or raw RGB writes. This supersedes historical source-default new creation below. Edits preserve existing color and frozen recovery requests are not recolored. The color picker has no calendar-default action and uses equal responsive columns.

The main device source summary reads Lịch trên máy without email; source emails remain in destination dropdown/results/event cards. The dashed Create task CTA groups icon/text centrally with symmetric padding. Current create dropdown supports checking multiple connected writable accounts; an old pill screenshot alone does not identify installed bundle or establish a native touch defect. Actual layout/provider/color persistence acceptance remains user-deferred.

Source selection is compact: an accounts dropdown supports checking several accounts and refining individual calendars, showing a mixed state for partial selection; a separate dropdown selects one writable default destination. Changes remain draft-only until Save. The repeating-event scope dialog uses a top-right X, an event context card rather than a bare title, and two explained choices; actual deletion still requires a final confirmation. Event titles are not renamed by the UI.

Chosen event colors are projected from the source account's supported palette and shown with a visible color stripe and subtle tinted agenda card. No palette belonging to another account or default destination is substituted. Unsupported/missing colors fall back to the actual source raw color or neutral theme styling, not invented provider persistence. Signed ARGB and arbitrary source colors have automated projection/contrast checks; actual Android/provider sync and visual acceptance remain deferred to the user. A rebuilt Android binary is required for native color projection changes.

Lens can display a user-confirmed selection of Android calendars from several accounts. The picker groups by actual account name/type, distinct from a calendar's editable display name, and separates local-only/read-only calendars. Selection starts from the existing single-calendar binding when upgrading; other accounts are not silently enabled. Management checkboxes control viewing; the create form has its own collapsed account-checkbox dropdown. Only the optional writable default starts checked. Each checked account receives an independent copy in one concrete writable calendar (choose explicitly if several exist). Two accounts receiving test09:00–10:00 yield two cards, distinguished by source/email, not deduplicated by title/time. Editing/deleting remains bound to each copy's original calendar and identity.

Creation validates all destinations before dispatch and sends sequentially with separate request UUIDs. Results are shown per email; partial successes are retained, never rolled back automatically. Owner-scoped encrypted progress supports explicit manual recovery after app restart, not automatic writes. Confirmed children are skipped; interrupted/unknown inserts use read-only native journal status and are never blindly recreated. A user may explicitly end recovery after checking source calendars; this clears only progress, not events, and warns that an unconfirmed copy may already exist. Progress storage failure blocks dispatch. There is no cross-provider transaction or exactly-once guarantee after a crash. A common supported RGB choice maps to each account's own palette key; without a shared palette only source defaults are offered. Different calendar timezones use the same entered wall-clock time, disclosed in the form. Direct Google OAuth remains single-account and exclusive with device mode; system sync adapters, not new Lens workers/webhooks, sync device accounts to Google. Requires a rebuilt Android binary for preflight/status bridges. Automated tests do not replace user-deferred provider/layout acceptance.

Device reads are bounded to three in flight, with source-scoped failures, foreground/observer/manual invalidation and owner/selection fences. Valid events from other calendars remain viewable when one source fails. Matching title/time is not evidence of duplication: overlapping events from distinct calendars are preserved. Device and direct Google modes remain exclusive to avoid loading the same Google calendar via both adapters. Android's existing sync adapter owns device-to-cloud propagation; the backend Google webhook/worker is not used for device calendars. Selection/settings do not change Android calendar visibility or sync settings. Automated checks are not live provider or UI acceptance; user-deferred real multi-account testing remains required. Account metadata additions require a rebuilt Android binary, not only Metro refresh.

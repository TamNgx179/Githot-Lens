# Danh sách kiểm tra phát hành và vận hành — Githot Lens

Đọc [store coding rules](store-coding-rules.md) trước code. `npm run verify` kiểm source/rules; `npm run release:check` chặn phát hành theo [audit hiện tại](release-readiness.json). Fail release là có chủ ý khi thiếu bằng chứng; không đổi trạng thái chỉ để pass CI. UI/rules refactor chưa thay nghiệm thu native/Play Console.

## Bản cập nhật 0.1.3 / versionCode 4

APK và AAB ký upload nằm trong `releases/0.1.3/`. Email chưa chỉnh sửa không báo lỗi khi focus/blur; nhập sai hoặc gửi form trống vẫn được kiểm tra. Privacy và Terms mở thành trang native riêng, dùng nội dung đóng gói, không tải hoặc mở các nút liên kết ngoài. Help vẫn dùng được trước đăng nhập.

Đã chạy typecheck, 999 kiểm thử logic và 478 kiểm thử UI. Trên Week6: đăng nhập Google, mở Privacy/Terms, cuộn và Back về Hồ sơ; kiểm tiếng Anh nền sáng và tiếng Việt nền tối với chữ 130%. Đã trả cỡ chữ về 100%. Bản QA có 1.308 entry nội dung giống APK release, chỉ khác chữ ký.

APK ký upload đã cài và cold start trên máy API 36 dùng page size thực **16.384 byte**. Đã mở Help/Privacy trước đăng nhập và kiểm chuyển focus giữa hai ô trống không báo đỏ; không có crash trong log quan sát. Preferences khởi tạo SQLite trước màn đăng nhập; lượt này không nghiệm thu lại thao tác ghi lịch, OCR hoặc Google trên máy 16 KB. Đã xóa máy thử và image 16 KB sau kiểm thử theo yêu cầu; giữ nguyên máy Week6. Đã dọn hai artifact 0.1.2 và các bản build trùng, giữ hai file bàn giao 0.1.3.

APK/AAB đạt kiểm cấu trúc ELF 16 KB; APK đạt kiểm alignment, quyền và cờ release. AAB đạt `bundletool validate` và xác minh chữ ký JAR. Cả hai dùng chứng chỉ upload SHA-256 `46f0dac02667353e55914005ec8880fbcc8294c5af11170202ad74b47366216e`. Việc này không thay cho kết quả pre-launch hoặc phê duyệt của Google Play.

| File bàn giao | SHA-256 |
| --- | --- |
| `Githot-Lens-0.1.3-code4.apk` | `4d15ede40d11aadf5a8a24dc233b8673f023ab61b7c8ebae6c55641fb93b598b` |
| `Githot-Lens-0.1.3-code4.aab` | `b439f8ab9f7a8e6ad35de5f1fb367699534a7cc8688743120cfdd93dd830f3d9` |

Admin của Phát đã có trong image trên VPS. Đã bật phục vụ `/admin/` và thêm origin API vào danh sách hiện có; trang trả HTTP 200, API `/v1/admin/status` khi chưa đăng nhập vẫn trả 401. Không đổi tài khoản, role hay MFA. Chưa nghiệm thu thao tác quản trị bằng tài khoản có quyền trong lượt này.

## Lịch sử rà phát hành 19/12/2026 (0.1.2)

Phần hỗ trợ Nam: Help offline EN/VI trong Hồ sơ và trước đăng nhập; CLI kiểm và tổng hợp quan sát JSON/CSV với [10 kịch bản tổng hợp](evaluation/README.md), không điền kết quả giả; policy EN/VI dùng chung nguồn app và Markdown. [Store submission pack](policies/store-submission.md) có mô tả, Data safety, disclosure, App access và hướng dẫn xóa ngoài app. Email hỗ trợ do chủ dự án cung cấp: **minhtam1792005@gmail.com**.

Đã build APK và AAB **0.1.2 / versionCode 3**, package `com.githotlens.app`, target SDK 36, ký cùng chứng chỉ upload. Cả hai đạt kiểm ELF 16 KB; APK đạt ZIP alignment, `debuggable=false` và đối chiếu quyền. AAB có `allowBackup=false`, không thành phần DevLauncher/DevMenu và đạt `bundletool validate`. Bản QA cài cập nhật trên Week6 có 1.308 entry nội dung giống APK release, chỉ khác chữ ký. Người dùng đã đăng nhập Google thành công; Help mở/đóng topic và Back đúng, có kiểm tiếng Anh nền sáng, tiếng Việt nền tối; Privacy mở/đóng riêng. Chưa chạy APK ký upload trực tiếp hoặc kiểm lại trên máy 16 KB. Đã xóa 13 APK/AAB cũ, giải phóng 1.896.765.977 byte.

Kiểm tra độc lập đạt: 999 kiểm thử logic mobile và 480 kiểm thử UI trong lượt đầy đủ cuối; 483 kiểm thử API, 27 kiểm thử CLI đánh giá, 77 kiểm thử công cụ phát triển (2 bỏ qua). Lượt `verify` ban đầu dừng tại API vì Docker chưa chạy; API và công cụ phát triển đã chạy lại đạt sau đó, không ghi nhận toàn lệnh `verify` ban đầu là thành công. Template đánh giá thực chạy có 0 quan sát, không phải 10 ca nghiệm thu đã đạt.

Bổ sung nghiệm thu 19/12: Week6 API36/page size4096, Help font130% đã kiểm tiếng Anh nền sáng, tiếng Việt nền tối, mở rộng/cuộn nội dung, Back về Hồ sơ và đọc offline. Không phát hiện clipping nội dung Help; không cần đổi APK. Hai file ký upload nằm **ngay trong project** tại `releases/0.1.2/`, được chuyển từ output ngoài project và đối chiếu SHA-256 không đổi. Không đưa binary hoặc khóa ký vào commit nguồn.

| File bàn giao | SHA-256 |
| --- | --- |
| `Githot-Lens-0.1.2-code3.apk` | `4ff47f52e80d928857625313d9b00c71037bda7b82eb918e6c2decbeaba27e0e` |
| `Githot-Lens-0.1.2-code3.aab` | `56848ee891dfc3065944792ce07e917dfcdae97cf171075bc25f8359d4b7ee4e` |

Theo chủ dự án, giảng viên dùng tài khoản của thầy để nộp store; nhóm bàn giao APK/AAB. Play Console/App access/Data safety, Play App Signing và pre-launch do tài khoản nộp thực hiện, không coi nhóm đã tự nộp/được duyệt. Bằng chứng artifact16KB đã có; runtime16KB của bản0.1.2 vẫn chưa chạy, không dùng bằng chứng bản cũ thay thế. Các điều khoản provider và vận hành dữ liệu vẫn cần đúng trước khi phục vụ công khai.

VPS đã kiểm qua SSH: API healthy và worker chạy image main `5a26954e690c24be4243d9f9c8102274f04f291d`. Probe chỉ GET hiện báo hai trang public404 và account-links chưa cấu hình; chưa deploy nhánh mới nên đây chưa là lỗi của controller mới. Có [lệnh kiểm public policy sau deploy](../deploy/README.md#kiểm-policy-và-yêu-cầu-xóa-sau-deploy) và 6 test tương ứng; bộ deploy44test đạt khi chạy bằng Git Bash. Không đọc/in ENV hoặc credential trên VPS.

Backend có GET `/v1/public/privacy` và `/v1/public/account-deletion`, không cần đăng nhập, không nhận mật khẩu, không xóa bằng GET. Khi deploy xong, người vận hành kiểm HTML HTTPS thật rồi tự đặt `PUBLIC_PRIVACY_URL`/`PUBLIC_DELETION_URL` trỏ đúng hai trang. Không coi URL đã live chỉ vì route có trong source. Bộ phát hành không tự đổi ENV production.

Cấu hình Gemini Free có hạn chế dữ liệu và GPT qua tài khoản nhóm cần đối chiếu quyền provider cho public service; consent/risk acceptance không thay điều khoản đó. Chủ dự án đã quyết định giữ provider ngày 13/12 nhưng chưa có chứng cứ ủy quyền bổ sung cho cách phục vụ người dùng công khai. Đây vẫn là mục chặn public release, không phải lỗi có thể sửa bằng đổi nhãn checklist.

Giữ các mục Console, OAuth production, kiểm thực tế trên artifact mới và phê duyệt nội dung ở trạng thái chưa xác nhận cho đến khi có bằng chứng. Build APK/AAB ký upload phục vụ kiểm/nộp thử, không là lời bảo đảm store approval. Phần checklist cũ bên dưới là danh sách kiểm, không phải trạng thái nghiệm thu mới nhất.

Ngày 06/10/2026 · Chưa xây dựng hoặc nộp cửa hàng. Danh sách kỹ thuật không bảo đảm được duyệt. Kiểm tra lại nguồn chính thức, bảng quản lý cửa hàng và thư viện thực tế trước nộp. Tạo tài khoản, trả phí, ký thỏa thuận, tải lên hoặc phát hành phải được chủ dự án cho phép.

## Chuẩn bị chung

- [ ] Hồ sơ mới: khai báo tên/phone/address/avatar tùy chọn, mục đích đồng bộ tài khoản; chỉ thumbnail, không gửi AI, có xóa. Avatar BE loại EXIF/GPS; Android photo picker không yêu cầu toàn album/vị trí/danh bạ.
- [ ] FCM: khai báo token thiết bị/dữ liệu SDK và quyền Android 13+, nội dung lock-screen chung; kiểm foreground/background/cold-start/denied/force-stop/token rotation/logout/reset/delete. Không cam kết push đúng giờ hoặc thay polling.
- [ ] UI kiểm English/Tiếng Việt/dark/light/system, font lớn và bàn phím; policy prototype trong app không thay URL chính sách công khai có liên hệ trước phát hành.
- [ ] Native rebuild sau thêm Paper/screens/notifications/photo picker; OAuth/Firebase cùng Android package/project. Không commit google-services hoặc service-account credential; sender dùng ADC runtime. FCM thật chưa được nghiệm thu khi thiếu config.

- [ ] Chỉ định người chịu trách nhiệm thông tin chủ sở hữu, liên hệ, hỗ trợ, thanh toán và khóa ký.
- [ ] Chốt mã ứng dụng và kiểm quyền sử dụng tên/biểu tượng; không sao chép thương hiệu ChatGPT.
- [ ] Chốt đối tượng từ 18 tuổi và thị trường Việt Nam ban đầu theo điều khoản ChatGPT/OpenAI, [điều khoản Gemini](https://ai.google.dev/gemini-api/terms) và [khu vực hỗ trợ](https://ai.google.dev/gemini-api/docs/available-regions). Đánh dấu độ tuổi cửa hàng không thay điều kiện nhà cung cấp.
- [x] Provider cho bản phát hành đã chốt: xem [Quyết định provider](#quyết-định-provider-cho-bản-phát-hành).
- [ ] Chính sách quyền riêng tư, màn consent và Data safety nêu đúng: nội dung gửi tới OpenAI (qua tài khoản ChatGPT của nhóm) và Google Gemini API bản miễn phí, Google có thể dùng nội dung bản miễn phí để cải thiện sản phẩm.

### Quyết định provider cho bản phát hành

Quyết định của chủ dự án ngày 13/12/2026: phát hành chính thức trên CH Play với nguyên cấu hình đang chạy — GPT qua Codex (tài khoản ChatGPT của nhóm, kiểu Hermes Agent) là model chính, Gemini Free qua API là dự phòng chat và embedding RAG. Chủ dự án chấp nhận rủi ro tài khoản ChatGPT bị giới hạn hoặc khóa (điều khoản ChatGPT dành cho người dùng cá nhân, không phải API phục vụ người dùng khác).

Hệ quả và điều kiện đi kèm:

- Khi tài khoản ChatGPT bị khóa hoặc hết lượt, toàn bộ chat/RAG/trích lịch dừng cho tới khi chuyển `AI_PROVIDER=gemini` ([runbook mục 5](runbook-su-co.md#5-hết-quota--tạm-dừng-provider-ai)). Lượt plan ChatGPT là của một người, nên giữ `AI_USER_CALLS_PER_DAY` và theo dõi bằng `quota-status.mjs`.
- Không có SLA: không mô tả trên store là dịch vụ AI ổn định/liên tục.
- Gemini Free: không bỏ được nghĩa vụ disclose. Consent, chính sách và Data safety phải ghi dữ liệu nào gửi tới Google và Google có thể dùng nó. Đối tượng 18+, thị trường Việt Nam; kiểm lại điều khoản Gemini API (khu vực được dùng bản miễn phí) vào ngày nộp.
- Calendar cá nhân không gửi tới AI theo mặc định (giữ nguyên).
- Phương án nâng cấp khi cần: Gemini trả phí (bật billing cho project đang cấp `GEMINI_API_KEY`, đổi `AI_PROVIDER=gemini`, không sửa code) hoặc adapter OpenAI API.
- [ ] Dự trù Google Play, EAS, máy chủ, cơ sở dữ liệu và AI; kiểm phí khi đăng ký: [Google Play](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en).

## Google Play

### Gói ứng dụng và quyền

- [ ] AAB phát hành đã ký, mã phiên bản tăng; tách khóa tải lên và khóa ký Google Play; sao lưu/khôi phục ngoài kho mã, không phát bản phát triển.
- [ ] Mức API đích 36 cho ứng dụng mới/cập nhật; mức Android tối thiểu để cài chọn riêng theo thiết bị. [Yêu cầu API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en).
- [ ] Kiểm đóng gói, căn chỉnh và chạy mọi thư viện riêng nền tảng trên môi trường trang bộ nhớ 16 KB; AAB xây dựng thành công chưa đủ. [Hướng dẫn 16 KB](https://developer.android.com/guide/practices/page-sizes).
- [ ] Bản thật chạy trên máy yếu: mở mới, mất mạng, đọc ảnh/PDF, xác nhận lịch, thu hồi quyền, báo cáo và xóa.
- [ ] Calendar Planned 12/10: kiểm Google create API + webhook/incremental/refetch nhận sửa/xóa; local observer/lifecycle đọc lại. Sửa Google trong app Lịch máy phải chờ OS upload; không SLA realtime, không double-write hoặc hiển thị API/native duplicate.
- [ ] Nhãn tách Google lastSuccessfulSync (chỉ sau provider sync commit), native lastRead và cache stale/pending/unknown. Offline giữ draft, không tự gửi Google write hoặc fallback local; mạng trở lại xác nhận lại.
- [ ] Ưu tiên nhắc hệ thống; nhắc riêng của Lens chỉ đối chiếu khi có thể đọc/xác minh. Nêu giới hạn nếu sửa bên ngoài khi app đóng; không nhân đôi nhắc hoặc tự tạo lại sự kiện.
- [ ] Kiểm quyền đã gộp trong bản cuối: camera/lịch/mạng/thông báo đúng mục đích; không xin toàn album, vị trí, danh bạ, định danh quảng cáo, báo thức chính xác hoặc quyền nền rộng nếu không cần.
- [ ] Điền biểu mẫu quyền theo yêu cầu thực tế của bảng quản lý, không mặc định mọi quyền lịch cần biểu mẫu đặc biệt.
- [ ] Quyền thông báo Android 13+ và giới hạn nhắc việc; không xin báo thức chính xác mặc định.
- [ ] Kiểm quy tắc sao lưu DB/tệp/thông tin xác thực; mã hóa SQLite bổ sung nếu có phải kiểm tương thích riêng.
- [ ] Xác thực Play Integrity tại máy chủ, đúng mã/chữ ký ứng dụng, nội dung và thời hạn; thử bản cài từ Google Play, không chỉ cài trực tiếp.

### Chính sách và thông tin xét duyệt

- [ ] Trang chính sách quyền riêng tư công khai qua HTTPS, không đăng nhập, có liên kết trong ứng dụng; mô tả đúng dữ liệu/AI/mục đích/thời hạn lưu/xóa/liên hệ.
- [ ] Khai báo an toàn dữ liệu xét cả SDK, máy chủ, OpenAI/Codex và Gemini; không chọn “không thu thập” chỉ vì SQLite trên máy. [Khai báo dữ liệu](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).
- [ ] Báo cáo nội dung nguy hại ngay trong ứng dụng, có nơi tiếp nhận và người xử lý thật. [Chính sách nội dung AI](https://support.google.com/googleplay/android-developer/answer/13985936?hl=en).
- [ ] Hoàn tất đối tượng, phân loại nội dung, khai báo không quảng cáo và hướng dẫn truy cập; không quảng bá tư vấn chuyên môn. [Chuẩn bị xét duyệt](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en).
- [ ] Hướng dẫn người duyệt: cài → điều kiện tuổi → đồng ý AI → ảnh mẫu → bản nháp → xác nhận. Không bắt dùng lịch Google cá nhân; giải thích xác thực, khu vực và hạn mức.
- [ ] Mô tả đúng hai nguồn: Google sign-in identity-only, Calendar authorization riêng; BE tạo Google sau confirm, worker chung sync/gia hạn/đối soát, native chỉ nhánh thiết bị. Không bắt user kết nối Google hoặc xin native Calendar permission cho Google API branch.
- [ ] Calendar OAuth production verification/brand/domain/consent video và scope (calendar.calendarlist.readonly + calendar.events.owned), giải thích quyền thực tế; Play review không thay OAuth review. Native exchange có connection attempt single-use/owner; browser nếu dùng có state/redirect allowlist. Không embedded WebView hoặc token URL. [OAuth verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification).
- [ ] Disclosure trước authorization nêu calendar fields gửi/lưu server, sync khi app đóng, retention thực đã kiểm quyền/cache directive (trần nội bộ 7/90 ngày không là quyền lưu), export/disconnect/revoke/deletion; Privacy/Data safety khớp cả SDK/AI. Không tự gửi calendar AI/training, consent không vượt điều cấm provider. [Google User Data Policy](https://developers.google.com/terms/api-services-user-data-policy).
- [ ] Webhook fake/trùng/mất/initial-sync/overlap/orphan channel, 410/pagination/429/worker-Redis outage có test; scheduler 60 giây chỉ due metadata, không sync mọi user. Tổng một consumer ≤3 active, document jobs không starvation; max cache/pages/bytes/quota có số đo.
- [ ] Calendar token mã hóa server/khóa ngoài DB/repo/log/queue; revoke/disconnect khóa generation, dừng watch và dọn cache/jobs với biên nhận. Account deletion dọn Calendar data nhưng không tự xóa Google/OS events. Kiểm ảnh hưởng revoke với Google identity grant cùng project.
- [ ] Android Calendar authorization POC dùng AuthorizationClient/server auth code riêng, granted scopes + connection attempt/owner/replay có test; browser nếu dùng kiểm state/redirect riêng. Không coi OAuth External Testing token 7 ngày là proof production; revokeAccess thu hồi mọi scope của application nên kiểm sign-in grant sau disconnect. [Android authorization](https://developer.android.com/identity/authorization), [token expiry](https://developers.google.com/identity/protocols/oauth2#expiration).
- [ ] Quota/billing thực Cloud Console và rate budget có evidence; test project quota thấp, 403 rate-limit khác thiếu quyền, 409/410 reason/unknown write, SDK retry không nhân job retry. Sync cursor tách viewport/recurring instance, trang rỗng/pagination/cap và renew expiration thật có test; public HTTPS nhận webhook, Compose loopback không đủ. [Quota](https://developers.google.com/workspace/calendar/api/guides/quota), [list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list), [watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch).
- [ ] Bản đầu không thanh toán/quảng cáo; bổ sung sau cần nghiên cứu chính sách riêng, không ẩn rồi bật sau duyệt.

### Kiểm thử và phát hành

- [ ] Thử nội bộ trước, sau đó đợt giới hạn đúng loại tài khoản. Thử nội bộ không thay kiểm thử giới hạn.
- [ ] Tài khoản cá nhân thuộc diện tạo sau 13/11/2023: ít nhất 12 người tham gia liên tục 14 ngày trước xin quyền phát hành; lưu bằng chứng và phản hồi. [Yêu cầu kiểm thử](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en).
- [ ] Bắt đầu tuần 4–5; đủ 14 ngày không tự động được cấp quyền chính thức.
- [ ] Chuẩn bị tên, mô tả, biểu tượng, ảnh giới thiệu, ảnh điện thoại, liên hệ và quyền riêng tư; dùng chức năng thật/dữ liệu mẫu, kiểm kích thước biểu mẫu hiện tại.
- [ ] Xử lý báo cáo trước phát hành, lỗi dừng ứng dụng, không phản hồi và tương thích; máy chủ/hạn mức đủ cho người thử và người duyệt.
- [ ] Phân biệt tải lên, đã nộp, đã duyệt và đã phát hành. EAS Submit không thay việc cấu hình hoặc duyệt. [Hướng dẫn nộp](https://docs.expo.dev/deploy/submit-to-app-stores/).

## Bản đồ dữ liệu để khai báo

Đây là thiết kế, chưa phải biểu mẫu đã hoàn tất. Sau khi có thư viện thực tế phải kiểm dữ liệu truyền đi; định nghĩa thu thập/chia sẻ/xử lý tạm cần xét từng trường hợp.

| Dữ liệu | Trên máy | Ra khỏi máy khi nào | Lưu và xóa dự kiến |
| --- | --- | --- | --- |
| Hội thoại/chữ đã trích | SQLite | Đồng ý gửi → máy chủ → OpenAI qua Codex (chính); Gemini API cho embedding tài liệu RAG và dự phòng chat khi có consent | Local đến khi xóa; chat thường không lưu server; văn bản job cloud theo TTL riêng, AI theo điều khoản |
| Ảnh/PDF gốc/job input | Thư mục riêng | Chọn cloud và đồng ý đúng toàn tệp/subset | Volume tệp riêng; upload dở 15 phút; input/checkpoint dọn khi terminal và ≤24 giờ từ nhận |
| JobId/clientRequestId/state/consent | SQLite + MongoDB; Redis chỉ tham chiếu | Tạo/upload/submit/status/result/cancel/delete | Metadata tối thiểu/tombstone ≤30 ngày, không raw content; owner kiểm từng route |
| Result tóm tắt/bản nháp | Volume tệp riêng → SQLite khi tải | App lấy kết quả đã tiếp nhận sau mở lại | Server 24 giờ sau succeeded và ≤48 giờ từ accepted; local đến khi xóa; không tự ghi lịch |
| Yêu cầu xóa cloud đang chờ | Deletion outbox tối thiểu/SecureStore | Foreground + online gửi trước job mới | Giữ đến xác nhận/hết hạn, không giữ nội dung; offline không báo đã xóa server |
| Lịch thiết bị/busy slots | Calendar Provider/snapshot | Chỉ dữ liệu AI tối thiểu đã đồng ý | Không mirror toàn lịch native server; nhãn đọc trên máy |
| Google Calendar connection/sync/cache | Cache tối thiểu SQLite đúng owner, trong quyền retention đã kiểm | Calendar grant riêng → Google API/BE/worker; chỉ lịch chọn | Token mã hóa; trần cleanup nội bộ 7/90 ngày không vượt điều khoản/cache directive; export/disconnect/delete/backup cleanup có receipt |
| Tiêu đề/thời gian/địa điểm và draft | Google cache hoặc lịch thiết bị/bản nháp | Google API branch có server data; AI cần consent riêng, không note/attendees/attachments mặc định | Privacy/Data safety không còn nói calendar chỉ local; backup/TTL chặn read và cleanup kiểm thực tế |
| Sự kiện/dấu thao tác | Nguồn Google/OS và operation journal đúng owner | Ghi đúng một provider sau confirm | Xóa Lens/ngắt kết nối không tự xóa Google/OS events; không báo saved trước xác minh |
| Định danh/khóa xác thực | SecureStore/mã nền tảng | Máy chủ và dịch vụ xác thực hệ điều hành | Theo vòng đời hoạt động; đề xuất hết hạn sau 90 ngày không hoạt động |
| Địa chỉ mạng/thông tin kỹ thuật/mức dùng | Máy chủ | Kết nối bình thường | Nhật ký 30 ngày; yêu cầu kiểm chứng ngắn hạn 120 giây |
| Đoạn trả lời báo cáo | Chờ trên máy → máy chủ | Người dùng đồng ý báo cáo | 30 ngày, mã yêu cầu xóa; không toàn bộ hội thoại |
| Bộ nhớ/pin/nhiệt/mạng | Quyết định trên máy | Không mặc định gửi cấu hình phần cứng | Đo kiểm bằng dữ liệu mẫu |
| Thông tin lỗi ứng dụng | Theo SDK được chọn | Nếu thêm SDK phải cập nhật khai báo | Loại nội dung/khóa/ảnh nhạy cảm, công bố thời hạn thực |

Không quảng cáo hoặc theo dõi hành vi mặc định. Đọc chữ trên máy không chứng minh SDK không có kết nối kỹ thuật: kiểm tài liệu và mạng. Định danh bản cài ẩn danh không tự động được coi là dữ liệu không liên kết.

### Các màn hình xin sự đồng ý

1. AI: nhà cung cấp, đơn vị vận hành, nội dung, mục đích, thời hạn lưu, tuổi; nút đồng ý hoặc chỉ dùng trên máy, không đánh dấu sẵn.
2. Cloud tài liệu: xem nội dung/tệp/trang/dung lượng/mạng, nhà vận hành + AI provider đang bật (Gemini/OpenAI), mục đích và TTL; chọn/từ chối riêng. Nếu upload toàn PDF phải nói toàn tệp, không giả chỉ vài trang. Nêu sau 202 worker có thể chạy khi app đóng; trước đó upload dở không bảo đảm. Đổi dữ liệu/nhà cung cấp cần hỏi lại.
3. Đọc lịch: quyền OS khác đồng ý gửi AI; bận/rảnh mặc định, tiêu đề/ghi chú tự chọn.
4. Báo cáo: xem đoạn trả lời, lý do và che dữ liệu trước gửi; có mã sau xác nhận tiếp nhận.
5. Hủy/xóa: phân biệt local, chờ gửi lệnh cloud, cancel_requested, đang dọn, đã dọn và hết hạn. Dữ liệu server có thể còn xử lý khi app offline; lịch OS và nội dung đã gửi provider không tự thu hồi. Gỡ/cài lại mất quyền/tham chiếu cũ, server dọn theo TTL.

Lưu phiên bản/thời điểm/phạm vi đồng ý; thu hồi làm yêu cầu chờ mất hiệu lực. Không quảng cáo AI hoàn toàn không mạng, mã hóa đầu cuối hoặc đã đồng bộ Google khi chưa có bằng chứng.

## Vận hành và hỗ trợ

### Cổng phát hành cho cloud job

- [ ] API và worker là hai process/container; chỉ 1 worker instance consumer, `concurrency: 3`; thử ≥12 job không vượt 3 active, instance trùng bị chặn và CD không chạy hai consumer. CPU/RAM, health/heartbeat/restart/graceful shutdown và deadline được kiểm thật; không processor trong API.
- [ ] Test upload dở, mất response create/submit, đóng app sau 202, tải result lặp, hủy/xóa/revoke offline và output muộn; không chỉ mock API.
- [ ] Mọi route job kiểm owner userId/session; proof/auth/credential không đưa vào queue. JobId không là mật khẩu; status/result không qua cache công khai.
- [ ] MongoDB job/outbox/lease/tombstone đã migration/backup metadata; Redis AOF/noeviction/private network và volume tệp riêng có quyền filesystem; không public dashboard/Redis/DB/thư mục tệp.
- [ ] Input/checkpoint/result/provider file có hạn truy cập/dọn; cleanup/reconciliation hoạt động khi Redis ngừng và cảnh báo backlog; kiểm tệp mồ côi/upload dở nếu có. Không backup raw nội dung tạm dài hạn.
- [ ] DB commit ↔ enqueue crash, stalled/worker restart, expired, quota/budget và duplicate được kiểm. Không quảng cáo bảo đảm thành công/exactly-once hoặc luôn chạy khi VPS ngừng.
- [ ] Đường dẫn tệp nội bộ, tên tệp, raw provider errors, payload/result không lọt vào queue/log/crash SDK/ảnh dashboard. Metrics chỉ metadata giả danh và thời gian/lượng dùng.
- [ ] Policy/Data safety phản ánh **lưu cloud tạm để lấy kết quả sau**, không mô tả mọi xử lý là chỉ trên máy hoặc chỉ forwarding không lưu. Xét phân loại dữ liệu theo hành vi/SDK/storage/provider thực tế, không mặc định miễn khai báo vì TTL ngắn.
- [ ] Nút xóa job và xóa tất cả có biên nhận/trạng thái offline, credential tối thiểu đến hoàn tất; chỉ báo đã xóa server sau kiểm. Có account: xóa user/profile/identity/session/cloud qua receipt, không chỉ dữ liệu bản cài.
- [ ] Hướng dẫn người duyệt có PDF/text tổng hợp, jobId sau tiếp nhận, đóng/mở app và trạng thái result/expiry; không bắt upload tài liệu cá nhân. Calendar drafts xác nhận từng sự kiện và chọn Google/local; có demo local không cần Google riêng của reviewer.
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

### Cổng Calendar policy và quota

- [ ] AC-20: cooldown refresh tối thiểu 60s phía server dùng chung thiết bị; budget user/Google/project tính mọi page/retry, webhook coalesce, backoff hữu hạn tôn trọng Retry-After, breaker và Redis outage fail closed. Hết quota không spinner/retry vô hạn hoặc countdown giả; cache hợp lệ/local dùng được, draft không auto gửi khi hồi phục.
- [ ] AC-21: disclosure trong luồng trước consent, Privacy có Limited Use; export dữ liệu đang lưu đúng owner/phạm vi, xóa token/cache/dẫn xuất và restore không hồi sinh. TTL 7 ngày/90 ngày là trần nội bộ, phải giảm/tắt persistent cache nếu quyền/điều khoản/cache directive không cho phép.
- [ ] Calendar không gửi AI/RAG mặc định, không training model chung; chặn dữ liệu Calendar cá nhân tới Gemini API unpaid. Paid API không là consumer subscription hay zero retention; review riêng provider/purpose/consent trước bật.
- [ ] AC-22: chủ dự án lưu bằng chứng đọc đúng Console ToS [Calendar](https://console.cloud.google.com/tos?id=calendar) và [universal](https://console.cloud.google.com/tos?id=universal), phiên bản/ngày/đơn vị chấp nhận. Công cụ chưa đọc được hai trang này; public policy không thay nội dung Console. Kiểm quota/billing thực, verified domain/homepage/privacy, client type và project dev/staging/prod riêng, consent scopes và verification tương ứng.
- [ ] Runbook sự cố dữ liệu/credentials có người phụ trách, chặn access/rotate/revoke/cleanup và thông báo đúng policy; Workspace yêu cầu báo Google nhanh khi biết/nghi ngờ truy cập trái phép, trước thông báo công khai. Không nội dung lịch/token trong logs hoặc audit cho admin.

Nguồn: [API Terms](https://developers.google.com/terms), [Workspace policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), [OAuth policy](https://developers.google.com/identity/protocols/oauth2/policies), [quota](https://developers.google.com/workspace/calendar/api/guides/quota), [Gemini terms](https://ai.google.dev/gemini-api/terms). Checklist không thay review pháp lý hoặc bảo đảm store duyệt.

### Cổng nghiệm thu MongoDB và volume riêng

- [ ] MongoDB replica set đã POC transaction job/outbox/quota; không public cổng DB, có auth và kiểm restore metadata. Một node trên cùng VPS không là HA.
- [ ] API/worker mount volume riêng đúng quyền; không phục vụ bằng static URL, không cho client chọn path; kiểm path traversal/symlink, disk full, orphan và crash giữa ghi tệp/commit DB.
- [ ] TTL metadata không xóa trước biên nhận cleanup; API chặn expired ngay, worker dọn tệp trên volume và provider file. MongoDB TTL không được dùng thay cleanup filesystem.
- [ ] Policy phản ánh file cloud tạm trên VPS dù không dùng object storage; không backup raw content dài hạn, có cảnh báo dung lượng và shared-host failure.

## Gate admin, DB và CD trước phát hành

Chi tiết: [admin](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules), [rollback](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules), [MR/PR](../CONTRIBUTING.md).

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

### Native Calendar, attachment và provider rollout gates

- [ ] AC-23 native thật: quyền đọc/ghi độc lập và auto-reset/revoke, source Google/Exchange/local đúng; intent cancel/no handler/đổi đích không saved giả, account/ID/work-profile/recurrence/all-day/unknown insert/reminder partial không mất/trùng event. Không sync adapter hoặc can thiệp OS sync.
- [ ] AC-24 thiết bị yếu/trung/mạnh có số liệu time/RAM/pin/bytes/draft latency; lowMemory/thermal/saver thắng tier, không cloud ngầm. Không khẳng định emulator thay mọi OEM/thiết bị thật.
- [ ] AC-25 UI “Tối đa 3 tệp • 25 MB/tệp” và quota/upload lock có thao tác remove/local; FE/BE bytes/count/MIME/stream/pixels/pages/cancel/disk + multi-device atomic reservation đúng. Chấp nhận tệp không đồng nghĩa đủ model context; không tải75MB vào RAM hoặc upload free trước eligibility.
- [ ] AC-27 Codex (dùng cả cho bản store theo quyết định 13/12/2026): 20 câu hỏi chuẩn chạy được với cả Gemini và Codex, có số đo so sánh; credential Codex không có trong repo/log/AAB; đường lui sang Gemini đã thử.
- [ ] AC-26 Gemini Free dùng cho bản phát hành theo quyết định 13/12/2026: consent/chính sách/Data safety nêu rõ việc gửi và cách Google dùng dữ liệu bản miễn phí; không gửi Calendar cá nhân tới AI theo mặc định. Tuổi/khu vực/provider/model/quota/terms thật được chủ dự án duyệt. Dự phòng Gemini có consent đúng provider/payload; Codex và Gemini cùng hết lượt thì pause, không fallback safety/partial/index ngầm. Groq không dùng.
- [ ] Privacy/Data safety mô tả lịch máy và transfer sang app Lịch/AI đúng flow, xét ngoại lệ user-initiated theo policy; không tự khai “không thu thập/chia sẻ” vì tên tính năng local. Provider file deletion/TTL48h không thay cleanup Lens24h; evidence cleanup không cam kết xóa provider safety logs trái điều khoản.


- [ ] In-app account deletion và web resource yêu cầu xóa cho Play, link store/policy đúng; account data retention/deletion exceptions minh bạch.
- [ ] Email/profile/userId/session và OAuth identity bổ sung Data safety; không dùng khai báo không account cũ.
- [ ] Riêng Google login native Credential Manager: Android OAuth package/SHA-1 và Web Client ID audience; rebuild development binary, test nonce/audience/issuer/expiry/cancel/replay/app kill thật. Không client secret/callback BE cho native sign-in. Không Calendar/Gmail/Drive scope trong sign-in hoặc Google token trong URL; Calendar authorization kiểm riêng theo checklist phía trên. Domain .example phải thay domain thật.
- [ ] Email HTTPS bridge + fragment + custom scheme trên cold/warm start, scanner GET không consume; verify/reset expired/resend và SMTP delivery thật. Kiểm intro/Reduce Motion/form 30–70/keyboard/máy nhỏ; web preview không thay test native.
- [ ] Password reset/verify email delivery/refresh rotation/revoke/RBAC/cross-user local isolation được kiểm; có review access instructions an toàn.
- [ ] Test Auth API/MongoDB đã chạy không thay bằng chứng native/Google-SMTP thật/UI/xóa dữ liệu toàn sản phẩm; readiness auth-api không là store-ready.
# Bản nguồn 0.1.4 / code 5: tải và cập nhật Android

Đợt UI Chat/Tài liệu có thêm trang tải `/download`, manifest `/download/latest.json` và thẻ kiểm tra cập nhật trong Hồ sơ. Cấu hình mặc định `play` chỉ mở Google Play. APK phát trực tiếp cần build với `EXPO_PUBLIC_RELEASE_CHANNEL=direct`; lần cập nhật đầu từ 0.1.3 dùng link tải ngoài vì bản cũ chưa có thẻ cập nhật.

Gói mới phải cùng `com.githotlens.app`, chữ ký tương thích bản đã cài và `versionCode` cao hơn. Người dùng cài đè, không gỡ app; Android vẫn yêu cầu xác nhận cài. Bản Play không có cơ chế tự cài APK và không xin `REQUEST_INSTALL_PACKAGES`. Không thể đổi từ một bản ký debug/khác chứng chỉ sang bản upload chỉ bằng đổi tên APK.

Chuẩn bị thư mục phát hành bằng `scripts/release/publish-android.mjs` theo [hướng dẫn deploy](../deploy/README.md). Công cụ kiểm manifest/alignment bằng Android SDK, xác minh chữ ký với fingerprint công khai đã chọn, copy snapshot APK và công bố manifest cuối cùng. `/download` chỉ phục vụ đúng artifact đã kiểm hash, không phục vụ AAB, khóa ký hoặc nội dung khác. Các endpoint cần deploy backend và mount thư mục riêng chỉ đọc; nguồn mới không có nghĩa URL live đã hoạt động.

Chưa ghi nhận nghiệm thu native nâng bản, build APK/AAB mới hoặc URL production trong mục này. Chỉ cập nhật kết quả sau khi có bằng chứng thực tế; các artifact cũ bên trên vẫn là kết quả của các lượt trước.

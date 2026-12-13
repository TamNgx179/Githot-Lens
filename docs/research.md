# Nghiên cứu và tính khả thi — Githot Lens

## Google Calendar API — đối chiếu 12/10/2026

Đã đọc [overview](https://developers.google.com/workspace/calendar/api/guides/overview), [quota](https://developers.google.com/workspace/calendar/api/guides/quota), [downloads](https://developers.google.com/workspace/calendar/api/downloads) và [API v3 reference](https://developers.google.com/workspace/calendar/api/v3/reference). Giữ REST v3 + webhook, không Apps Script/CalDAV/MCP service hoặc worker mới. Danh sách phương thức và query nằm trong architecture Luồng 5; nghiệp vụ/edge cases ở spec, không sao chép toàn reference vào docs.

| Kết quả kiểm | Quyết định Lens |
| --- | --- |
| Webhook không event body/không delivery tuyệt đối, channel không tự renew | Durable sync request, worker đọc API; đối soát dự phòng và foreground refetch, không hứa realtime. |
| Sync token không tương thích viewport filter; recurring master khác instance | Sync event gốc riêng, read range 31 ngày riêng; đủ pagination và invalidate range cache theo revision. Không tăng collection theo tháng/user. |
| OAuth owned cho phép nhiều hơn UI create và nhiều hơn một lịch đã chọn | BE khóa owner/calendar đích; giải thích quyền thực tế. Không thêm calendars.get/freebusy.query khiến mở rộng scope. |
| google-auth-library 11.1.0 đã có ở backend | REST adapter + DI, scoped auth; chưa thêm googleapis/package recurrence. POC xác nhận native AuthorizationClient/server code trước implementation. |

Quota công bố mới: 10.000 request/phút/project, 600/phút/user/project; áp dụng mới từ 01/05/2026, project dùng API trong 11/2025–04/2026 có thể giữ mức cũ. Ngưỡng billing ngày công bố 1.000.000 request/project; Google thông báo thay đổi phí sau đó trong 2026 với thời gian báo trước, không kết luận miễn phí vô hạn hoặc vượt ngưỡng là hard stop. Chưa đọc Cloud Console project Lens nên quota/billing thực tế chưa xác nhận. Có giới hạn vận hành ghi nhanh vào cùng lịch ngoài quota request. [Quota](https://developers.google.com/workspace/calendar/api/guides/quota).

Thông số Lens đề xuất, không phải giới hạn/SLA Google: maintenance tick 60 giây chỉ DB due; reconcile khởi điểm 15 phút ±25% jitter cho connection active. POC phải đo initial/rebuild trên lịch lớn, trang/request/bytes, webhook-to-cache latency, quota/retry và fairness với document jobs; cap vượt phải báo chưa đầy đủ, không ready giả. Test project quota thấp, không cố gây quá tải production.

External OAuth Testing với Calendar scope có refresh token hết hạn sau 7 ngày; phân biệt với cache 7 ngày không dùng và TTL watch mặc định 7 ngày. Native revokeAccess thu hồi mọi scope đã cấp cho application, không chỉ scope truyền vào; kiểm ảnh hưởng identity trước phát hành. AuthorizationClient/native server code và browser callback là hai topology, không áp state/redirect của browser lên SDK một cách giả định. [OAuth expiry](https://developers.google.com/identity/protocols/oauth2#expiration), [Android authorization](https://developer.android.com/identity/authorization), [watch TTL](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch).

Nếu mở rộng edit/delete sau MVP: kiểm If-Match/412 và quyền organizer; patch tốn 3 quota units, batch không giảm số request tính quota. Không implement các API này chỉ vì có trong reference. [Patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch), [batch](https://developers.google.com/workspace/calendar/api/guides/batch).

## Calendar policy và admission — đối chiếu 12/10/2026

Hai URL Console [Calendar ToS](https://console.cloud.google.com/tos?id=calendar) và [universal ToS](https://console.cloud.google.com/tos?id=universal) chưa đọc được bằng công cụ; không suy ra đã đọc/chấp nhận chính văn. Chủ dự án phải đối chiếu bản thực và lưu ngày/phiên bản trước production.

| Căn cứ công khai | Yêu cầu đưa vào Lens |
| --- | --- |
| [Google API Terms §2/5/8](https://developers.google.com/terms) | Không né quota; export dữ liệu Google đang lưu để chuyển sang ứng dụng khác; quyền nội dung/cache directive giới hạn sao chép/lưu. Trần 7 ngày không tự cấp quyền caching; dừng API/dọn cache khi chấm dứt theo điều khoản. |
| [User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) | Mục đích rõ, scope tối thiểu, Privacy công khai đúng luồng dữ liệu; bảo vệ truyền/lưu và giới hạn sử dụng/chia sẻ. Không bán dữ liệu hay dùng cho quảng cáo. |
| [Workspace policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) | Disclosure trong app trước consent; public Limited Use statement. Không training/cải thiện model chung bằng dữ liệu Workspace/dẫn xuất, không admin đọc đại trà. Encrypt credentials/data; incident báo Google nhanh khi biết/nghi ngờ truy cập trái phép, trước công bố. Không suy mọi Calendar scope đều cần CASA. |
| [OAuth policy](https://developers.google.com/identity/protocols/oauth2/policies) | Đúng client type, project dev/staging/prod riêng, contact/domain/homepage/privacy thật; không embedded webview, scope verification theo phân loại/exemption áp dụng. |
| [Gemini terms](https://ai.google.dev/gemini-api/terms) | Unpaid không nhận thông tin cá nhân/nhạy cảm/bí mật: chặn Calendar cá nhân. Paid API gắn project active billing, không là gói Gemini consumer; không dùng prompts/responses để cải thiện sản phẩm/model nhưng vẫn có safety/legal logging. Kiểm tuổi 18+, khu vực và provider eligibility trước mở AI; paid không tự đủ điều kiện consent/Workspace. |

Quyết định Lens, không phải quy định Google: refresh ≥60 giây theo connection/calendar atomic phía server, bucket user/Google principal/project tính cả pages/retries và budget headroom. Webhook coalesce và dirty durable, không chặn acceptance vì cooldown. Rate-limit retry 60→120→240→300 giây + jitter và Retry-After, tối đa 3 attempts/request lỗi rồi pause; budget ngày cạn/reset chưa biết thì quota_paused, không hứa 60 giây hồi phục. Shared limiter mất thì fail closed; cached/local dùng trong quyền retention, draft không auto gửi. POC phải đo fairness/recovery và test quota thấp; chi tiết BR-33–37/E-54–59/AC-20–22, không đổi runtime trong lượt docs này. [Quota guide](https://developers.google.com/workspace/calendar/api/guides/quota).

## Native Calendar, device adaptation và Gemini/Groq — 12/10/2026

- Android Calendar Provider chứa nhiều nguồn, không đồng nghĩa local-only; local account không sync, Google/Exchange phụ thuộc OS/provider. READ/WRITE direct access và Intent INSERT không quyền là hai đường khác nhau; Lens cần permission đọc để có lịch trong app nhưng intent return không chứng minh lưu. Không tạo sync adapter/calendar mới trong MVP. [Provider](https://developer.android.com/identity/providers/calendar-provider).
- Native all-day direct insert yêu cầu UTC midnight; Instances trả occurrence trong range, calendar có access/reminder capabilities. Observer chỉ signal có thể URI null, lifecycle cần refetch; Work profile tuân DevicePolicy, không hứa OEM giống nhau. [Events](https://developer.android.com/reference/android/provider/CalendarContract.Events), [Instances](https://developer.android.com/reference/android/provider/CalendarContract.Instances), [Calendars](https://developer.android.com/reference/android/provider/CalendarContract.Calendars), [Observer](https://developer.android.com/reference/android/database/ContentObserver).
- Permission có thể auto-reset; kiểm mỗi operation và degrade khi denied, không nag/bypass. Calendar core phải mô tả trên store; dữ liệu local chỉ xử lý tại máy không là collection, nhưng transfer sang app/provider/AI phải xét sharing và ngoại lệ user-initiated theo đúng data flow, không mặc định “không thu thập”. [Android permission](https://developer.android.com/training/permissions/requesting), [Play User Data](https://support.google.com/googleplay/android-developer/answer/10144311), [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469).
- Device tier theo hình user gửi là giả thuyết Lens: yếu ≤4GB, trung >4–8GB, mạnh >8GB; runtime lowMemory/available RAM/thermal/saver thắng tier. Không đoán nhiệt °C từ thermal status, không giả pin % chính xác thành benchmark. Tuần tự trước, max2 page tasks sau số đo; local/cloud consent độc lập eligibility. [MemoryInfo](https://developer.android.com/reference/android/app/ActivityManager.MemoryInfo), [Thermal API](https://developer.android.com/games/optimize/adpf/thermal). E-65/AC-24 quy định benchmark theo tier, không cam kết full-resolution/full-parallel chỉ vì RAM lớn.
- Gemini Free demo-only ở giai đoạn này: unpaid có cải thiện sản phẩm/ML và human review, điều khoản không cho gửi personal/sensitive/confidential info. Tuổi18+/region eligibility cần kiểm; không gọi redaction/checkbox là bảo đảm compliance. Quy tắc khu vực/billing có khác biệt nên chốt thực account trước phân phối, không public private-data production bằng Free. [Terms](https://ai.google.dev/gemini-api/terms?hl=en).
- Gemini quota project không key, RPM/TPM/RPD theo model/tier thật; RPD reset midnight Pacific (timezone America/Los_Angeles, không 00h VN), capacity không guaranteed. Lens cooldown phút chỉ giải burst, không chữa hết ngày; API429 cần classify/retry hint. [Limits](https://ai.google.dev/gemini-api/docs/rate-limits).
- Trần25MB/3 attachments là Lens không là quota Gemini: Files API có vòng đời48h và delete riêng; PDF capability cao hơn Lens nhưng context/token thực vẫn giới hạn. 25MB có thể vượt inline request khi cộng prompt/base64; chọn transport theo capability, không ép inline, theo dõi upload/processing/error/expired/cleanup và không upload private lên Free. [Files](https://ai.google.dev/gemini-api/docs/files), [PDF](https://ai.google.dev/gemini-api/docs/document-processing). Lens vẫn50 trang và TTL riêng, không chờ48h thay cleanup24h.
- Groq inference không giữ customer data mặc định nhưng có reliability/abuse exceptions đến30 ngày; ZDR có controls cần xác nhận org, không suy “Free=zero retention”. Không bật batch/fine-tuning cho fallback. Dữ liệu retained tại US; consent/privacy phản ánh transfer. [Data](https://console.groq.com/docs/your-data), [Terms](https://groq.com/terms-of-use). Quota org/model và retry/reset headers phải kiểm Console thực; Groq cũng hết thì pause. [Limits](https://console.groq.com/docs/rate-limits). Lens chưa chọn model/token/context/modality thật, nên không hứa raw PDF/vision hay RAG embedding thay thế được.

Scope user chốt 12/10/2026 (cập nhật 13/12/2026): model chính là GPT qua Codex theo cách Hermes Agent (xem mục dưới), dự phòng là Gemini Free qua API (kèm embedding RAG); Groq không dùng, phần research Groq ở trên chỉ để tham khảo. Không tự triển khai agent runtime hay giả auth. 25MB=25.000.000bytes, 3/tin nhắn, cloud5 file-jobs/ngày/user và reserve batch nguyên vẹn theo spec. Source vẫn chưa AI/native calendar runtime; các quyết định cần POC và evidence, không docs là nghiệm thu.

## UI và push — research 09/10/2026

- Tối ưu local: máy RAM 16 GB có lúc còn khoảng 0,84 GB trống; AVD dùng SwiftShader. Chuyển Medium_Phone_2 sang GPU host, xác nhận GLES NVIDIA RTX 3060; giảm 1080×2400/420dpi xuống 720×1600/280dpi giữ kích thước dp, giữ RAM AVD 2 GB và toàn bộ userdata. Dừng một Gradle daemon IDLE; không dừng DB, tunnel mail hoặc container project khác. Theo [Android Emulator acceleration](https://developer.android.com/studio/run/emulator-acceleration), host dùng GPU thật; nếu driver gây lỗi hình/crash thì đổi lại software/auto. Đây là chỉnh local, không cấu hình sản phẩm.
- Lucide import theo từng subpath icon, không barrel catalog. Rà dependency không tìm được package an toàn để gỡ: vector-icons được Paper tham chiếu; react-dom/react-native-web/lottie-web dùng preview; Nitro/SVG/Screens là native dependencies. Không prune toàn Docker: chỉ xóa 5 image Optibot đã định danh, không volume/container của project khác. Image có thể build lại từ source; không khẳng định xóa image sẽ giải phóng RAM vì image không chạy.
- Kiểm lại cleanup: `verify:frontend` exit 0 (51 test/10 suite và TypeScript); regression kiểm subpath icon có file runtime thật (alias TypeScript không đủ), layout căn giữa và không logout-all UI. Backend readiness `ready`; máy ảo boot_completed=1, 720×1600/280dpi, GLES RTX 3060; app đã nạp và xem Profile trong IDE. RAM trống thời điểm sau kiểm khoảng 1,84 GB, có dao động; chưa đo FPS nên không tuyên bố hết lag hoàn toàn.

- Bộ icon chốt [Lucide React Native](https://lucide.dev/guide/react-native/getting-started) 1.54.0 (ISC), dùng `react-native-svg` hiện có và `AppIcon` chung cho Paper, auth, tab và profile; giữ logo Google chính thức. Không lấy icon Flaticon cần attribution. [Native Stack](https://reactnavigation.org/docs/native-stack-navigator/) 7.20.0 tách Edit profile khỏi tab; [Animated](https://reactnative.dev/docs/animated) tạo nút chọn trượt và [AccessibilityInfo](https://reactnative.dev/docs/accessibilityinfo) kiểm Reduce Motion. Không thêm bộ styling thứ hai.
- Kiểm tra bản redesign: `verify:frontend` (cwd project Githot Lens) exit 0, TypeScript và 47 test/9 suite đạt; harness validator exit 0, `git diff --check` exit 0. Metro nạp bundle thành công sau restart; đã xem Profile, mở/quay lại Edit profile không có tab và chuyển Dark/VN trên máy ảo nhúng Android Studio. Chưa nghiệm thu lưu ảnh/thông tin mới, đổi mật khẩu, font lớn hoặc gửi FCM thật trong lượt kiểm UI này.

Kiểm dependency local `npm audit --omit=dev` vẫn báo 23 mục (16 high, 7 moderate), chủ yếu chuỗi Expo/Metro/React Native/Google native hiện có. Không tự `audit fix --force` hoặc nâng major; cần đánh giá reachability và pin/patch upstream riêng trước store. Build/test đạt không có nghĩa dependency đã an toàn production.

- [shadcn/ui](https://ui.shadcn.com/docs) là cách phân phối source component web, không mang DOM sang React Native. [React Native Reusables](https://github.com/founded-labs/react-native-reusables) là lựa chọn gần shadcn, nhưng thêm migration styling. Người dùng chốt [React Native Paper](https://oss.callstack.com/react-native-paper/) 5.15.3 với StyleSheet hiện có, React Navigation custom tab bar theo [docs](https://reactnavigation.org/docs/bottom-tab-navigator/).
- Tham khảo [Vercel React Native skills](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-native-skills) về native navigation/safe-area/touch/performance và [frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) về hierarchy/tokens. Đây là tài liệu nghiên cứu, không tự cài skill hoặc chạy mã từ repository bên ngoài.
- [Figma UI kits](https://help.figma.com/hc/en-us/articles/24037724065943-Start-designing-with-UI-kits) cho Material 3 là tham chiếu component; [Figma MCP](https://github.com/mcp/com.figma.mcp/mcp) lấy context design file, không tự sinh thư viện RN. Plugin đã được đề xuất nhưng chưa kết nối; không có private Figma file nên không khẳng định đã đọc/chỉnh file Figma.
- Người dùng chốt Orange & Cream để đồng bộ màu cam Auth; ảnh mẫu chỉ tham khảo bố cục tab, không lấy tím. Tokens chung trong shared/preferences/palette.ts, kể cả secondary/surface/elevation để tránh Paper mặc định còn tím. Contrast được kiểm bằng test cho primary/onPrimary và text/surface ở cả hai mode; vẫn cần kiểm font lớn/system/dark trên máy. Đây là bộ màu của sản phẩm, không tự gọi là “chuẩn công ty”.
- [Expo notifications](https://docs.expo.dev/push-notifications/sending-notifications-custom/) hỗ trợ native FCM token/direct sender; [Expo Push](https://docs.expo.dev/push-notifications/overview/) vẫn dựa FCM trên Android. Chọn trực tiếp FCM vì Android-only, giảm một gateway; không có bằng chứng đây là thị phần lớn nhất hay luôn tốt hơn. [firebase-admin sender](https://firebase.google.com/docs/cloud-messaging/send/admin-sdk) dùng ADC/server credentials, không gửi credential xuống app. firebase-admin yêu cầu Node ≥22; runtime hiện phù hợp.
- FCM là best effort, không cron/calendar sync và không thay queue bền vững. Worker notify hook/outbox/retry/dedupe là mục tiêu, vẫn một consumer concurrency 3. Hiện chỉ API thiết bị + service sender và tests boundary mock; chưa provider delivery/device acceptance.


Ngày đối chiếu: **06/10/2026**. Dựa trên PDF 1.1 và tài liệu kỹ thuật chính thức bên dưới. Chưa cài thư viện, thử mã riêng nền tảng hoặc tạo tài khoản/thanh toán. Có chức năng trong tài liệu không đồng nghĩa toàn bộ hệ thống đã chạy được.

Địa chỉ tài liệu “mới nhất” có thể đổi. Khi triển khai phải cố định phiên bản và lưu kết quả thử.

## Kết luận đề xuất

### Quyết định 12/10/2026: Google API và lịch thiết bị tách nguồn (Planned)

Người dùng chốt thay Calendar native-only bằng Calendar OAuth/API riêng, webhook và scheduler dự phòng; chưa có runtime. Giữ OCR/PDF/thích ứng, Auth identity-only, NestJS monolith + MongoDB/Redis và một worker consumer chung concurrency 3. Không thêm microservice/package/consumer chỉ cho lịch. MVP một Google connection và một owned calendar; local vẫn dùng được khi từ chối kết nối. Đây là bổ sung so với PDF, không tuyên bố đã nghiệm thu.

Google connected: tạo qua BE/API sau confirm; sync trực tiếp khi foreground/vào lịch/làm mới. Webhook HTTPS chỉ báo thay đổi, không có event body/không bảo đảm nhận 100%; handler chung lấy incremental pages bằng syncToken, 410 rebuild cache riêng. Scheduler 60 giây chỉ xét nextRenewAt/nextReconcileAt/retry due, không polling mọi user; quota/cooldown/jitter/lease và chống starvation cần POC. [Google push](https://developers.google.com/workspace/calendar/api/guides/push), [incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync).

Lịch thiết bị: Calendar Provider + ContentObserver active và lifecycle refetch, query native ngoài UI thread; không scheduler mobile. Lens không ghi thêm bản native của Google event hoặc sao chép local sang Google. Sửa Google qua app Lịch Android vẫn chờ OS upload, không SLA realtime. Bản API của lịch đã kết nối ưu tiên, loại native duplicate khi mapping chắc; không merge theo title/time. [Calendar Provider](https://developer.android.com/identity/providers/calendar-provider).

Calendar authorization không dùng Google sign-in ID token để gọi Calendar; SDK/redirect/code exchange còn cần POC. Scope dự kiến calendar.calendarlist.readonly + calendar.events.owned, không full calendar; token mã hóa server, incremental consent, disconnect cleanup/owner/generation tests. OAuth verification riêng với Play review; Privacy/Data safety cập nhật server calendar cache/background sync/retention và AI consent. [Scopes](https://developers.google.com/workspace/calendar/api/auth), [OAuth best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices), [verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification).

Cache chỉ phục vụ UI; 7 ngày không dùng/connection 90 ngày không hoạt động là trần cleanup nội bộ, phải giảm/tắt persistent cache nếu quyền nội dung/điều khoản/cache directive không cho phép. Expire chặn đọc/dừng watch; export owner-safe, cleanup và restore không hồi sinh dữ liệu. Không gửi lịch AI mặc định/training model chung; consent không vượt điều cấm provider. Xem policy/admission phía trên. Chưa có số đo latency/quota/cache cap hoặc proof native listener; không hứa chạy liên tục khi app đóng.

Đề tài khả thi có điều kiện trong 8 tuần: React Native/Expo/local OCR/PDF/lịch native + Google Calendar API; API NestJS + worker chung; Redis/BullMQ, MongoDB và volume tệp riêng trên VPS. Calendar OAuth verification và webhook public HTTPS tăng rủi ro tiến độ, không đồng nghĩa đã đủ điều kiện production. Cần POC tuần 1–2, demo thoát app tuần 4 và ưu tiên cắt phần mở rộng nếu tải công việc tăng.

Chỉ Android. Nhóm đã có Tâm, Thanh, Phát làm fullstack và Nam làm docs/báo cáo cuối kỳ. Khả thi còn phụ thuộc thời gian mỗi tuần và kinh nghiệm native/queue. Tuổi, tài khoản ChatGPT dùng cho demo Codex và chủ vận hành cần xác nhận.

### Quyết định 12/10/2026: Gemini khi chạy local, GPT qua Codex khi demo giảng viên (Planned)

Người dùng chốt: đây là đồ án môn học. Chạy trên máy dùng Gemini Free; demo cho giảng viên chạy GPT qua Codex, giả lập API theo cách Hermes Agent làm, để có quota, tốc độ và chịu tải tốt hơn. Chưa có runtime.

- **Hermes Agent làm thế nào:** provider `openai-codex` đăng nhập tài khoản ChatGPT bằng OAuth device code (hoặc nhập credential Codex CLI `~/.codex/auth.json`), lưu token trong `~/.hermes/auth.json`, refresh tự động, gọi model qua chế độ Codex Responses và tính vào lượt plan ChatGPT thay cho API key. Refresh lỗi vĩnh viễn thì dừng và yêu cầu đăng nhập lại. [Hermes providers](https://hermes-agent.nousresearch.com/docs/integrations/providers).
- **Áp dụng cho Lens:** CodexAdapter trên server demo dùng credential tài khoản ChatGPT của nhóm; chọn bằng `AI_PROVIDER`, mobile không đổi. Hạn mức theo plan ChatGPT (giới hạn 5 giờ/tuần, Plus thấp hơn Pro) nên vẫn có thể gặp 429 khi demo tải nặng; cần kiểm quota trước buổi demo.
- **Rủi ro:** luồng này không phải API công khai có SLA, endpoint/model có thể đổi; chưa rõ có embedding cho RAG. Đường lui là chuyển về Gemini. Không dùng cấu hình này để phát hành store/public cho người ngoài; nếu cần phát hành phải nghiên cứu lại provider (API trả phí hoặc [Sign in with ChatGPT](https://developers.openai.com/siwc) có OpenAI duyệt).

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
| 5. Công nghệ | Backend mỏng, PDF trên máy | Giữ local; mở rộng job cloud lưu nội dung tạm có consent, không còn stateless hoàn toàn |
| 6. Thích nghi | Bộ nhớ/pin/nhiệt/mạng | Ngưỡng thử nghiệm, xử lý tuần tự trước |
| 7. Chỉ số | Trò chuyện 90%, lịch 18/20, xác nhận 100%, lỗi ≤2% | Tiêu chí có dữ liệu chuẩn và mẫu đếm rõ |
| 8. Phạm vi | Ảnh/tài liệu/lịch/mất mạng/báo cáo | Giữ yêu cầu; thêm job tài liệu, lấy kết quả sau đóng app và ca JOB-01–36 |
| 9. Riêng tư | Xác thực, xác nhận, dữ liệu lịch tối thiểu | Tách quyền và sự đồng ý; thời gian bận mặc định |
| 10. Cửa hàng | Android, quyền riêng tư, người thử | Danh sách phát hành và yêu cầu nền tảng |
| 11. 8 tuần | Thử nền tảng trước, bảo mật/phát hành sau | Xác thực thử từ tuần 1, kiểm thử giới hạn tuần 4–5 |
| 12. Môn học | Lịch, mã nền tảng, SQLite, thiết bị, phát hành | Giải thích năng lực di động cần thực hiện |

## Điểm cần làm rõ trước lập trình

| Mã | Vấn đề | Quyết định và phương án thay thế |
| --- | --- | --- |
| R-01 | Google webhook mất/trễ, OAuth revoke; native sửa Google chưa upload | Google API/refetch + webhook/incremental/reconcile; native observer/lifecycle; freshness, không double-write/SLA; kiểm 410/pagination/unknown/create/disconnect |
| R-02 | Android cũ không có khả năng lấy chữ PDF mới | API 35+ lấy chữ nếu hỗ trợ; cũ hơn chuyển trang thành ảnh rồi đọc chữ [S07] |
| R-03 | Không mở nhiều trang trên cùng bộ kết xuất | Tuần tự mặc định; tăng tốc chỉ sau đo và giới hạn tài nguyên [S06] |
| R-04 | Máy chủ không trạng thái không đủ cho bảo mật hoặc job bền vững | Chat không lưu mặc định; security/job/outbox ở MongoDB, input/result job tạm trong storage riêng [S15,S16,S42–46] |
| R-05 | Gói Gemini miễn phí không chỉ cần chính sách quyền riêng tư | Quyết định 13/12/2026: bản phát hành vẫn dùng Gemini Free cho embedding và dự phòng; consent + chính sách/Data safety nêu rõ Google có thể dùng nội dung để cải thiện sản phẩm [S21] |
| R-06 | Một số sinh viên có thể dưới 18 tuổi | Bản đầu cho người từ 18; phục vụ người nhỏ hơn cần nghiên cứu nhà cung cấp và chính sách mới |
| R-07 | Mã bản nháp không bảo đảm ghi lịch đúng một lần tuyệt đối | Nhật ký thao tác, trạng thái chưa rõ và kiểm lịch trước thử lại |
| R-08 | Thư viện xác thực Expo còn thay đổi | Cố định phiên bản, thử sớm; thay bằng mã nền tảng nếu cần, không bỏ xác thực bản thật [S15] |
| R-09 | Quyền đọc/ghi khác giữa phiên bản Android | Kiểm theo phiên bản; không đọc được không có nghĩa lịch trống [S10,S11] |
| R-10 | “Ứng dụng không có bí mật” quá tuyệt đối | Không có khóa nhà cung cấp; thông tin bản cài vẫn cần SecureStore và xử lý cài lại [S14] |
| R-11 | SQLite/vùng riêng không tự là mã hóa đầu cuối | Công bố giới hạn, kiểm sao lưu; mã hóa thêm cần thử tương thích [S13] |
| R-12 | Có mạng lại khi ứng dụng đóng không bảo đảm gửi ngay | Gửi khi mở lại, có hạn chờ và hỏi lại sự đồng ý [S18] |
| R-13 | Nhắc việc không chắc đúng phút | Một cơ chế nhắc, kiểm quyền và giới hạn hệ điều hành [S19] |
| R-14 | Chữ đọc ít không là độ tin cậy được chuẩn hóa | Xem/sửa/chụp lại và xác nhận lịch, không giả chỉ số chính xác |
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
| R-28 | Codex qua tài khoản ChatGPT không phải API có SLA; plan có hạn mức 5 giờ/tuần, token có thể hết hạn đúng lúc demo | POC tuần 1–2; checklist trước demo (đăng nhập lại, kiểm quota); đường lui `AI_PROVIDER=gemini`. Quyết định 13/12/2026: vẫn dùng cho bản phát hành, chủ dự án chấp nhận rủi ro khóa tài khoản |
| R-27 | Một VPS không cách ly lỗi host | Process/container/resources riêng nhưng DB/Redis/storage/host vẫn là phụ thuộc chung; có diễn tập failure |

## Nguồn chính thức

Tên sản phẩm, thư viện và mã API giữ nguyên để tra cứu; phần giải thích được viết bằng tiếng Việt.

| Mã | Nguồn | Điều xác minh và ảnh hưởng |
| --- | --- | --- |
| S01 | [Bản xây dựng phát triển Expo](https://docs.expo.dev/develop/development-builds/introduction/) | Cần bản riêng để kiểm mã nền tảng; Expo Go không đại diện gói phát hành. |
| S02 | [Câu hỏi về bản phát triển Expo](https://docs.expo.dev/develop/development-builds/faq/) / [Xây dựng trên dịch vụ EAS](https://docs.expo.dev/build/introduction/) | Có quy trình xây dựng từ Windows; thiết bị và ký ứng dụng vẫn cần chuẩn bị. |
| S03 | [Tùy chỉnh mã nền tảng](https://docs.expo.dev/workflow/customizing/) | Mô-đun Expo và cấu hình bổ sung phù hợp mã Kotlin. |
| S04 | [Nhận dạng chữ trên Android](https://developers.google.com/ml-kit/vision/text-recognition/v2/android) | Chọn mô hình Latin đóng gói để dùng khi mất mạng; xét mức Android tối thiểu cùng Expo. |
| S05 | [Ngôn ngữ nhận dạng chữ](https://developers.google.com/ml-kit/vision/text-recognition/v2/languages) | Có tiếng Việt; chất lượng trên ảnh cụ thể vẫn phải đo. |
| S06 | [Kết xuất PDF trên Android](https://developer.android.com/reference/android/graphics/pdf/PdfRenderer) | Kiểm vòng đời trang, đóng tài nguyên và giới hạn xử lý đồng thời. |
| S07 | [Trang PDF trên Android](https://developer.android.com/reference/android/graphics/pdf/PdfRenderer.Page) | Lấy chữ trực tiếp có từ API 35; kiểm hệ điều hành đang chạy, không dựa vào API đích. |
| S09 | [Trạng thái nhiệt Android](https://developer.android.com/reference/android/os/PowerManager) | Dùng mức cảnh báo nhiệt, không giả nhiệt độ °C. |
| S10 | [Lịch trong Expo](https://docs.expo.dev/versions/latest/sdk/calendar/) | Giao tiếp hiện hành và cũ khác nhau; kiểm quyền và phiên bản thư viện. |
| S11 | [Lịch hệ thống Android](https://developer.android.com/identity/providers/calendar-provider) | Đọc/ghi trực tiếp và biểu mẫu hệ thống khác quyền; tài khoản/đồng bộ thuộc hệ điều hành. |
| S13 | [SQLite trong Expo](https://docs.expo.dev/versions/latest/sdk/sqlite/) | Kiểm giao dịch bất đồng bộ và ghi đồng thời; mã hóa không mặc định bật. |
| S14 | [Lưu thông tin bảo mật](https://docs.expo.dev/versions/latest/sdk/securestore/) | Hành vi sao lưu/gỡ ứng dụng khác nền tảng; không dùng làm kho hội thoại. |
| S15 | [Xác thực ứng dụng trong Expo](https://docs.expo.dev/versions/latest/sdk/app-integrity/) | Thư viện còn thử nghiệm sớm, có thể thay đổi; cố định phiên bản và thử bản phân phối thật. |
| S16 | [Yêu cầu Play Integrity](https://developer.android.com/google/play/integrity/standard) | Máy chủ phải kiểm kết quả và dấu kiểm nội dung; kiểm ở ứng dụng không bảo vệ máy chủ. |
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
| S32 | [Đăng ký Google Play](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) | Kiểm phí đăng ký và điều kiện tài khoản lúc thanh toán. |
| S36 | [Nộp ứng dụng qua EAS](https://docs.expo.dev/deploy/submit-to-app-stores/) | Tải gói lên không tương đương được duyệt hoặc phát hành. |
| S37 | [Chọn ảnh](https://docs.expo.dev/versions/latest/sdk/imagepicker/) / [Chọn tài liệu](https://docs.expo.dev/versions/latest/sdk/document-picker/) / [Quản lý tệp](https://docs.expo.dev/versions/latest/sdk/filesystem/) | Kiểm quyền đọc, tệp từ nhà cung cấp và sao chép; không giả luôn có đường dẫn cục bộ. |
| S39 | [Chuẩn bị xét duyệt Play](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en) | Khai báo nội dung, độ tuổi, quảng cáo và hướng dẫn truy cập. |
| S40 | [Quản lý tệp Gemini](https://ai.google.dev/gemini-api/docs/files) | Nếu dùng lưu tệp phía AI phải bổ sung vòng đời và dọn tệp. |
| S41 | [ContentObserver Android](https://developer.android.com/reference/android/database/ContentObserver) | Cơ chế thông báo thay đổi dữ liệu; bridge lịch cụ thể và xử lý tín hiệu phải thử trên máy thật, không thay fallback đọc lại. |
| S42 | [Queues NestJS](https://docs.nestjs.com/techniques/queues) | Producer/consumer BullMQ ở các process; không đăng ký consumer dài vào API root. |
| S43 | [Retry BullMQ](https://docs.bullmq.io/guide/retrying-failing-jobs) | attempts/backoff; giới hạn DB/deadline/budget là logic Lens bổ sung. |
| S44 | [Stalled BullMQ](https://docs.bullmq.io/guide/jobs/stalled) | Worker mất lock có thể giao lại; stalled là sự kiện, không trạng thái riêng. |
| S45 | [Job idempotent](https://docs.bullmq.io/patterns/idempotent-jobs) | Retry cần kết quả nhất quán; provider billing exactly-once không được suy ra. |
| S46 | [BullMQ production](https://docs.bullmq.io/guide/going-to-production) | Cấu hình persistence/AOF và noeviction, kiểm reconnect/graceful shutdown và giới hạn dữ liệu queue. |

Phạm vi và nghiệm thu hiện chỉ áp dụng Android; không có cổng phát hành nền tảng khác.

## Thử nghiệm bắt buộc và phương án nếu không đạt

| Thử nghiệm | Thời gian | Bằng chứng cần đạt | Nếu không đạt |
| --- | --- | --- | --- |
| Expo/mã nền tảng trên máy yếu và 16 KB | Tuần 1, 2–3 ngày | Cài được, ghi bộ nhớ/OS/API, đọc chữ, xác nhận lịch | Đổi phiên bản tương thích; báo nếu máy mục tiêu bị loại |
| PDF | Mẫu nhỏ tuần 1, hoàn thiện tuần 3 | Trang có chữ/quét, API cũ/mới, hủy và bộ nhớ | PDF trực tuyến có đồng ý là thay đổi phạm vi; giữ ảnh đọc chữ trên máy |
| Trả lời xuất hiện dần | Tuần 1–2 | Máy thật nhận dữ liệu/hủy/lỗi, không thực hiện đề xuất chưa đầy đủ | Dùng kết nối đã kiểm hoặc phản hồi đầy đủ, công bố thay đổi |
| Play Integrity | Bắt đầu tuần 1, kiểm tuần 2 | Bản thật hợp lệ, nội dung sai/gửi lại bị chặn | Sửa cấu hình/mã nền tảng; chưa đạt chỉ gọi bản thử |
| Quyền lịch và phục hồi ghi | Tuần 1/4 | Từ chối/chỉ ghi/thu hồi/ứng dụng đóng sau lưu | Biểu mẫu thủ công, không báo kết quả giả |
| Thích nghi thiết bị | Tuần 3–5 | Ba nhóm máy, số liệu và cách xử lý cố định để so | Hạ giới hạn bảo thủ, không khẳng định tăng tốc chưa đo |
| Codex cho demo giảng viên | POC tuần 1–2, tổng duyệt tuần 7 | Đăng nhập/refresh/429/stream/tool-call, 20 câu hỏi chuẩn so với Gemini về thời gian/lỗi | Demo bằng Gemini với dữ liệu tổng hợp |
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

Đã biết nhóm có Tâm, Thanh, Phát làm fullstack và Nam làm docs/báo cáo/slide cuối kỳ. Chưa biết thời gian mỗi tuần, biến thể Vivo/OS, tài khoản, loại tài khoản Play, ngân sách, cấu hình VPS/storage, chủ vận hành và rubric môn học. Chưa có số liệu tương thích, nhiệt, thời gian, recovery/queue/storage cost, độ trễ Google → OS → Lens hoặc kết quả duyệt.

Nếu mở thị trường mới, kiểm pháp lý/quyền riêng tư là công việc riêng; danh sách kỹ thuật không thay tư vấn pháp lý. Không có tài liệu nào bảo đảm được cửa hàng duyệt.

## Căn cứ MongoDB và volume tệp

MongoDB chỉ bổ sung metadata server; SQLite local giữ nguyên. Transaction nhiều document cần replica set hoặc sharded cluster, không standalone; POC một-node replica set không đồng nghĩa high availability. MongoDB giới hạn BSON document 16 MiB; đề xuất này không lưu binary trong document hoặc dùng GridFS, mà để tệp tạm trong volume riêng. TTL index dọn không tức thời và không dọn filesystem: vẫn cần chặn expiresAt và cleanup worker. Đây là thiết kế đề xuất, package đã có lockfile, chưa DB runtime triển khai.

- [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/): giao dịch và atomicity.
- [Production considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/): standalone không hỗ trợ transaction nhiều document.
- [MongoDB limits](https://www.mongodb.com/docs/manual/reference/limits/): giới hạn BSON document.
- [TTL indexes](https://www.mongodb.com/docs/manual/core/index-ttl/): cleanup nền không tức thời.

## Nghiên cứu bổ sung admin và rollback

Admin/flags/retention là yêu cầu mở rộng, không bắt buộc bởi PDF; admin identity riêng, mobile có tài khoản theo yêu cầu mới. Chi tiết [admin](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules), [CD](product-spec.md#4-quy-tắc-nghiệp-vụ-business-rules). Chưa có phiên bản Docker/React/NestJS cài để xác nhận compatibility, phải chốt khi scaffold.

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

User yêu cầu register/login/Google OAuth/password/role và giao Tâm. Khác PDF 1.1 không tài khoản, nhưng giữ SQLite/mobile OCR/lịch native. Ngày 08/10 quyết định mới thay browser callback bằng native Credential Manager Android; nonce challenge BE, Google ID token verification, không client secret/Calendar scope. Có account cần deletion/privacy/web deletion resource.

Nguồn: [Google backend verification](https://developers.google.com/identity/sign-in/android/backend-auth), [Expo Google Sign-In setup](https://react-native-google-signin.github.io/docs/setting-up/expo), [Expo OAuth](https://docs.expo.dev/guides/authentication/), [Play deletion](https://support.google.com/googleplay/android-developer/answer/13327111), [NestJS MongoDB/schema](https://docs.nestjs.com/techniques/mongodb).

Lượt scaffold ban đầu chỉ package/folder/module/schema; lượt Auth sau đã triển khai nghiệp vụ BE và mobile session. Mẫu MR đã được nhóm cung cấp trực tiếp và lưu nguyên cấu trúc bốn mục What changed / Why / Verification evidence / How to re-test. Đây không là bằng chứng validator đã chạy: chưa có scripts/git/validate-mr-description.sh trong harness local và CI gate của project chưa triển khai.

## Phiên bản scaffold và bằng chứng hiện tại

Expo 57.0.27, React 19.2.3, React Native 0.86.0, NestJS 12.1.2, @nestjs/mongoose 12.0.0, @nestjs/jwt 12.0.2 và google-auth-library 11.1.0; phiên bản resolved trong package-lock.json. Ngày 08/10 chuyển mobile sang react-native-nitro-google-signin 2.3.0 và react-native-nitro-modules 0.37.1, Android Credential Manager. Node kiểm thực tế 22.16.0. Không Firebase hoặc Google server code exchange trong mobile.

npm install ngày 08/10 báo 42 cảnh báo (27 moderate/15 high), trong cây Expo/React Native và Jest/tooling; không suy thành tất cả đều exploit ở mobile runtime hoặc đã an toàn. Không chạy audit fix --force khi đề xuất hạ SDK/RN cũ không tương thích. Phát/Tâm cần review advisory/patch/upgrade có tests trước production; đây là rủi ro chưa giải quyết, không gate pass.

Đã có mobile session tests/typecheck và backend HTTP/transaction tests trên MongoDB replica set tạm, khác test scaffold cũ. SMTP/Google external boundary mock, chưa email/Google thật hoặc native build; readiness chỉ scope auth-api, không production/store readiness.

## Chốt token mobile và cấu trúc Auth

Người dùng duyệt hướng theo nền tảng: mobile refresh trong Expo SecureStore, access chỉ memory; web refresh HttpOnly cookie. SecureStore dùng Android Keystore; cần kiểm máy root, khóa thiết bị và reinstall. Chọn WHEN_UNLOCKED_THIS_DEVICE_ONLY, không requireAuthentication cho silent refresh; cần device tests và UX khi storage bị khóa/reinstall. Không lưu token SQLite/AsyncStorage. [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/).

BE rotation/reuse detection cho public client, atomic CAS; reset/revoke có transaction/authVersion fence, password Argon2id 19 MiB/2 lượt/parallelism 1. Native refresh single-flight/generation; lost response có thể yêu cầu login lại. Không gọi phương án nào an toàn tuyệt đối hoặc thống kê thị phần từ docs. [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

Native Google dùng challenge 5 phút + nonce, ID token verification; reauth proof 2 phút. Link explicit verified email, không tự merge. Browser routes cũ chỉ tương thích và không bật nếu thiếu ID/secret; không dùng ở UI. Native SDK/provider/khóa ký thật chưa được kiểm. [Expo Google authentication](https://docs.expo.dev/guides/google-authentication/), [Nitro usage](https://react-native-nitro-google-sign-in.github.io/docs/guide/usage), [Google backend verification](https://developers.google.com/identity/sign-in/android/backend-auth).

Concurrency BullMQ giới hạn số job một consumer xử lý đồng thời, không tự đảm bảo chỉ một process toàn hệ thống. MVP chốt một consumer/container với concurrency 3 và singleton lease/fencing; CD drain/stop cũ trước claim mới. Global concurrency (nếu phiên bản hỗ trợ) là lớp giới hạn thêm, không thay singleton. Worker hiện vẫn scaffold. [BullMQ concurrency](https://docs.bullmq.io/guide/workers/concurrency).

Tham khảo TikTok người dùng gửi là animation/app giao hàng tông kem/cam, không màn Auth. Lens chỉ lấy cảm hứng splash/bo góc/chuyển động, dùng minh họa SVG gốc và form 30–70 theo yêu cầu; không sao chép asset/video. Intro hỗ trợ Reduce Motion. [React Native Animated](https://reactnative.dev/docs/animated).

NestJS 12 là ESM: backend package type=module, TypeScript NodeNext, import tương đối .js, Jest ESM/ts-jest không emit dist-test. BE src/features là feature modules; src/infrastructure config/database. FE src là React/TS, modules chỉ Expo local native modules, không phải layer nghiệp vụ thứ hai. [NestJS modules](https://docs.nestjs.com/modules), [Expo autolinking](https://docs.expo.dev/modules/autolinking/).

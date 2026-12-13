# Rule bắt buộc khi code và phát hành Android

Đối chiếu 12/10/2026. Mọi thành viên đọc file này trước khi sửa; áp dụng cả docs/config/MR. Đây là cổng chất lượng, **không bảo đảm Google Play duyệt**. Không áp dụng App Store/Sign in with Apple. Không sửa MR template: ghi `STORE-RULES: reviewed` trong What changed và ghi mã rule/evidence trong Verification evidence; không điền bằng chứng giả. CAL-01–05 là checklist review thiết kế chưa nghiệm thu runtime; bằng chứng nằm trong DATA-01/POL-01/AI-01/SEC-PERM của release-readiness, static check không thay kiểm provider thật.

## Khi code

| Mã | Bắt buộc | Bằng chứng tối thiểu |
| --- | --- | --- |
| UI-01 | Form tránh bàn phím; cuộn đến field và thao tác chính; dialog actions không nằm dưới IME. Không mất draft khi lỗi. | Mở keyboard ở field cuối: register/reset/edit/password; ảnh/video và thao tác nút trên màn nhỏ. |
| UI-02 | Safe area, edge-to-edge, layout linh hoạt; không cắt chữ/hit target khi font lớn; touch target Android ≥48 dp. Không tắt font scaling để che lỗi. | 320/360 dp và màn lớn; font scale 1/1.5/2, EN/VN, Light/Dark, gesture/3-button nav, TalkBack. |
| UI-03 | Loading/error/empty/offline/permission/conflict/success rõ; Retry hữu hạn, không gửi write trùng; cache chỉ đúng owner, không giả saved/deleted/delivered. Không cấp phiên từ cache khi auth không hợp lệ. | Mất mạng trước/trong request, timeout, 401/403/409/429, logout đổi user và response cũ. |
| UI-04 | Label luôn hiện, placeholder chỉ là ví dụ/hướng dẫn; field thiếu/sai có viền lỗi và thông báo ngay tại field, không chỉ banner lỗi chung. Lỗi mạng/provider để ở cấp form; không tiết lộ account tồn tại qua lỗi login. Accessible label/error/focus; reduced motion, contrast chữ thường ≥4.5:1, không chỉ dùng màu báo lỗi. | Submit trống/sai format/mismatch, sửa lại từng field; TalkBack/font lớn/Reduce Motion, bảng contrast Light/Dark; automated source checks không thay test thiết bị. |
| SEC-01 | AI/SMTP/JWT/Google client secret/FCM service-account chỉ server; không mobile/public env/log/ảnh MR. Access memory, refresh SecureStore. | Scan source/artifact/log có redaction; public OAuth Client ID/API origin không phải secret. Firebase client config không cấp quyền admin; hạn chế key theo dịch vụ, không cấm nhầm mọi public SDK key. |
| SEC-02 | Server kiểm auth/owner/role/quota; consent riêng cho cloud/AI; không tự upload khi local lỗi. Markdown không chạy HTML/tool lạ. | Negative tests owner/consent/schema/injection; queue không chứa credentials. |
| PERM-01 | Xin quyền lúc dùng tính năng, giải thích mục đích trước popup khi cần; denied/revoked vẫn có fallback. Photo picker không xin toàn album. | Merged release manifest + permission-flow video; không suy từ debug manifest. |
| DATA-01 | Xóa account có xác nhận thao tác và kiểm phiên Lens hợp lệ ở BE cho mọi loại tài khoản; không nhập mật khẩu hoặc bắt Google login lại (yêu cầu19/11/2026). Đổi mật khẩu vẫn cần xác minh hiện tại. Proof legacy nếu được gửi phải hợp lệ. Thu hồi phiên/dọn dữ liệu; offline/pending trung thực. Khi Calendar runtime có dữ liệu phải dọn connection/token/cache/watch/job; không gỡ Google khỏi máy hay tự xóa Google/OS events. | In-app + web deletion; phiên hết hạn/thu hồi, Google-only/password/cross-user/deletion race, disconnect generation và cleanup receipt. |
| CAL-01 | Chốt 12/10/2026 (Planned): Calendar OAuth riêng với Google sign-in, scope tối thiểu/consent/verification; token mã hóa server, không log/queue/mobile. Native permission chỉ nhánh thiết bị, denied/revoke vẫn dùng local. | Scope/redirect/state/owner/revoke tests, OAuth production evidence, Privacy/Data safety calendar background/server data. |
| CAL-02 | Google write chỉ API sau confirm, local write chỉ native; không double-write, unknown tra operation/provider ID trước retry. Webhook binding + durable acceptance, incremental pagination/410; scheduler chỉ due, worker singleton tổng ≤3 active. | Fake/mất/trùng webhook, channel renew, 410/429/outage, create-response mất, cache generation/retention; số đo chống starvation và không duplicate UI/reminder. |
| CAL-03 | Calendar AI không gửi ngầm hoặc training; cache đúng owner/freshness, offline giữ draft không tự gửi Google. Ngắt kết nối/xóa app account không xóa sự kiện provider. | Consent/data-flow review, source/artifact/log audit, retention/disconnect tests trên provider thật. |
| CAL-04 | Theo spec BR-33–35: refresh cooldown ≥60s atomic across-device, shared user/Google/project budget tính pages/retries, coalesce webhook, bounded backoff/breaker; limiter lỗi fail closed. Không né quota, không tự gửi draft khi hồi phục. | E-54–57/AC-20: fake clock 0/59/60s, concurrency/restart/Redis outage, 403/429/Retry-After, quota_paused, unknown create; không gọi vượt budget hoặc starvation. |
| CAL-05 | Theo BR-36–37: disclosure trước consent, Limited Use, export/cleanup owner-safe; TTL nội bộ không vượt quyền/cache directive. Không Calendar → Gemini unpaid/AI training chung, demo Codex chỉ lịch demo; không admin xem nội dung đại trà. OAuth project/client đúng môi trường, ToS thực được chủ dự án đối chiếu. | E-58–59/AC-21–22: public policy, consent version, retention/export/backup restore, provider terms, OAuth verification, incident runbook. Chưa có evidence thì blocked, không đổi JSON để qua gate. |
| CAL-06 | BR-38–40: native READ/WRITE độc lập, source đích cloud/local rõ; intent return không là saved. Không sync-adapter giả hoặc vượt work profile; all-day adapter đúng, reminder partial không tạo event lại. | E-60–64/AC-23: native/OEM/permission/intent/ID/account/observer/recurrence tests; DATA-01/SEC-PERM evidence. |
| FILE-01 | 3 attachments/tin nhắn,25.000.000bytes/tệp, PDF50trang; UI luôn hiện giới hạn/slot/lỗi và khóa thêm/cloud upload đúng quota. BE streaming/MIME/pixels/pages + atomic user reservation; xóa/thay/local vẫn dùng. | E-66–67/AC-25 boundary/count/multi-device/cancel/quota/disk; UI-01-04/SEC-PERM evidence, không guard source là nghiệm thu upload. |
| DEVICE-01 | Thermal/lowMemory/saver thắng tier RAM, sensor thiếu tiết kiệm; pause/checkpoint không mất draft, không auto cloud hoặc tắt font scaling. | E-65/AC-24 real device benchmark + fake-state; UI-01-04 evidence. |
| AI-02 | Provider theo cấu hình server (BR-45/46): chính là GPT qua Codex bằng tài khoản ChatGPT của nhóm, credential chỉ server, không commit/log; dùng cả cho bản phát hành theo quyết định 13/12/2026 (chấp nhận rủi ro khóa tài khoản); dự phòng Gemini Free qua API (nội dung có thể được Google dùng, phải disclose) có consent đúng provider/payload, một switch trong tổng 3 executions/job; embedding RAG ở Gemini. Không fallback safety hoặc nối partial stream/model, không đổi embedding index ngầm. | E-68–72/AC-26–27 data-flow/Console/capability/retention/error tests, Codex token hết hạn/429/stream và so sánh với Gemini; AI-01/POL-01/SEC-PERM evidence. |
| POL-01 | Privacy URL HTTPS công khai/không login/không PDF, có tên app/chủ sở hữu/contact và nội dung đúng implementation/SDK/retention/deletion. Trong app có link; không coi dialog prototype là policy phát hành. | Kiểm URL thiết bị/incognito, không 404/redirect login; chủ dự án duyệt nội dung. |
| AI-01 | Khi AI được bật, có báo cáo nội dung ngay trong app, nơi tiếp nhận thật và xử lý báo cáo; ngăn nội dung bị cấm. | Report receipt và safety tests; không nút giả/email ngoài app thay toàn bộ report. |
| REL-01 | AAB release đã ký/không debug, versionCode tăng, target API đáp ứng yêu cầu tại ngày nộp; kiểm native 16 KB và crash/ANR. | Play Console + merged manifest + AAB/APK inspection, thiết bị/môi trường 16 KB; build thành công chưa đủ. |
| REL-02 | Data safety/SDK/quyền/age/content rating/app access khớp dữ liệu thực; người duyệt có account hướng dẫn dùng lại được, không OTP cá nhân/geo-lock. | Evidence trong Play Console (không commit credentials); release owner duyệt. |

## Cổng cưỡng chế và giới hạn

- `npm run verify` chạy `rules:check`, tests/typecheck/build. CI PR chạy cùng lệnh và kiểm 4 mục MR + acknowledgement rule; checks fail thì không merge.
- Source guard chỉ kiểm invariant có thể kiểm tĩnh: liên kết rule, env mobile allowlist, dấu private key/secret literal phổ biến, các nền keyboard/safe-area/error UI. Không tuyên bố scan này chứng minh không có secret hoặc layout đúng.
- Không có cách file Markdown chứng minh người viết đã đọc/hiểu; reviewer kiểm code và evidence theo rule. GitHub required check/review/ruleset **chưa bật bởi lượt này**; Phát/chủ repo cấu hình sau khi workflow đã được commit/chạy thật. Không bypass/direct main push.
- `npm run release:check` cố ý fail nếu còn blocker trong audit. Chỉ đổi blocker sang verified khi reviewer thấy đường dẫn bằng chứng thật; JSON không tự nghiệm thu chức năng. Dùng bản dev vẫn được, không đánh đồng verify code với ready-to-store.
- Không đọc `.env` thật/keystore/service account để chạy guard. Credentials người duyệt đưa riêng vào Play Console. Không đổi auth, thêm Google re-verification hoặc upload/deploy mà chưa chốt.

## Audit UI/source hiện tại

| Phần | Kết quả |
| --- | --- |
| Auth | SafeAreaView/KAV; banner/form/nút chính cùng cuộn, không ghim. Khi mở IME tự reveal field + nút nếu vừa, ẩn Google/chuyển mode để chừa field. Label + placeholder riêng; client errors và credential errors tại field, lỗi mạng/provider tại form. Đã xem login ở viewport 320×568 và 640×800dp; test đầy đủ matrix font lớn/TalkBack/thiết bị thật còn cần làm. |
| Edit Profile | Có scroll, inset bottom, giữ draft/validation/retry; Android phụ thuộc adjustResize. Chưa có cache profile bền sau cold start, không quảng cáo offline full profile. |
| Password/delete dialog | KeyboardSafeDialog: native modal + KAV + nội dung scroll; Hủy/xác nhận ngang bên phải, wrap nếu chữ lớn không vừa. Google-only deletion không mở Google picker, dùng phiên Lens hợp lệ và xác nhận thao tác. Account có password giữ kiểm mật khẩu. Thông báo kết quả góc trên phải sau API xác nhận, giữ qua chuyển màn đăng nhập. |
| Navigation/preferences | Tab bar full-width sát đáy, SVG lõm quanh Create, nền trắng ấm Light/dark surface; không chấm/nâng tab, luôn giữ nhãn và wrap chữ lớn. Profile/Edit thu gọn hàng/field/avatar, bỏ camera che ảnh; toggle bên phải nhãn, target ≥48dp, chạm/kéo/Reduce Motion/accessibility value. Đã xem máy ảo 360×640dp và 320×568dp/font 1.5; font scale 2/TalkBack/thiết bị thật vẫn cần test. |
| Privacy/terms | Dialog prototype, chưa URL/contact chính thức: blocked. |
| Chat/Documents/Calendar/AI report | Placeholder/scaffold, không phải feature đã nghiệm thu hoặc app hoàn chỉnh để nộp. |
| Secrets | Source mobile hiện dùng public API URL/Google Client ID; không kiểm `.env` thật. Release artifact và lịch sử Git chưa audit toàn diện. |

## Nguồn chính thức và kiểm lại trước nộp

- [User Data/privacy/disclosure](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).
- [Account deletion trong app và web](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en-EN).
- [AI-generated content/report](https://support.google.com/googleplay/android-developer/answer/13985936?hl=en).
- [App access/review](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en).
- [Target API](https://support.google.com/googleplay/android-developer/answer/11926878): hiện ứng dụng mới/cập nhật phải API 36; kiểm lại ngày nộp, không hard-code chính sách vĩnh viễn.
- [Native 16 KB](https://developer.android.com/guide/practices/page-sizes), [Android accessibility](https://developer.android.com/guide/topics/ui/accessibility/apps).

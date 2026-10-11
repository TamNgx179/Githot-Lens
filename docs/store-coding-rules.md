# Rule bắt buộc khi code và phát hành Android

Đối chiếu 11/10/2026. Mọi thành viên đọc file này trước khi sửa; áp dụng cả docs/config/MR. Đây là cổng chất lượng, **không bảo đảm Google Play duyệt**. Không áp dụng App Store/Sign in with Apple. Không sửa MR template: ghi `STORE-RULES: reviewed` trong What changed và ghi mã rule/evidence trong Verification evidence; không điền bằng chứng giả.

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
| DATA-01 | Xóa account email **và Google** có xác nhận danh tính phù hợp, thu hồi phiên/dọn dữ liệu; offline/pending trung thực. Không xóa lịch OS. | In-app flow + tài nguyên web yêu cầu xóa có thể dùng khi gỡ app; test Google-only/cross-user/deletion race. |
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
| Password/delete dialog | KeyboardSafeDialog: native modal + KAV + nội dung scroll + actions wrap/xếp dọc khi hẹp. Google-only deletion dùng native proof trong luồng xóa; provider thật còn cần kiểm, không bỏ proof để vượt blocker. |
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

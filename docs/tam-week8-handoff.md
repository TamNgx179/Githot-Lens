# Tuần 8 của Tâm: Android release và nghiệm thu tích hợp

Cập nhật 07/12/2026. Nhánh `feat/tam-week8-release`, nền main `638c62a`. Tâm chốt phần triển khai Android, tích hợp Auth/Profile, lịch, worker và thông báo trong phạm vi CP 1 đã duyệt. Tuần 7 đã được chủ dự án xác nhận; không mở lại bộ 30 phiên hoặc diễn tập rollback.

## Các thay đổi đã triển khai

- Plugin Expo giữ cấu hình release qua prebuild. Manifest release gỡ overlay và hai quyền storage cũ, bỏ alias `exp+githot-lens`, tắt backup và loại mọi miền khỏi cloud backup/device transfer. Giữ scheme ứng dụng, Calendar/FCM receivers và công cụ cần thiết của debug. Không làm mất component hoặc merger override do người dùng thêm.
- Gradle release dùng bốn đầu vào `LENS_UPLOAD_*` từ môi trường riêng, chặn thiếu đầu vào, khóa debug, versionCode chưa tăng và development launcher trong release. Chủ dự án tự tạo/cấu hình khóa; người thực hiện không đọc keystore, mật khẩu hoặc file Gradle riêng.
- Native đối chiếu nhắc lịch khi Activity trở về foreground trên mọi tab bằng HandlerThread hiện có. Bật lại quyền thông báo sau khi lưu sự kiện phục hồi alarm mà không cần mở form lịch; vẫn kiểm owner, quyền và dữ liệu provider trước khi gửi.
- Xuất CSV nạp SAF trì hoãn nhưng có sẵn trong bundle. Không chờ chunk phát triển trước khi mở picker. CSV lọc đúng phạm vi ngày, giữ sự kiện nhiều ngày còn giao với phạm vi, không lấy phần đệm ngoài tuần. Giữ BOM UTF-8, chống công thức và chặn dữ liệu cũ sau đổi owner/epoch/generation.
- Công cụ artifact từ chối báo APK đạt manifest khi thiếu aapt 2. Quét AAB chỉ được gọi là quét ELF; manifest/chữ ký được kiểm riêng bằng công cụ Android/Java.

## Kiểm thử tự động

| Phạm vi | Kết quả |
| --- | --- |
| Mobile TypeScript | Đạt |
| Mobile logic | 91 suite, 960 test đạt |
| Mobile UI | 37 suite, 421 test đạt |
| Backend build và test Mongo replica set/Redis thử riêng | 29 suite, 474 test đạt, gồm MFA, cleanup, owner fencing và job/worker |
| Admin typecheck, build và test | 3 suite, 11 test đạt |
| Dev checks trên host | 62/62 đạt với Node 22.16 và `NODE_OPTIONS=--experimental-strip-types` |
| Plugin/artifact tập trung | 11 test đạt |
| Rules | 14/14 test và kiểm quy tắc tĩnh đạt |
| Native Kotlin | 4 suite, 17 test đạt với XML mới ngày 07/12 |
| Xuất CSV tập trung | 8 ca UI, 27 ca logic đạt; nằm trong tổng mobile trên |
| Prebuild lặp lại | Hash main/release manifest, extraction rules và app Gradle giữ nguyên |
| Đối chứng release | Thiếu signing inputs, bật Dev Launcher và fingerprint sai đều bị từ chối |

Lượt dev checks đầu trong sandbox và lượt host chưa bật type stripping không đạt; không tính chúng là pass. Các ca Android opt-in mặc định skip khi thiếu thiết bị/mẫu không được tính là nghiệm thu runtime.

## Nghiệm thu Android thực tế

Máy ảo hiện có `Lens_Week6_API_36`, không tạo hoặc xóa AVD. Cài bằng `adb install -r`, giữ tài liệu và sự kiện cũ. Chủ máy tự đăng nhập, kết nối Google và cấp quyền Android. Bản QA có payload release được mở và kiểm mà Metro đã tắt.

### Lịch trên máy và nhắc đúng giờ

Chủ máy duyệt mẫu `QA W8 LOCAL 0712`, lịch thử riêng `Lens_Week8_QA`,07/12/2026 11:00–12:00, nhắc trước 30 phút. Calendar Provider xác nhận đúng một sự kiện và một reminder. Tắt quyền thông báo rồi về app hủy alarm; bật lại và về tab Chat phục hồi deadline 10:30. Khi Lens ở nền, nhận đúng một thông báo lúc **10:30:01.392**, sau deadline 1.392 giây. Không đổi giờ hệ thống hoặc gửi broadcast giả. Bằng chứng này đo trên APK debug native mới; không gán thành phép đo delivery của APK ký upload.

Mẫu ngày 06/12 không tính đạt vì quyền thông báo được bật sau deadline. Không tự xóa mẫu cũ hoặc dữ liệu thật để làm sạch kết quả.

### Xuất CSV

- LOCAL: sau khi sửa bộ lọc, tệp `Lens-Calendar-2026-12-07-2026-12-14 (1).csv` có BOM và đúng một mẫu trong phạm vi; không còn mẫu ngày 06/12. Tệp cũ được giữ để đối chiếu.
- Google trên APK release QA: phạm vi 07–14/12/2026 mở SAF ngay, chủ máy cấp quyền Documents; giao diện báo CSV saved. Tệp `(2).csv` có 162 byte, BOM UTF-8 và 13 cột. Tuần Google đang tải không có sự kiện nên 0 dòng dữ liệu là đúng. Không dùng tệp LOCAL làm bằng chứng Google có sự kiện.

### AI, FCM và inbox

Mẫu `QA W8 FCM RELEASE 1223` có 559 ký tự tổng hợp tiếng Việt, không có dữ liệu cá nhân. Gửi worker thật lúc 12:26:06 ngày 07/12, bấm Home 12:26:17. Lúc **12:26:36.605**, Lens không ở foreground và Android có đúng một NotificationRecord mới. Thanh thông báo hiện Githot Lens với nội dung chung “Your result is ready. Open the app to view it.”

Mở từ Recents trước khi chạm thông báo: badge 1→2. Chạm FCM mở đúng tài liệu mới ở trạng thái Completed, badge 2→1. AI trả đúng hai bản nháp 09/12/2026 09:15–10:15 và 10/12/2026 14:00–15:00, Asia/Bangkok, nhãn Not saved. Không xác nhận tạo sự kiện và không tự ghi lịch. Ca trước đó cũng trả đúng 08/12/2026 09:00–10:00; hủy form không lưu.

Đây là FCM thật khi app ở nền, khác thông báo nhắc lịch LOCAL. Không suy rộng sang force-stop, mọi thiết bị hoặc SLA push. Metadata: `C:/AI-HARNESS/output/lens-week8-release-fcm-background-1226.log`.

## Artifact ký upload riêng

| Artifact | Kích thước | SHA-256 |
| --- | --- | --- |
| `apps/mobile/android/app/build/outputs/bundle/release/app-release.aab` | 90.497.750 byte | `a75447fd3b930b3cf4e728150fd6fbb302819157f42534b2c749fd3284f1efb7` |
| `apps/mobile/android/app/build/outputs/apk/release/app-release.apk` | 150.501.927 byte | `ec0eb075449faa0e5dd5392eb191509ed61f3212842fcceb64f722f667537279` |

Chứng thư upload công khai SHA-256 của cả hai: `46f0dac02667353e55914005ec8880fbcc8294c5af11170202ad74b47366216e`. Khác chứng thư debug; chưa phải chứng thư App Signing của Play. Package `com.githotlens.app`, phiên bản 0.1.1/code 2, minSdk 24/targetSdk 36, debugfalse. Build thành công 9 phút 40 giây,865 task.

Mỗi artifact có 92 thư viện native trên bốn ABI. Quét ELF 64/APK ZIP đạt 16 KB, BundleConfig dùng `PAGE_ALIGNMENT_16K`. Bundletool validate đạt. Java JarFile đọc và xác minh đủ 1.436 mục payload theo fingerprint; đối chứng dùng fingerprint debug bị từ chối. Jarsigner có cảnh báo chứng thư tự ký, không timestamp và thứ tự manifest với JarInputStream; không che cảnh báo hoặc nhầm chúng với kết quả JarFile/bundletool.

Bản QA tương thích dùng khóa debug mẫu đã được chủ dự án cho phép: `C:/AI-HARNESS/output/lens-week8-release-qa-compatible.apk`, SHA-256 `a09b56048f2568aa2d0ca502c948f476360bb1745562b1126385e5f418cac63c`. Có 1.308 mục ngoài META-INF giống nguyên bản APK release, JS bundle 3.447.192 byte. Đây là bản cài kiểm thử giữ dữ liệu, không phải APK ký upload. Không gỡ app để vượt khác chữ ký.

Build Windows đã xử lý hai lỗi môi trường: daemon do IDE sinh ép JDK 25 được đưa về JDK 21; cache CMake riêng Google Sign-In được đặt ở đường dẫn ngắn qua init script cục bộ để tránh giới hạn Ninja 1.10.2. Không sửa SDK, registry hoặc mã thư viện. Chạy checker từ đường dẫn thật của repo; báo cáo trống khi chạy qua junction không được chấp nhận.

## Giới hạn và trạng thái phát hành

- Đã ghi và xem video 86 giây sau đăng nhập: Chat, Documents, inbox đã đọc và hai bản nháp chưa lưu. Tệp `C:/AI-HARNESS/output/Screen_recording_20261207_175147.webm`,41.047.769 byte, SHA-256 `ea8733deff49353146e044e6900375ec4c364478966b709b98018c3c3aeca354`. Không ghi màn nhập tài khoản hoặc email. Video là replay kiểm mở lại/read-idempotency, không thay metadata FCM lúc 12:26 hoặc phép đo nhắc lịch 10:30.
- Máy ảo có PAGE_SIZE 4096; chưa có runtime trên thiết bị 16 KB, thiết bị thật, TalkBack hoặc crash campaign. Quét tĩnh 16 KB không thay các phép đo này.
- Không xóa tài khoản thật hoặc diễn tập restore/rollback trên production. Account cleanup, cancel/TTL/concurrency/recovery được kiểm bằng bộ test database thật cô lập; không tuyên bố đã kiểm destructive production.
- `release-readiness.json` ghi bằng chứng mới nhưng các gate public store vẫn blocked. Policy/OAuth verification/Data safety/App access/Play Console và phát hành công khai chưa được duyệt. Không tự nộp store hoặc đổi quyền/VPS.
- Log chi tiết và video giữ tại `C:/AI-HARNESS/output/`; không đưa log thô, khóa, cấu hình riêng hoặc hồ sơ Harness vào Git. Ma trận/checkpoint giữ cục bộ. Chưa commit/push trước CP 2.

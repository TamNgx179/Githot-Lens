# Bàn giao Week 6 và nghiệm thu Week 7 của Tâm

**Ngày cập nhật:** 19/11/2026

**Nhánh tích hợp:** `feat/tam-week6`

**Mốc đối chiếu:** `3a1c656eaed789edc9b3ef4267ce17a299804da5` cùng các thay đổi Part6 trong working tree.

Tài liệu ghi nhận các chức năng Tâm đã triển khai, hợp đồng tích hợp và kết quả kiểm thử đã thực hiện. Các số liệu nghiệm thu bên dưới được đo trên môi trường kiểm thử local và APK QA Android riêng.

## 1. Tổng hợp chức năng đã triển khai

| Nhóm chức năng | Nội dung bàn giao |
| --- | --- |
| Giao diện dùng chung | Bộ component Clay với màu cam chủ đạo; nút, khung, popup, dropdown và font hỗ trợ tiếng Việt; giữ animation chuột khi tải. |
| Chat mobile | Thanh nhập tin nhắn và công cụ đính kèm; chọn tệp thiết bị, tài liệu trong Lens và chế độ tạo lịch; hiển thị lượt người dùng/AI; sidebar lịch sử, tạo cuộc trò chuyện, ghim, đổi tên, xóa và quản lý project. |
| Tài liệu | Xem trước và sửa nội dung bằng popup; chọn/thay một tệp, xử lý và hiển thị tiến độ; danh sách tài liệu với xem, xóa có xác nhận; dùng chung tài liệu cho Chat và Calendar. |
| Calendar | Tích hợp luồng tài liệu qua worker AI để chuẩn bị form lịch; dùng chung form tạo/sửa; chọn lịch đích, nhắc lịch, ngắt kết nối và xuất dữ liệu lịch; xử lý trạng thái Google đã ghi nhưng phản hồi chưa về. |
| Thông báo trong app | Màn danh sách thông báo, badge chưa đọc trên chuông, đánh dấu đọc khi chọn thông báo và mở kết quả tương ứng; ghép client đăng ký thiết bị với module thông báo dùng chung. |
| Form và bàn phím | Điều chỉnh bố cục nhập liệu, vùng cuộn và khoảng trống bàn phím; cập nhật Calendar/Profile và các popup tài liệu để dùng trên mobile. |
| Tài khoản | Ghép luồng xóa tài khoản bằng phiên Lens đang đăng nhập và popup xác nhận; không nhập mật khẩu hoặc xác nhận email; phân biệt lỗi yêu cầu xóa với trạng thái đã xóa tài khoản nhưng đang dọn dữ liệu liên quan. |
| Dọn dữ liệu và quyền sở hữu | Dọn dữ liệu theo owner, ngăn callback/job cũ ghi lại sau khi xóa, giữ dữ liệu tài khoản khác; ghép cleanup vào runtime chung và luồng khôi phục khi gián đoạn. |
| Android và cấu hình release | Phiên bản app `0.1.1`, Android `versionCode=2`; plugin giữ chính sách ký qua prebuild, tách cấu hình release khỏi debug và chặn release thiếu thông tin ký. |

## 2. Auth và xóa tài khoản

Luồng sử dụng: **Hồ sơ → Xóa tài khoản → Xác nhận**. Thay đổi mật khẩu vẫn giữ bước kiểm tra mật khẩu riêng của chức năng đó.

- `DELETE /v1/users/me` sử dụng session, `authVersion` và kiểm tra nguồn yêu cầu hiện có. Không bổ sung endpoint xóa vô danh hoặc quyền xóa chỉ dựa trên email.
- Giao dịch xóa vô hiệu hóa tài khoản/phiên và ghi nhận cleanup bền vững. Phản hồi giữ các trường tương thích `ok`, `deletedScope` và biên nhận `cleanup`.
- `cleanup.state=pending` biểu thị tác vụ dọn đã được tiếp nhận. Giao diện phân biệt trạng thái này với việc toàn bộ dữ liệu vật lý đã được dọn xong.
- Hủy popup không gửi yêu cầu xóa. Lỗi kết nối giữ nguyên phiên và dữ liệu để thử lại.
- Phản hồi đến trễ của phiên cũ không đăng xuất hoặc xóa dữ liệu của owner mới.
- Khi máy chủ đã xác nhận nhưng cleanup local lỗi, ứng dụng giữ marker khôi phục và hiển thị đúng trạng thái thay vì yêu cầu xóa tài khoản lần nữa.

### Dữ liệu được xử lý theo owner

| Kho dữ liệu | Cách xử lý đã triển khai |
| --- | --- |
| User, session, token xác minh/khôi phục, OAuth identity/grant/attempt | Xóa hoặc vô hiệu hóa trong giao dịch tài khoản. |
| Calendar connection, cache, job, operation và channel | Xóa dữ liệu đang hoạt động, đổi generation và chặn kết quả đến trễ. |
| `account_cleanup` | Lưu biên nhận và trạng thái xử lý tối thiểu, tách khỏi nội dung và credential. |
| `account_cleanup_payloads` | Credential phục vụ cleanup được mã hóa, TTL 24 giờ; hết hạn bị loại khỏi xử lý, Mongo TTL dọn vật lý bất đồng bộ. |
| Document job, input/GridFS, quota và upload ticket | Giữ dấu vết quyền sở hữu trong khi writer/lease còn hoạt động; sweeper dọn input và artifact sau khi an toàn. |
| RAG index, completion và báo cáo AI | Xóa theo owner và chặn handler/job cũ công bố dữ liệu trở lại. |
| Chat, project, tài liệu, trang và cloud reference local | Xóa hàng SQLite theo `owner_id`; giữ marker retry đến khi cleanup liên quan hoàn tất. |
| Calendar local và snapshot tạo sự kiện | Dọn đúng SecureStore namespace của owner, bao gồm pointer/index hỏng và orphan chunk chưa được lập chỉ mục. |
| Android journal và deletion fence | Dọn journal xác định được owner; ghi fence bền vững trước cleanup để chặn callback cũ. Giữ journal của owner khác và marker chống ghi lại. |

## 3. Calendar, worker và RAG

- Runtime tiếp tục dùng consumer `lens-jobs` và singleton lease dùng chung; giới hạn tổng concurrency là 3, không tạo consumer riêng cho từng tính năng.
- Calendar/job/RAG dùng owner, generation và lease để ngăn stale writer, kết quả cũ hoặc tác vụ đã hủy/xóa công bố trở lại.
- Luồng account cleanup nhận diện các Google channel đã lưu và xử lý việc thu hồi grant; không xóa sự kiện Google/Android hoặc tài khoản Google trên điện thoại.
- Hàng rào giao dịch theo hashed grant phối hợp giữa cleanup cũ và cấp quyền mới. Grant đang được owner khác dùng được bảo toàn; trường hợp không xác định được xử lý bằng trạng thái attention.
- Lỗi provider được xử lý bằng retry/backoff và deadline hữu hạn. Trạng thái chưa xác nhận không bị chuyển thành thành công giả.

### Tương thích dữ liệu Android cũ

Native adapter nhận diện chính xác pointer, revision inventory và UUID chunk trong định dạng Expo SecureStore 57, kể cả dữ liệu chưa được ghi vào index. Adapter kiểm tên key, không giải mã nội dung và không xóa AndroidKeyStore alias dùng chung.

Journal quá 7 ngày hoặc không hợp lệ được dọn khi native module khởi tạo. Journal legacy còn mới nhưng không xác định được owner được giữ theo chính sách lưu trữ hiện hành; housekeeping này chạy khi module khởi tạo, không phải tác vụ nền khi app đã đóng.

## 4. Hợp đồng tích hợp thông báo và liên kết công khai

| Giao diện tích hợp | Hành vi đã ghép |
| --- | --- |
| `GET /v1/notifications/inbox` | Tải thông báo của owner hiện tại để hiển thị danh sách và trạng thái chưa đọc. |
| `POST /v1/notifications/inbox/:id/read` | Đánh dấu mục đã chọn là đã đọc, cập nhật badge. |
| `POST /v1/notifications/inbox/jobs/:jobId/read` | Đồng bộ trạng thái đọc khi mở kết quả theo job. |
| `POST /v1/notifications/devices` | Client gửi thông tin đăng ký do module thiết bị tạo bằng phiên Lens hiện tại. |
| `DELETE /v1/notifications/devices` | Gỡ ràng buộc cài đặt khi tắt thông báo hoặc kết thúc phiên theo luồng hiện có. |
| `GET /v1/auth/account-links` | Trả `privacyUrl` và `deletionUrl` được cấu hình hoặc `null`, với `Cache-Control: no-store`. |

Tâm tích hợp màn hình và client với module thông báo của Phát. Push kết quả job và thông báo nhắc giờ của ứng dụng Calendar là hai luồng riêng.

Policy popup dùng các component Clay hiện có, có trạng thái tải, thiếu liên kết, lỗi/thử lại và lỗi mở URL. Client/server chỉ nhận HTTPS cố định, không credential/query/fragment. Không tự đặt URL dự phòng. Phản hồi tải hoặc mở URL đến trễ sau khi đóng popup không khóa thao tác của popup mới.

## 5. Android và chính sách ký

- `app.config.ts` đặt phiên bản `0.1.1` và Android `versionCode=2`.
- `with-release-signing.cjs` ghép chính sách ký vào Gradle qua prebuild, chạy lại không chèn lặp.
- Release dùng signing config riêng, không fallback sang debug. Guard chặn thiếu signing inputs, debug alias/tên keystore mẫu, file không truy cập được hoặc versionCode không phù hợp.
- Debug vẫn build được để kiểm giao diện. Khóa và mật khẩu ký không được ghi vào app config hoặc Git.
- Đã kiểm đường từ chối release khi bốn signing inputs rỗng; artifact dùng để nghiệm thu Android trong đợt này là APK QA debug riêng.

## 6. Kết quả kiểm thử đã thực hiện

| Phạm vi | Kết quả |
| --- | --- |
| Backend build | `npm run api:build`: đạt. |
| Backend regression | 9 suite, 249 test đạt trong 151,5 giây; Mongo replica set 7.0.24 và Redis riêng. Bao gồm Auth, account cleanup, Calendar, cloud jobs, inbox, feature integration và RAG handler. |
| Mobile service | 85 suite, 821 test đạt; TypeScript đạt. |
| Mobile UI cuối | 34 suite, 383 test đạt trong 217,591 giây. |
| Native Kotlin | 12 test đạt: 3 owner cleanup, 4 Calendar time, 5 event colors. |
| Rules | 4 test và kiểm tra static đạt. |
| Dev tooling | 28 test đạt với Node 22.16 và `--experimental-strip-types`. |
| Native build | Build và test native đạt; APK QA riêng đóng gói bằng JDK 21 trong 4 phút 41 giây. |
| Release guard | `:app:bundleRelease --dry-run` bị chặn đúng tại kiểm tra thiếu signing inputs, exit 1 như kỳ vọng. |

### Nghiệm thu trên máy ảo Android Studio

Thiết bị: `Lens_Week6_API_36`, 720 × 1280, density 320. App QA có package/activity riêng `com.githotlens.app.part6qa`, dùng tài khoản và API/Mongo tổng hợp riêng.

- Đã mở/đóng popup chính sách tiếng Anh ở cỡ chữ 100% và tiếng Việt ở 130%.
- Đã nhập và lưu tài liệu với bàn phím Android mở; nội dung được giữ và nút Lưu thao tác được.
- Đã kiểm popup xóa không có ô mật khẩu hoặc xác nhận email; hủy giữ nguyên dữ liệu.
- Đã ngắt kết nối API thử, xác nhận lỗi được hiển thị và dữ liệu vẫn giữ nguyên; nối lại rồi thử xóa thành công.
- Sau xóa: tài liệu của owner từ 1 về 0; tài liệu của owner khác giữ nguyên 1. Orphan batch key của owner từ 4 về 0; key của owner khác giữ nguyên 1.
- Journal của owner bị xóa; journal owner khác giữ nguyên; journal hết hạn được dọn; durable owner fence tồn tại và marker cleanup local đã được giải phóng.
- Đăng nhập lại tài khoản thử sau xóa trả HTTP 401. Ứng dụng quay về màn hình đăng nhập và hiển thị trạng thái dọn dữ liệu liên quan.

**APK QA đã kiểm:** phiên bản `0.1.1`, code `2`.

**SHA-256:** `491b6b8493870646f98d38aac715eda3ade82b699fe337003b69cde1ad37b824`.

Đợt kiểm này xác nhận hành vi local và dữ liệu tổng hợp; worker/provider bị tắt trong môi trường QA. Các kết quả trên không được dùng làm bằng chứng FCM, Google revoke hoặc triển khai VPS thật.

Sau nghiệm thu đã gỡ package QA, dọn project build và Mongo tạm, dừng các tiến trình thử, khôi phục font/bàn phím máy ảo. Bundle app chính được mở lại bằng tiếng Việt ở màn hình đăng nhập; diff Part6 chưa thay APK của package chính.

## 7. Bổ sung nhắc lịch thiết bị ngày 27/11/2026

Đã sửa trường hợp Calendar Provider lưu đúng lời nhắc cho lịch `LOCAL` nhưng không có ứng dụng hiện thông báo. Module Android của Lens nhận tín hiệu nhắc, kiểm tra lại sự kiện/lời nhắc/instance còn hiệu lực và chỉ thông báo cho sự kiện cục bộ đã được Lens ghi nhận. Metadata chống trùng tách khỏi journal khôi phục bảy ngày; sửa, tắt nhắc, xóa sự kiện và xóa owner cập nhật hoặc dọn metadata/thông báo tương ứng. Nội dung sự kiện không được lưu trong kho metadata này.

Thông báo dùng kênh riêng, ẩn nội dung trên màn hình khóa theo mức PRIVATE và mở sự kiện qua ứng dụng lịch trên máy. Tín hiệu broadcast chỉ đánh thức bộ kiểm tra; payload không được dùng làm quyền truy cập hoặc nội dung thông báo. Lịch thuộc tài khoản Google tiếp tục dùng thông báo của ứng dụng lịch, không có bản Lens trùng. FCM và backend không thay đổi.

Nghiệm thu trên Android Studio API36, APK `com.githotlens.app` 0.1.1/code2, SHA-256 `1B6CFED31FF86BEA4B1504E5B7297E637B4EFB8859B81A76F06CF9DE24633564`, cập nhật tại chỗ bằng cùng khóa debug:

- Hai mẫu tổng hợp qua native writer thật bắt đầu ngày 27/11 lúc 09:22, kết thúc 09:52, nhắc trước năm phút. Tiến trình Lens đã đóng trước mốc nhắc; không chỉnh đồng hồ.
- Lúc 09:17, thanh thông báo có đúng một mục Lens cho mẫu LOCAL và một mục Google Calendar cho mẫu Google. Bấm từng mục mở đúng tên, giờ và lời nhắc của sự kiện tương ứng. Mục LOCAL không xuất hiện lại sau khi đã bấm đọc.
- Kiểm thử hồi quy manifest đã chạy thất bại trước sửa rồi đạt sau sửa. Kotlin đạt 17/17; kiểm thử công cụ phát triển đạt 50/50.
- Instrumentation riêng dùng Calendar Provider và NotificationManager thật đạt bảy kiểm tra nghiệp vụ. Hai kiểm tra khi từ chối POST_NOTIFICATIONS và một ca từ chối READ_CALENDAR cũng đạt; quyền bị thay đổi chỉ ở APK test, sau đó được khôi phục. Các ca instrumentation dùng thời gian điều khiển, không thay thế hai quan sát theo đồng hồ thật nêu trên.

Để kiểm lại, chạy `node --test scripts/dev/tests/local-calendar-reminder.spec.mjs` và các task Gradle `:lens-calendar:testDebugUnitTest`, `:lens-calendar:connectedDebugAndroidTest` trong project Android đã sinh. Runner native dùng lịch LOCAL thử riêng tên `Lens Week7 QA` và dọn các sự kiện do chính nó tạo. Kiểm thông báo đến giờ cần một mẫu mới, quyền thông báo/kênh nhắc được bật và app chạy nền.

Giới hạn: chưa đo máy thật/OEM, force-stop hoặc mọi biến thể lịch lặp/cả ngày. Thiết kế nhận tín hiệu Calendar Provider, không bảo đảm khi hệ thống đã chặn ứng dụng hoặc kênh thông báo. Sự kiện cũ không có metadata sở hữu được đăng ký khi người dùng lưu lại qua Lens, không tự quét nhận các sự kiện khác trên thiết bị. Lượt này chốt bản sửa nhắc LOCAL, không thay thế bộ 20 ca AI/worker hoặc 30 phiên sử dụng của Week7; chữ ký debug không phải chữ ký phát hành AAB.


## 8. Nghiệm thu bổ sung ngày 27/11/2026

Nhắc LOCAL dùng AlarmManager và danh mục sự kiện Lens đã ghi nhận, độc lập với CalendarAlerts. Bộ kiểm tra đọc lại sự kiện, instance và lời nhắc trước khi thông báo, chống trùng, cập nhật khi sửa/tắt/xóa hoặc xóa owner. Reboot, thay giờ/múi giờ và cập nhật package kích hoạt đối chiếu lại. Quyền báo thức chính xác được giải thích tại form nhắc LOCAL; thiếu quyền vẫn cho lưu nhưng hiển thị giới hạn, không hứa thông báo đúng giờ. Google tiếp tục do ứng dụng lịch phụ trách.

Đã sửa lỗi danh sách lịch thay đổi nền làm mất kết quả chọn nguồn đang tải. Popup trích bản nháp bỏ tiêu đề “AI xử lý”, rút gọn giải thích và chia riêng thông tin gửi, nội dung chọn, xác nhận. Văn bản dài có mở rộng/thu gọn; chưa tick không gửi, hủy không tạo tác vụ. Hai nút nằm ngang bên phải.

### Kết quả thực thi

- APK debug chính `com.githotlens.app` 0.1.1/code2, SHA-256 `F216CF53DE58AACFC9F8ABBD293C5150A0DB63CF2C952D5F206D82D989DE0F05`, Android Studio API36. JavaScript phục vụ từ nhánh sửa hiện tại qua Metro; popup được chỉnh trong đợt kiểm, không phải một bundle release bất biến.
- Ba mẫu LOCAL mới báo lúc 15:57, 15:58, 15:59 khi không có CalendarAlerts; bấm mở đúng tên, giờ và lời nhắc. Sau reboot và người dùng mở khóa, báo thức được phục hồi trước khi mở Lens; mẫu LOCAL tiếp theo báo lúc 16:59 và mở đúng sự kiện 17:04–17:34. Không thay đồng hồ để tạo bằng chứng.
- Google Calendar hiện thông báo mẫu riêng lúc 16:43, bấm mở đúng sự kiện. Các mẫu Google ở lượt 15:57–15:59 và 16:59 không quan sát được thông báo, giữ nguyên kết quả này. Đây là nguồn Google đồng bộ qua Android CalendarProvider, không phải bằng chứng ghi Google Calendar API của backend.
- Ba tác vụ AI thật nhận FCM khi Lens ở nền; bấm mở đúng tài liệu/kết quả. Inbox đọc làm giảm badge, mở lại mục đã đọc không giảm tiếp. Tùy chọn push trong app ban đầu tắt đã được bật bằng UI; quyền Android riêng đã bật. Không chỉnh env/VPS trong lượt này.
- Phiếu TAM01–TAM30 có 30/30 lượt đạt, không ghi nhận crash: **20 lượt thao tác Android, 4 lượt ghi/đọc lại native, 6 lượt worker tích hợp**. Đây là 30 lượt chức năng, không phải 30 phiên mobile độc lập hay 30 thiết bị. Một số khoảng kiểm UI nằm trong cùng luồng tích hợp. Ngắt/kết nối trong ba lượt là nguồn lịch thiết bị; không gọi đó là ba lần thu hồi OAuth Google.
- Bốn lượt native ghi dữ liệu mới, đọc lại đúng tiêu đề và retry cùng request trả cùng ID. Sáu lượt worker dùng runtime thật trên Mongo replica set/Redis riêng: SIGKILL sau checkpoint rồi resume, từ chối consumer thứ hai, hủy/expiry không phục hồi kết quả cũ. Kiểm thêm bốn owner đồng thời: ba handler chạy, tác vụ thứ tư chờ rồi hoàn tất, mỗi tác vụ thực thi một lần. Đây là tích hợp local, không phải restart/deploy VPS thật.
- Bộ mobile cuối: TypeScript đạt, 91 suite/959 test logic và 36 suite/409 test UI đạt. Kotlin 17 test đạt; instrumentation kiểm Calendar Provider/NotificationManager thật cho mất alert, nhiều nhắc, lặp, cả ngày và từ chối quyền. Instrumentation dùng thời gian điều khiển được ghi riêng với thông báo theo đồng hồ thật.

### Bộ dữ liệu và cách kiểm lại

`scripts/dev/tam-calendar-acceptance.mjs` xuất 20 ca cố định (10 ảnh, 10 văn bản), phiếu kết quả và 30 lượt chức năng. Mỗi kết quả thực thi cần build, môi trường, quan sát và tệp bằng chứng riêng kèm SHA-256 trong thư mục chạy. Công cụ kiểm cấu trúc/toàn vẹn, không tự xác minh sự thật của ghi nhận. `export` từ chối ghi đè thư mục có sẵn; pending/blocked không tính thành đã chạy.

```sh
node scripts/dev/tam-calendar-acceptance.mjs export <thu-muc-moi> <build-id>
node scripts/dev/tam-calendar-acceptance.mjs calendar <thu-muc>/calendar-results.json <build-id>
node scripts/dev/tam-calendar-acceptance.mjs trials <thu-muc>/trials.json <build-id>
node --test scripts/dev/tests/tam-calendar-acceptance.spec.mjs
```

Bộ AI ngày 25–26/11 giữ nguyên bằng chứng lịch sử: OCR native đủ 10 PNG, tổng 20 ca gửi qua bốn tác vụ Codex gpt-6.1-sol thật, đúng 19/20 (95%), không ghi lịch. CAL05 sai dấu tiêu đề từ OCR (“Gặp cổ vấn” thay vì “Gặp cố vấn”); không sửa điểm hay gán kết quả đó cho APK mới.

Bằng chứng chi tiết lưu tại Harness `evidence/logs/tam-week7-reminder-reliability`, không đưa task/checkpoint hay dữ liệu tài khoản vào repository sản phẩm. Phiếu hiện tại ở `acceptance-current`, kết quả worker ở `run-20261127-final`; lịch sử AI ở task `tam-week7-acceptance/run-20261125`.

### Phạm vi còn giới hạn

Chưa chứng minh máy thật/OEM, force-stop, trước lần mở khóa đầu tiên, mọi biến thể DST/exception của lịch lặp, đổi đồng hồ trực tiếp hay thông báo khi kênh bị tắt. Lỗi Calendar Provider tạm thời trong lần đánh thức chưa có retry riêng; đối chiếu tiếp khi thay đổi dữ liệu hoặc mở app. Danh mục nhắc cũ được giới hạn số lượng nhưng chưa có pruning theo tuổi riêng, có thể giữ lượt đánh thức hằng ngày. Không dùng các kết quả trên để bảo đảm mọi tình huống nền.

AAB ký khóa phát hành và nghiệm thu triển khai/restart singleton trực tiếp trên VPS chưa được thay thế bằng APK debug hay worker local. Bài rollback đã bỏ theo yêu cầu. Đợt này không triển khai lại hoặc cấu hình Firebase/IAM.

# Bàn giao múi giờ app — Tâm tuần 3

## Sửa lỗi lưu cài đặt ngày 28/10/2026

Máy ảo tái hiện lỗi lưu cả Theo thiết bị và Tự chọn: `NativeDatabase.execAsync` bị NullPointerException trong native SQLite. Database/schema không hỏng. PreferencesProvider nay giữ một kết nối SQLite riêng đã khởi tạo cho vòng đời provider, đọc và ghi lại trên cùng kết nối, chờ tác vụ đang ghi xong mới đóng; không mở lại handle cache mỗi lần Lưu. Không xóa database, không đổi schema hay các tùy chọn khác. Test tái hiện lỗi trước sửa đã thất bại đúng thông báo; sau sửa test đạt. Mobile typecheck và 652 test logic/276 test UI đạt; đã ghi thành công system và Asia/Bangkok trên SQLite của máy ảo, giữ light/vi. Đây là lỗi lưu cục bộ, độc lập với deploy/env Google trên VPS.

Kiểm tra local ngày26/10/2026: API build và314tests; mobile typecheck,649tests logic và267tests UI; native9tests; worker supervisor3tests; rules3tests+static vàdev3tests đều đạt. Chưa có bằng chứng chạy provider/VPS thật hoặc kiểm layout và đổi múi giờ hệ điều hành trên máy ảo cho thay đổi này.

## Quy tắc

Settings/Tùy chọn có Múi giờ: Theo thiết bị (mặc định) hoặc IANA riêng. Lưu trên từng bản cài, không đồng bộ lựa chọn giữa điện thoại A/B, không đổi giờ hệ điều hành hay timezone mặc định Google Calendar. UTC offset tính theo ngày sự kiện (bao gồm DST), không cố định Việt Nam–Mỹ12giờ. A nhập07:00 ngày26/10/2026 tại Việt Nam lưu00:00Z; B tại NewYork thấy20:00 ngày25/10/2026. Chọn Việt Nam trong Settings B lại thấy07:00, không ghi lại provider.

Tạo nhiều tài khoản dùng cùng snapshot múi giờ app nên cùng thời điểm; mỗi lịch có receipt riêng. Sự kiện cả ngày giữ ngày/UTC date-only và provider end-exclusive. Đổi múi giờ chỉ đổi hiển thị, không sửa sự kiện gốc. Chuỗi lặp giữ rule timezone đã tạo; form hiển thị appzone, submit series được chuyển về rulezone để không vô tình đổi lịch lặp tương lai. originalStartTime/etag không lấy lại từ giờ hiển thị. Quy tắc lặp ngoài subset hiện có vẫn read-only.

Backend kiểm IANA do client gửi, không chứng thực vị trí thực của điện thoại. Client cũ thiếu viewzone vẫn có behavior mặc định calendarzone; client mới bắt buộc native InZone bridge (cần rebuild), không giả vờ tương thích bản APK cũ. Stored batch cũ giữ nguyên timezone/input, không đổi requestId hoặc resend khi kết quả chưa rõ. Calendar range giữ overfetch UTC±1ngày hiện có, bao phủ toàn bộ IANA offset được hỗ trợ; timezone của view được giữ trong payload, không dùng làm syncToken/connection identity. Kết quả đọc được project cho từng caller; không sửa raw cache theo người xem.

## Tài liệu → lịch

Manifest chụp múi giờ app/referenceTime khi gửi, không đổi lúc retry. Kết quả giữ nguyên source/version/checksum. Nếu appzone đổi, review chuyển đủ ngày giờ rõ ràng sang zone mới; nguồn thiếu thì yêu cầu nhập lại ngày giờ, không đoán. Giờ gap/overlap DST bị chặn; cần người dùng chọn giờ hợp lệ. Kết quả AI không phải bằng chứng nội dung đúng, luôn kiểm quote/ngày giờ/zone/coverage trước xác nhận lưu. Không tự tạo lịch khi job hoàn tất, đọc lại hoặc mở lại app.

## Checklist trước deploy — không phải bằng chứng đã deploy

- Nhánh bàn giao feat/tam-week3-worker chứa worker995726c, tài liệucdb994e và maina589a5c (CI/CD của Phát), cùng thay đổi múi giờ đã duyệt CP2. Không tạo PR theo yêu cầu người dùng; commit/push không đồng nghĩa đã deploy.
- Build API và APK mới cùng contract viewzone/native InZone; mobile URL origin qua EXPO_PUBLIC_API_URL, không thêm/v1 hoặc key. Giữ user data, không WipeData.
- Chủ môi trường cấu hình đồng nhất LENS_DOCUMENT_CALENDAR_ENABLED=true cho API/worker chỉ ở demo được duyệt; provider/model và budget hợp lệ, demo consent riêng. Không đọc/ghi credentials vào Git/mobile.
- Worker profile calendar phải đang chạy đúng image, singleton/global concurrency3, Mongo replica set + Redis sẵn sàng. API readiness chỉ kiểm API/Mongo, không thay worker health. Authenticated GET/v1/integrations/features/worker phải ready; endpoint flag/capability không thay live proof.
- Phát xác nhận mount/quyền provider runtime cho cả worker và API: overlay production được đọc có mount Codex tại backend nhưng không thấy trên worker; overlay khác/VPS có thể khác. Không tự sửa deploy/Compose của Phát hoặc kết luận cấu hình VPS thiếu chỉ từ source này.
- Calendar enabled/OAuth/key/Redis hợp lệ và CALENDAR_WEBHOOK_URL HTTPS đúng/v1/integrations/google-calendar/webhook nếu bật watch. URL tồn tại không chứng minh đã đăng ký: cần active channel đúng connection/resource còn hạn, initial sync/renew, sửa sự kiện mẫu từ ngoài và thấy sync. Không log token/channel secret, không giả webhook header để đánh dấu đạt.
- CI xanh → candidate → switch theo pipeline Phát; backup/rollback theo runbook có sẵn, không reset volumes hay thêm consumer. Nếu worker hết replacement giữ unhealthy cần operator xử lý, không vô hạn restart để reset budget.

## Kiểm thử / còn nghiệm thu

Task-local evidence ghi command/count/outcome của lần chạy26October2026; không dùng số23October thay cho kết quả mới. Local: api:build/api:test với Mongo/Redis test riêng; mobile:check; native calendar Kotlin compile/unit; worker process; rules/dev checks. Chỉ công bố số đạt sau khi log hoàn tất.

Sau deploy cần demo với dữ liệu công khai/giả lập được duyệt: hai máy/appzone khác nhau, một tài liệu → AI thật → sửa/xác nhận một sự kiện, Google/native readback, all-day/DST/series, đóng/mở app, worker Linux/RAM/CPU/health và webhook thực. Chưa có các bằng chứng này thì chưa nghiệm thu toàn tuần3 hay release-ready. Không fault-test vào DB production hoặc tự tạo dữ liệu cá nhân để lấy PASS.

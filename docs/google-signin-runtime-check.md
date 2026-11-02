# Kiểm tra Google sign-in trên môi trường đang chạy

Ngày 28/10/2026, endpoint public `POST /v1/auth/google/native/start` với purpose `login` trả `503 GOOGLE_NOT_CONFIGURED`; cùng bước ở API local nhận được challenge hợp lệ. Không kiểm tra đăng nhập Google thật hoặc thu thập ID token trong phép thử này.

Điều này chỉ xác nhận backend public phục vụ yêu cầu chưa có audience đăng nhập khả dụng. File env mới nhất có `GOOGLE_CLIENT_IDS` vẫn có thể đúng: cần kiểm tra container đã được recreate bằng đúng file chưa, biến có bị ghi đè rỗng không, và domain có trỏ tới đúng bản backend không. Chưa có bằng chứng xác định trường hợp nào đang xảy ra trên VPS.

Backend dùng `GOOGLE_CLIENT_IDS` (danh sách phân cách bằng dấu phẩy). Giá trị phải chứa Web Client ID tương ứng `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` của bản mobile. `GOOGLE_OAUTH_CLIENT_ID`, `CALENDAR_GOOGLE_CLIENT_ID` và `CALENDAR_WEBHOOK_URL` không thay biến này trong bước native sign-in. Không thay danh sách ID hợp lệ hiện có bằng một giá trị mẫu.

Người quản trị VPS kiểm tra lần lượt:

1. Xác định backend container thực tế đang phục vụ domain và file env được pipeline dùng (`LENS_ROOT`, `secrets/compose.env`, `LENS_BACKEND_ENV_FILE`). Theo forced-command CI mặc định: `/srv/githot-lens/secrets/backend.docker.env`. Không kết luận đường dẫn trên VPS chỉ từ mặc định source.
2. Kiểm tra biến trong **process container**, chỉ xuất trạng thái có/không và số audience; không gửi toàn bộ `docker inspect`, env, OAuth secret hoặc token lên chat. So sánh ID ở máy quản trị với Web Client ID public của mobile.
3. Nếu file đã sửa nhưng container chưa nhận, recreate/redeploy backend theo pipeline hiện có, giữ volumes và cấu hình của các dịch vụ khác.
4. Gọi lại bước native start với `X-Lens-Client: mobile`. Thành công chỉ chứng minh backend tạo được challenge, chưa chứng minh package/SHA-1/Play Services/mobile ID đúng. Không log challenge/nonce/ID token.
5. Mở Google picker trên APK thật và để người dùng đăng nhập để nghiệm thu. Giữ kiểm nonce, challenge, audience và xác minh token; không tắt guard để tránh thông báo lỗi.

Không cần đưa client secret vào mobile. Việc thêm webhook là cấu hình riêng cho nhận thay đổi lịch, không sửa lỗi đăng nhập này. Task này không thay env hoặc deploy VPS.

## Có cần merge rồi deploy không?

- Sửa cấu hình đăng nhập của backend hiện có: không cần chờ merge thay đổi UI. Người quản trị xác minh đúng file và recreate/redeploy container để nhận env, rồi thử lại native start và đăng nhập.
- Test UI múi giờ và lịch trên máy: dùng APK/Metro từ nhánh đang làm được, không cần deploy VPS.
- Nghiệm thu Google Calendar với contract múi giờ tuần 3 và webhook: cần deploy backend/worker của nhánh tuần 3. Pipeline production hiện yêu cầu commit nằm trên main; thực hiện merge rồi deploy theo quy trình hiện có. Env đúng không chứng minh watch đã đăng ký hoặc luồng thực tế đã đạt.

## Kiểm tra folder, code và phiên bản ngày 28/10/2026

Máy ảo đã nhận APK `com.githotlens.app` cài lúc 17:08:40, Metro chạy từ `apps/mobile` của Githot Lens và các thay đổi UI của nhánh hiện lên trực tiếp. Studio mở nhầm project bài tập không tự thay cấu hình của API public; tuy nhiên đã chuyển Studio sang thư mục `apps/mobile/android` để tránh chạy nhầm cấu hình ở lần sau.

Fetch origin/main xác nhận main vẫn ở `a589a5c`; commit tuần 3 `e74fccd` chưa là ancestor của main. Pipeline production hiện chỉ nhận commit thuộc main nên chưa có bản tuần 3 qua pipeline đó. Không suy ra SHA đang chạy trên VPS vì chưa có quyền kiểm tra container trực tiếp hoặc bằng chứng triển khai thủ công.

Rà soát luồng native: mobile gọi `/auth/google/native/start` trước khi mở picker. Backend kiểm tra audience từ `GOOGLE_CLIENT_IDS`, tạo nonce/challenge và xác minh ID token sau khi picker trả kết quả. API public tiếp tục trả `503 GOOGLE_NOT_CONFIGURED` tại bước đầu; đổi folder Studio không sửa được phản hồi này. Bộ test auth/Google backend (Mongo replica set riêng, SDK Google được kiểm soát tại boundary) đạt 54/54 test, không phát hiện lỗi code ở các trường hợp đã kiểm. Đây không phải bằng chứng đăng nhập Google trên VPS đã hoạt động.

## Google Calendar báo chưa cấu hình

Nhóm cấu hình Calendar độc lập với `GOOGLE_CLIENT_IDS`: `CALENDAR_ENABLED=true`, `CALENDAR_GOOGLE_CLIENT_ID` và `CALENDAR_GOOGLE_CLIENT_SECRET` (hoặc fallback `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET`), `CALENDAR_TOKEN_KEY` gồm 64 ký tự hex và `REDIS_URL` hợp lệ. Nếu có `CALENDAR_WEBHOOK_URL`, URL phải là HTTPS public với đúng path webhook; cấu hình quota cũng phải hợp lệ. Người quản trị kiểm tra các điều kiện trong **container API và worker**, chỉ chia sẻ trạng thái thiếu/sai, không chia sẻ giá trị secret/token key.

So sánh với origin/main ngày28/10 cho thấy `CalendarConfig`, cấu hình auth và `NativeGoogleService` giống code nhánh tuần3. Do đó không thể quy thông báo "chưa cấu hình" chỉ cho việc chưa deploy commit tuần3. Deploy mới vẫn cần cho contract múi giờ/worker tuần3, nhưng nếu biến runtime không đúng thì deploy code đơn thuần vẫn giữ lỗi cấu hình.

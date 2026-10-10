# Githot Lens

## Hồ sơ và thông báo Android

Sau đăng nhập dùng thanh tab Chat/Tài liệu/Lịch/Hồ sơ và nút `+`; ba nghiệp vụ đầu hiện trạng thái chưa triển khai. Profile có PATCH thông tin/avatar, theme/ngôn ngữ, các thao tác Auth và policy prototype. `npm run verify` kiểm build/HTTP/MongoDB và boundary mock, chưa thay test native.

FCM trực tiếp: tạo Android app Firebase **cùng project/package** với Google OAuth, đặt đường dẫn `GOOGLE_SERVICES_FILE` theo mobile `.env.example` ở môi trường build (không env public). Cài lại development build bằng `npm run mobile:android` sau bổ sung native packages. BE đặt `FCM_ENABLED=true` và `GOOGLE_APPLICATION_CREDENTIALS` trỏ credential ngoài repo, hoặc ADC do hạ tầng cấp; không gửi key qua chat. Chỉ bật sau cấu hình/kiểm provider. Từ Profile bật notifications để xin quyền và đăng ký token. Sender nội bộ `NotificationsService.sendJobReady` đã có; hook job/outbox/consumer chưa triển khai, nên chưa tự phát thông báo job. Không public endpoint gửi tùy ý, không worker thứ hai.


## Test email khi chạy local

Đã có lệnh `npm run api:start:local:mail` (chạy `npm run api:build` trước). Lệnh nạp credentials qua runtime theo `apps/backend/.env.example`, tạo Cloudflare Quick Tunnel và tự đặt `PUBLIC_AUTH_URL` cho phiên chạy; không ghi secret hoặc URL tạm vào `.env`. Cài cloudflared từ [nguồn chính thức](https://developers.cloudflare.com/tunnel/downloads/), đặt `CLOUDFLARED_PATH` tới executable, hoặc trên Windows đặt trong `.harness/tools/cloudflared.exe` (được Git bỏ qua).

API mặc định chỉ nghe `127.0.0.1:3000`; tunnel đi qua bridge chỉ cho phép `GET /v1/auth/action`, chặn các API/method/query khác, không chuyển bearer/cookie. Cloudflare chỉ phục vụ HTML bridge; token reset ở fragment được browser chuyển sang `githotlens://auth/action`, không gửi lên tunnel. Đây là môi trường phát triển, không phải production: URL đổi khi chạy lại và link cũ không dùng được khi tunnel đã dừng. Giữ terminal chạy trong khi mở email; Ctrl+C dừng API/tunnel. Nếu không cấp `MONGODB_URI`, DB dev tạm mất dữ liệu khi dừng; không dùng cho dữ liệu cần giữ.

Android development build cần API URL đúng cổng và `adb reverse tcp:3000 tcp:3000`; nếu dùng emulator thì Metro/SDK phải chạy riêng. Không dùng Expo Go cho Google native. SMTP gửi tới email của từng tài khoản có mật khẩu; Gmail người gửi chỉ là đích mail test đã được cho phép, không thay thế recipient của user. Tài khoản chỉ Google chưa có mật khẩu và email không tồn tại vẫn nhận response chung nhưng không nhận mail reset. Link reset hết hạn sau 15 phút, single-use; thành công phải đăng nhập lại. Khi đang ở Home, link email hợp lệ vẫn mở form reset.

Kiểm bridge: `npm run dev:check`; kiểm toàn bộ: `npm run verify`. SMTP accepted chỉ chứng minh máy chủ mail nhận thư, không chứng minh inbox nhận; phải kiểm Inbox/Spam và thao tác reset trên Android thật. Không tự động gửi mail thật trong test suite.

Githot Lens là ứng dụng trợ lý AI trên điện thoại. Người dùng trò chuyện, gửi ảnh hoặc tài liệu, yêu cầu đề xuất lịch rồi kiểm tra và xác nhận trước khi lưu vào lịch của điện thoại.

Ứng dụng ưu tiên đọc nội dung và lưu lịch sử trên máy, thích nghi với thiết bị yếu, đồng thời có phương án xử lý khi mất mạng hoặc người dùng không cấp quyền.

## Trạng thái

Ngày 08/10/2026: đã có **Auth BE NestJS/MongoDB và giao diện Auth mobile**: đăng ký/xác minh/đăng nhập/Google native Credential Manager/quên-reset-đổi mật khẩu/refresh/logout/RBAC/hồ sơ/xóa dữ liệu auth hiện có. Intro animation rồi bố cục ảnh 30%/form 70%, hỗ trợ giảm chuyển động. AI/lịch/jobs/admin/worker/CD vẫn là khung/mục tiêu. Chưa production/store hoặc kiểm Google/SMTP/native thật.

Giao diện Auth dùng tiếng Anh, icon mắt và logo Google chính thức; minh họa có nền đào/cam được đóng gói offline. Intro dùng Lottie riêng từ kho chính thức LottieFiles (3 giây sau khi JS sẵn sàng), không dùng hình robot; giảm chuyển động bỏ qua intro, lỗi hoặc quá 3,5 giây chuyển vào Auth. Xem [nguồn asset và prompt minh họa](apps/mobile/assets/auth/README.md). Cần build lại development client sau khi thêm thư viện native Lottie.

Layout Auth: ảnh nền tràn ngang phía trên và form trắng bo góc chồng nhẹ phía dưới. Login/register chuyển qua liên kết cuối form, không dùng thanh tab. Chỉ hiển thị đăng nhập email và Google đã có contract; không dựng nút Apple, Guest hoặc tùy chọn lưu phiên chưa có nghiệp vụ.

## Tài liệu

Auth cập nhật 08/10/2026: đăng ký hợp lệ cấp phiên và vào ngay, không gửi mail xác minh; emailVerified=false, duplicate 409 không ghi đè account. Quên mật khẩu vẫn gửi mail khi SMTP/MAIL_FROM/PUBLIC_AUTH_URL đầy đủ. Google dùng cùng Web Client ID ở mobile/backend, Android client chỉ cấu hình package/SHA-1 trên Console. Đã kiểm backend 43 tests và mobile 32 tests, gồm mapping lỗi Nitro; provider thật chưa nghiệm thu.

- [Đặc tả sản phẩm và hệ thống](docs/product-spec.md): bối cảnh, mục tiêu, phạm vi, giới hạn, quy tắc, tình huống xử lý và tiêu chí nghiệm thu.
- [Kiến trúc tổng quan](docs/architecture.md): sơ đồ và các flow; lựa chọn backend NestJS chia module, cấu trúc source/DTO/schema/controller/service và các tầng kiểm thử.
- [Nghiên cứu và nguồn tham khảo](docs/research.md): đối chiếu tài liệu đề tài, kiểm tra tính khả thi và những điểm cần thử nghiệm.
- [Kế hoạch 8 tuần](docs/implementation-plan.md): Tâm, Thanh, Phát làm fullstack theo ba nhóm tính năng riêng, có đầu ra mỗi tuần; Nam phụ trách docs, báo cáo và slide cuối kỳ.
- [Thiết kế DB](docs/database-design.md): vai trò SQLite/MongoDB/Redis, schema/index, transaction, TTL và tương thích rollback.
- [Auth, platform admin và CD](docs/product-spec.md#tai-khoan-xac-thuc-va-phan-quyen): hợp nhất trong spec; tài khoản/OAuth, feature flags, 5 image và rollback.
- [Quy định đóng góp](CONTRIBUTING.md) và [mẫu MR/PR bắt buộc](docs/mr-template.md): đọc trước khi làm, điền khi review.
- [Danh sách kiểm tra phát hành](docs/store-release.md): Google Play, quyền riêng tư, kiểm thử, ký ứng dụng và vận hành.

Tài liệu gốc: “Đặc tả đề tài Githot Lens (bản 1.1).pdf”, do người dùng cung cấp. Không đưa bản PDF cá nhân vào kho mã. Những điều chỉnh so với bản gốc được giải thích trong tài liệu nghiên cứu.

Hướng đề xuất: **React Native + Expo + TypeScript; SQLite lưu trên máy; nhận dạng chữ, xử lý PDF và lịch hệ thống; NestJS gọi Gemini; Redis/BullMQ và worker riêng cho tài liệu dài trên cloud.** Chỉ triển khai Android. Đề xuất bổ sung MongoDB phía server lưu trạng thái job/outbox và dữ liệu bảo mật; volume tệp riêng trên VPS lưu nội dung job tạm, không phải kho hội thoại cloud.

Đã chốt theo PDF 1.1: không Google Calendar OAuth/REST, không webhook Google và không worker đồng bộ lịch trên server trong MVP. Google Calendar ↔ lịch hệ điều hành do bộ đồng bộ tài khoản trên điện thoại xử lý; Lens đọc lại lịch khi mở/quay lại app, vào màn hình lịch hoặc người dùng làm mới. Thay đổi chỉ xuất hiện sau khi đã tới kho lịch trên máy, không cam kết thời gian đồng bộ cloud.

Phần mở rộng đã được người dùng duyệt: người dùng chủ động chọn xử lý tài liệu dài trên server và đồng ý nội dung gửi/lưu tạm. Sau khi server nhận đủ đầu vào và xác nhận tiếp nhận bền vững, app có thể đóng; worker tiếp tục theo tình trạng hạ tầng và hạn xử lý. Mở lại app lấy trạng thái/kết quả bằng mã job có kiểm quyền. Upload chưa xong hoặc chỉ mới tạo mã job chưa bảo đảm đã có công việc được tiếp nhận.

Hàng đợi AI trên máy và tác vụ OCR/PDF ngoài luồng giao diện vẫn cần thiết; chúng không phải Redis/BullMQ worker. Chat thường giữ streaming trực tiếp; chỉ tài liệu dài vào queue server. Worker chỉ trả câu trả lời/bản nháp, không đọc/ghi lịch native. Xem ranh giới, flow job và cập nhật lịch trong [kiến trúc](docs/architecture.md).

Các lệnh scaffold đã có trong package.json; xem hướng dẫn bên dưới. Tiêu chí nghiệm thu trong tài liệu chưa được xác nhận là đã đạt.

Bổ sung mục tiêu vận hành: admin web nội bộ/feature flags; rollback thủ công bằng nút manual job trên CD (không admin), kèm auto rollback. API/worker tách container từ cùng image release; tối đa 5 digest Lens trên host, không tính image hạ tầng. MongoDB không thay SQLite mobile. Chưa có admin/CD/branch protection chạy thật.

Scope mới: tài khoản email/password + Google đăng nhập do Tâm sở hữu; không Google Calendar OAuth. Admin/rollback đã gộp vào spec. [Mẫu MR](docs/mr-template.md) dùng đúng bản nhóm cung cấp: What changed / Why / Verification evidence / How to re-test; không còn pull_request_template. Copy mẫu vào description và thay hết hướng dẫn bằng nội dung thật. Validator/CI chưa triển khai tại repo này; xem [CONTRIBUTING](CONTRIBUTING.md).

## Chạy khung source

`.harness/` chỉ phục vụ công cụ local và đã được gitignore, không đưa vào MR. Mọi thay đổi còn lại phải qua MR/PR đúng mẫu và review, không push trực tiếp main.

Node 22.13+; từ root repo: `npm install`, `npm run mobile:start`; backend: `npm run api:build` rồi `npm run api:start` (loopback 127.0.0.1:3000). Kiểm: `npm run verify`. Runtime cần MongoDB replica set và JWT secret ngẫu nhiên theo apps/backend/.env.example. Google/SMTP có thể cấu hình sau; chưa cấu hình Google trả 503, email phản hồi generic accepted không khẳng định đã gửi. Xem [contract Auth và cách kiểm](docs/architecture.md#auth-runtime-hien-co).

### Chạy Android local bằng SDK của Android Studio

Từ root repo, chạy `npm run api:build` rồi `npm run api:start:local` trong terminal thứ nhất. Runner local nạp `apps/backend/.env`; nếu thiếu `MONGODB_URI`, nó tạo replica set test riêng ở port 27018, dữ liệu tạm sẽ mất khi dừng runner. Không thay đổi MongoDB đang chạy ở port 27017. Không dùng runner này cho production.

Trong terminal thứ hai, đặt `ANDROID_HOME` tới Android SDK và `JAVA_HOME` tới JBR của Android Studio. Mở máy ảo có Google Play, đặt `EXPO_PUBLIC_API_URL=http://127.0.0.1:3000` cho phiên development, chạy `adb reverse tcp:3000 tcp:3000` rồi `npm run mobile:android`. Lệnh Android sinh folder native được Git bỏ qua, build/cài development client và mở Metro; không dùng Expo Go. Android Studio mở folder `apps/mobile/android` sau khi sinh. Lần đầu cần tải Gradle/SDK/dependencies.

Google OAuth phải đăng ký package `com.githotlens.app` và SHA-1 đúng chứng chỉ của variant trong Gradle `signingReport`, không mặc định coi chứng chỉ debug của máy và project giống nhau. Gửi link xác minh/quên mật khẩu cần `PUBLIC_AUTH_URL` là domain HTTPS thật truy cập được; không tự gửi mail khi khởi chạy runner.

VS Code: mở chính folder repo Githot Lens, chọn Terminal → Run Task → `Lens: Start backend local`, rồi `Lens: Run Android` (không chạy trùng phiên đang hoạt động). Tasks giả định đường dẫn SDK/JBR Windows mặc định, đã mở đúng một emulator/device; nếu SDK nằm chỗ khác, sửa `options.env` và đường dẫn adb trong `.vscode/tasks.json`. Muốn màn hình emulator gọn, trong Android Studio bật File → Settings → Tools → Emulator → Launch in the Running Devices tool window, rồi khởi chạy AVD từ Device Manager. Không cần extension VS Code để nhúng emulator; web preview không thay thế việc test Google native, SecureStore và API Android.

Máy dev hiện dùng JDK 21 ở `C:/Program Files/Java/jdk-21.0.10` cho task Android; sửa đường dẫn nếu máy khác. Không đổi Java toàn hệ thống. Nếu Android Studio tự sinh `android/gradle/gradle-daemon-jvm.properties` với `toolchainVersion=25`, Gradle sẽ bỏ qua lựa chọn `JAVA_HOME=21`; cần chọn tiêu chí daemon 21 cho project local và xác nhận bằng `gradlew.bat --version`. Folder native được Git bỏ qua; không sửa dependency hoặc xóa toàn bộ Android chỉ để xử lý lỗi chọn JDK.

Build Windows trong đường dẫn repo dài đã cần cấu hình local ở `apps/mobile/android/app/build.gradle`: đặt `android.externalNativeBuild.cmake.buildStagingDirectory` thành `file("${System.getProperty('user.home')}/.cache/githot-lens/cxx")` và `android.defaultConfig.externalNativeBuild.cmake.arguments "-DCMAKE_OBJECT_PATH_MAX=240"`. Cache native ngắn giúp CMake rút gọn tên object, tránh lỗi Ninja `Filename longer than 260 characters`; không di chuyển source hoặc thay đổi thiết lập bảo mật Windows. Đây là chỉnh sửa folder Android sinh tự động, cần áp dụng lại nếu sinh lại native bằng prebuild clean.

Bằng chứng Android local 08/10/2026: `npm run mobile:android` build APK debug thành công, cài package `com.githotlens.app` trên `Medium_Phone` API 36; Metro bundle và giao diện Auth hiển thị trong Running Devices. AVD hiện chọn `hw.gpu.mode=software` và đã Cold Boot (giữ dữ liệu), sau khi chế độ auto gặp màn hình đen/ANR. Đã nối `adb reverse` cổng 3000 và 8081; API readiness trả ready. Google/SMTP thật, thiết bị thật và bản release vẫn chưa được nghiệm thu. Backend local đang dùng DB tạm nên dữ liệu mất khi dừng runner.

Folder ngoài auth/OAuth/users/RBAC chủ yếu .gitkeep/module rỗng. apps/admin, apps/worker, packages và deploy chỉ khung. Google dùng react-native-nitro-google-signin 2.3.0 + Nitro Modules 0.37.1; Android autolinking và Web Client ID tường minh, không Firebase. Cần rebuild development build; không Expo Go. Hướng dẫn: [tạo OAuth](docs/google-oauth-setup.md).

Test dùng Jest/ts-jest, không sinh dist-test. BE test HTTP + MongoDB replica set tạm (tải binary lần đầu), SMTP/Google là external mocks; FE kiểm session và contract form/deep link, không chứng minh Keychain/Keystore trên máy thật. Sau cài dependencies ngày 08/10, npm báo 43 cảnh báo (27 moderate, 16 high), chưa xử lý bằng downgrade/force. Native build, Google/SMTP thật và deletion phối hợp jobs/storage tương lai vẫn là gate chưa đạt.

Mobile: refresh token trong Expo SecureStore, access token chỉ memory; không SQLite/AsyncStorage/log. Web: refresh HttpOnly/Secure/SameSite cookie, access memory. BE `src/features` tổ chức theo nghiệp vụ; `src/infrastructure` chứa config/database. FE `src/features` chứa TypeScript/React, còn `modules` chỉ dành cho Expo native Kotlin, không phải lớp nghiệp vụ thứ hai.

Cấu trúc source: `apps/mobile` là FE, `apps/backend` là NestJS API (tên cũ gateway). Mobile tổ chức theo tính năng: `screens`, `components`, `context` khi cần, `api`, `services`, `storage`, `types`, `tests`; `src/app` ghép providers/runtime, `src/shared` chứa HTTP client/component/storage dùng chung, `assets` giữ tài nguyên offline và giấy phép. Không dùng folder `repositories` ở cả FE và BE. BE vẫn module/controller/service/dto/schemas; service inject Mongoose Model. Xem [cấu trúc chi tiết](docs/architecture.md#auth-runtime-hien-co).

Luồng Google: app xin challenge/nonce BE → Credential Manager hiện chọn tài khoản → app gửi ID token + challengeId → BE kiểm chữ ký/audience/nonce và consume một lần → access memory/refresh SecureStore. Không callback Google về BE hoặc client secret cho luồng mobile. Email HTTPS bridge vẫn cần domain thật.

Bằng chứng sau sắp lại source 08/10/2026: verify:frontend (typecheck + 30 tests) exit 0; verify:backend (build + 39 tests) exit 0; harness validation và git diff --check đạt. Có thêm 6 test HTTP client chung: origin/route, bearer không cookie, 401/503 và timeout. Không đổi giao diện trong lượt refactor; các lượt UI trước đã xem trên web preview, không thay bằng chứng native. Expo bundled mapping kỳ vọng RN 0.86.3 trong khi source nền vẫn pin 0.86.0: cần rà compatibility trước native build, không nhận gate SDK/device đã đạt. Chưa commit/push/deploy trong lượt này.

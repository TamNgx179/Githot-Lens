# Githot Lens

Ứng dụng trợ lý AI dành cho **Android**, hỗ trợ trò chuyện, đọc ảnh/tài liệu và đề xuất lịch. Người dùng kiểm tra, xác nhận trước khi lưu lịch vào điện thoại.

## Tính năng

**Đã có source triển khai:**

- Đăng ký, đăng nhập email và Google native; quên/đổi mật khẩu, quản lý phiên và phân quyền.
- Hồ sơ cá nhân: avatar, tên hiển thị, số điện thoại, địa chỉ.
- Giao diện cam, intro Lottie, chế độ Light/Dark và ngôn ngữ EN/VN.
- Đăng ký token và bộ gửi thông báo FCM; chưa nối vào luồng hoàn tất job.

Calendar có source cấp quyền Android riêng, chọn lịch sở hữu, đọc cache, tạo/sửa sự kiện thường có xác nhận và worker Redis/BullMQ chạy riêng. Google sign-in vẫn chỉ xác thực Lens. Kết nối Google thật cần cấu hình và kiểm thử sau cấp quyền, test giả lập không thay nghiệm thu provider.

Chat và Tài liệu dùng UI gốc của Thanh, SQLite theo owner/phiên đăng nhập. Composition root của Tâm nối picker/OCR, trạng thái thiết bị, gửi trang đã kiểm vào cloud và SSE chat có disclosure/consent. Chat backend mặc định tắt bằng `LENS_CHAT_ENABLED`; thiếu cấu hình online vẫn dùng được local. Không sửa thay thuật toán/UI bên trong feature của Thanh/Phát.

Worker chung có admission/quota/outbox và tổng concurrency tối đa 3 cho Calendar/tài liệu/RAG. Thiếu processor thì intake text lưu `waiting_handler` tối đa 24 giờ, không giả thành công. RAG demo có typed JSON/result và đăng ký handler vào worker hiện có khi bật cấu hình; hỏi đáp vẫn khóa mặc định chờ kiểm định relevance của Phát. Raw PDF/ảnh cloud, processor tài liệu thật, benchmark và release chưa được nghiệm thu. Xem [bàn giao tích hợp mới](docs/tam-feature-integration-handoff.md); [bàn giao intake trước đó](docs/week2-integration.md) ghi phạm vi lịch sử.

Project chưa được nghiệm thu bản release hoặc sẵn sàng phát hành Google Play.

Kiểm thử backend bằng `npm run api:test` cần Docker Engine đang chạy. Runner tự tạo Redis riêng trong tmpfs và Mongo replica set test, chạy suite rồi dọn đúng container test. Không trỏ suite vào Mongo/Redis của người dùng. `npm run mobile:check` kiểm type và các test mobile; test source boundary không thay kiểm UI/TalkBack trên máy thật.

## Công nghệ và source

React Native + Expo + TypeScript cho mobile; NestJS + MongoDB cho backend. SQLite lưu Chat/Tài liệu local; Redis/BullMQ dùng cho consumer chung và Mongo giữ job/outbox bền vững.

```text
apps/
  mobile/
    src/app/             # Navigation, providers và runtime
    src/features/        # Màn hình, component và API theo tính năng
    src/shared/          # Component, HTTP client và tiện ích dùng chung
    assets/              # Hình ảnh, icon và animation
    modules/             # Module native của Expo
  backend/
    src/features/        # Module, controller, service, DTO và schema
    src/infrastructure/  # Cấu hình và kết nối database
    test/                # Kiểm thử backend
  worker/                # Consumer chung, handler Calendar trong backend module
  admin/                 # Khung giao diện quản trị
packages/                # Khung mã dùng chung
deploy/                  # Khung triển khai
scripts/                 # Công cụ chạy local và kiểm tra
docs/                    # Tài liệu project
```

## Chạy local

### 1. Chuẩn bị

- Node.js 22.13+, npm, Docker Desktop (Linux containers), Android Studio và Android SDK.
- Cấu hình `ANDROID_HOME`, `JAVA_HOME` phù hợp SDK/JDK của máy; thêm `adb` vào PATH.
- Mở máy ảo có Google Play. Google native cần development build, **không dùng Expo Go**.

Tại thư mục gốc project:

```sh
npm ci
```

Sao chép `apps/backend/.env.example` thành `apps/backend/.env` và `apps/mobile/.env.example` thành `apps/mobile/.env`. Mỗi máy tự điền cấu hình, không cần lấy `.env` của người khác:

- `apps/backend/.env`: bắt buộc điền `JWT_ACCESS_SECRET` ngẫu nhiên ít nhất 32 byte. Có thể tạo riêng trên máy bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Compose cấp sẵn địa chỉ MongoDB và Redis. Google/SMTP chỉ cần khi thử những tính năng đó.
- `apps/mobile/.env`: mẫu dùng `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000` cho máy ảo Android Studio truy cập Docker backend trên máy tính. Nếu dùng `adb reverse tcp:3000 tcp:3000` thì đổi thành `http://127.0.0.1:3000`. Đây là địa chỉ API, không phải khóa bí mật.
- Google: `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` ở mobile phải khớp Web Client ID trong `GOOGLE_CLIENT_IDS` của backend. Android OAuth client đăng ký package `com.githotlens.app` và SHA-1 của bản build; luồng native không dùng Web Client Secret.

Không commit `.env` hoặc khóa bí mật. Dùng các file `.env.example` để xem tên biến.

Không có cấu hình Google/SMTP/FCM vẫn có thể thử đăng ký và đăng nhập email, hồ sơ và xóa tài khoản. Không coi Google sign-in, email xác minh/đặt lại mật khẩu hoặc thông báo là đã chạy nếu chưa cấu hình dịch vụ tương ứng. Bản phát hành phải dùng địa chỉ backend HTTPS thật.

### 2. Backend + database bằng Docker Compose (mặc định)

Mở Docker Desktop ở chế độ Linux containers, cấu hình backend `.env` như trên rồi chạy:

```sh
npm run stack:up
npm run stack:seed
npm run stack:status
npm run stack:check
```

Compose chạy backend, MongoDB replica set và Redis; chỉ API mở trên `127.0.0.1:3000`. Dữ liệu nằm trong named volumes, giữ khi restart/down. `stack:seed` thêm tối đa 2 profile demo, không ghi đè account cũ: `demo@lens.example` / `LensDemo2026!`. Không dùng dataset này trên production. Worker dùng profile Compose `calendar`; bật bằng `docker compose --profile calendar up -d worker`. Tên profile giữ tương thích nhưng consumer đã dùng chung; không thêm worker riêng cho tài liệu/RAG.

`npm run stack:down` dừng stack nhưng giữ dữ liệu; không dùng `down -v` nếu cần giữ DB. Cấu hình này dành cho development trên máy, không phải bản deploy VPS có DB authentication/TLS/backup.

### Backend trên host (tùy chọn)

```sh
npm run api:build
npm run api:start:local
```

API local chạy tại `http://127.0.0.1:3000`. Nếu để trống `MONGODB_URI`, runner tạo MongoDB replica set tạm ở cổng 27018; **dữ liệu mất khi dừng**. Muốn giữ dữ liệu, cấu hình URI tới MongoDB replica set riêng.

### 3. Android

Trong terminal khác, sau khi máy ảo đã mở:

```sh
npm run mobile:android
```

Lệnh build/cài app và mở Metro; lần đầu cần tải dependencies. Những lần sau chỉ cần `npm run mobile:start` nếu không đổi phần native. Sau khi sửa `.env`, dừng Metro cũ rồi chạy `npm run start --workspace @githot-lens/mobile -- --clear` và tải lại app. Nếu dùng địa chỉ `127.0.0.1` cho API, chạy lại `adb reverse tcp:3000 tcp:3000` sau khi khởi động máy ảo.

Muốn xem điện thoại ngay trong IDE: mở `apps/mobile/android` bằng Android Studio, bật **Settings → Tools → Emulator → Launch in the Running Devices tool window**, rồi mở máy ảo tại Device Manager.

### Firebase / thông báo đẩy (FCM)

Thông báo "kết quả sẵn sàng" dùng Firebase project **`githot-lens`** (cùng Google Cloud project với đăng nhập Google), app Android `com.githotlens.app`. Thiếu bước này app vẫn chạy, chỉ không nhận push.

1. Nhờ người quản lý Firebase thêm email của bạn vào project `githot-lens` (**Users and permissions**, role Viewer là đủ).
2. Firebase Console → ⚙️ **Project settings** → **General** → app Android `com.githotlens.app` → tải `google-services.json`. Lưu **ngoài repo**, vd `D:\secrets\githot-lens\google-services.json`.
3. Trong `apps/mobile/.env`: `GOOGLE_SERVICES_FILE=<đường dẫn tuyệt đối tới file đó>`.
4. Sinh lại phần native rồi build như bình thường:
   ```sh
   cd apps/mobile
   npx expo prebuild --platform android
   npm run android
   ```
   Không dùng `--clean`: nó tạo lại `android/app/debug.keystore`, đổi SHA-1 nên đăng nhập Google hỏng và không cài đè được app cũ. Phải đặt `GOOGLE_SERVICES_FILE` **mỗi lần prebuild**; thiếu thì APK ra không có Firebase.
5. Kiểm: `android/app/google-services.json` tồn tại và `android/app/build.gradle` có `com.google.gms.google-services`.

Không commit `google-services.json`. **Không bao giờ** tải, gửi hay commit key service account (file JSON có `"type": "service_account"`): key gửi FCM chỉ nằm trên server, xem `deploy/README.md` mục FCM. APK release cần upload keystore riêng (`LENS_UPLOAD_*`, `apps/mobile/plugins/release-signing.gradle`), do người phụ trách phát hành giữ.

### Google Calendar khi phát triển local

Bật Calendar API trong cùng Google Cloud project. OAuth consent dùng External/Testing và thêm test users. Data Access thêm `calendar.calendarlist.readonly` và `calendar.events.owned`. Android client phải đúng package/SHA-1. Web client cho server auth code thuộc cùng project. Không cần API key hoặc public callback cho cấp quyền native. Client secret không đặt trong mobile/Git/chat.

Tự điền `apps/backend/.env` theo `.env.example`:

```dotenv
CALENDAR_ENABLED=true
CALENDAR_GOOGLE_CLIENT_ID=<Web client ID>
CALENDAR_GOOGLE_CLIENT_SECRET=<Web client secret>
CALENDAR_TOKEN_KEY=<32 random bytes encoded as 64 hex characters>
CALENDAR_WEBHOOK_URL=
```

Tạo khóa bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` trong terminal của bạn, lưu local và không gửi vào chat. Giữ khóa qua restart, đổi/mất khóa cần ngắt và cấp quyền lại. Compose tự đặt REDIS_URL cho API/worker. Backend trên host cần Redis thật và tự đặt REDIS_URL phù hợp, không dùng Redis production cho test.

```sh
npm install
docker compose --profile calendar up -d --build --wait
npm run mobile:android
```

`apps/mobile/modules/lens-calendar` được autolink khi tạo/build Android. Không commit folder android sinh tự động. Native module mới cần build lại dev client, không chỉ reload Metro. Chỉ dùng máy ảo đã mở trong Android Studio, không khởi động máy thứ hai.

Trong app: nút **Thêm** full chiều ngang mở lựa chọn **Lịch trên máy / Google Calendar**. Chọn lịch và xác nhận xong, nút đổi thành **Lịch trên máy** hoặc email Google đã liên kết. Bấm lại nút này để đổi lịch hoặc ngắt liên kết, có bước xác nhận; lựa chọn nguồn lưu riêng theo tài khoản Lens. Nút **Tạo công việc** nằm trong khung danh sách của ngày. Bấm tháng/năm để chọn ngày xa (2026–2100), hoặc dùng Hôm nay/hai mũi tên. Mỗi công việc chỉ lưu vào một nguồn đã chọn và cần xác nhận. Lens bằng mật khẩu vẫn kết nối Google được, Google email không phải trùng Lens. Ngắt nguồn chỉ bỏ liên kết với Lens, không xóa sự kiện hay tài khoản trên máy.

Lịch trên máy dùng Calendar Provider của Android, cần READ_CALENDAR để đọc và WRITE_CALENDAR khi ghi. Quyền chỉ được hỏi trong luồng tương ứng; từ chối không chặn phần khác của app. Sau khi cấp quyền ghi, yêu cầu đã xác nhận chỉ tiếp tục nếu Lens đang hoạt động và vẫn đúng tài khoản, nguồn lịch và định danh lịch ban đầu. Việc mở hộp cấp quyền không tự được coi là đổi nguồn. Chọn lịch có sẵn, không tự tạo tài khoản/lịch provider mới. Không phải máy nào cũng có lịch offline-only; lịch tài khoản có thể được Android đồng bộ bởi nhà cung cấp. Lịch chỉ xem không nhận thao tác tạo/sửa. Chỉ sửa sự kiện thường một ngày; lịch lặp/cả ngày/nhiều ngày mở ứng dụng lịch của nguồn để sửa. Adapter truy vấn ngoài UI thread, giới hạn khoảng ngày/số sự kiện, đóng cursor và chỉ nghe ContentObserver khi màn đang hoạt động. Không tự upload lịch máy lên backend hoặc AI.

Các sự kiện được phép trùng hoàn toàn hoặc chồng một phần thời gian trong cùng ngày. Mỗi yêu cầu tạo mới có mã riêng và giữ thành sự kiện riêng, không tự gộp hay đổi giờ. Giờ kết thúc của từng sự kiện vẫn phải sau giờ bắt đầu. Mã yêu cầu cũ chỉ dùng để khôi phục đúng thao tác đó, không dùng làm mã cho một sự kiện mới.

Sau xác nhận tạo/sửa, dialog hiển thị vòng xoay và nơi đang lưu, khóa thao tác đóng khi đang xử lý. Kết quả đã được nguồn lịch xác nhận được đưa ngay vào danh sách, không coi job đang chờ là đã lưu. Sau 30 giây chờ foreground hoặc khi lỗi/paused/unknown, chuyển sang phục hồi và cho đóng an toàn; đóng không hủy yêu cầu đã gửi, không tạo ID mới để gửi lại. Google write commit vào Mongo outbox rồi producer gửi job ID ngay tới queue chung, không đợi tick 60 giây; producer lỗi vẫn có worker cứu từ outbox. Không tạo consumer trong API. Tiêu đề giữ Unicode tiếng Việt; UniKey trên Windows và bộ gõ Android là hai đường nhập khác nhau, cần kiểm riêng trên máy ảo.

Màn Lịch Google kiểm metadata cache của backend mỗi 15 giây khi foreground/focused, chỉ tải lại sự kiện khi thời gian cập nhật/nguồn đổi. Không gọi Google API mỗi 15 giây. Khi ẩn app/đổi tab, vòng kiểm này dừng. Webhook chỉ đánh dấu thay đổi, worker tải lại dữ liệu và khoảng ngày đang xem; không hứa cập nhật tức thì. Nút làm mới vẫn là yêu cầu sync thủ công có cooldown. Native permission, lifecycle và các loại lịch cần QA trên máy thật trước phát hành.

Local mặc định không bật webhook; có thể thử bằng tunnel HTTPS public chỉ mở đường webhook, không công khai toàn bộ backend. Worker tick ~60s chỉ kiểm due metadata, đối soát ~15 phút có jitter, cho connection hoạt động trong 7 ngày gần đây. Làm mới có cooldown ≥60s chung thiết bị. Đồng bộ nhiều trang lưu checkpoint/resume, chỉ publish cursor/revision sau đủ trang. Một consumer, ≤3 active, giới hạn RAM riêng. Dừng máy/Docker thì không đồng bộ nền. HTTP provider có limiter project/Google account, PATCH tính 3 đơn vị, retries hữu hạn không nhân SDK×queue. Env RPM là policy app, không phải quota Google được cấp. Cache cap 5.000 event/snapshot, quá cap giữ snapshot cũ và báo lỗi, không công bố đã sync đủ.

Hết daily/project quota không tự hứa reset sau 60s. Operator kiểm quota/reset thực trước khi xóa Redis breaker `lens-calendar:breaker`, rồi kết nối lại nếu connection paused. Không đổi key/project/account để né quota. Unknown write không đổi ID hay báo lưu thành công, kiểm Google trước khi tạo lại.

Sau này đặt `CALENDAR_WEBHOOK_URL=https://<domain>/v1/integrations/google-calendar/webhook` khi HTTPS public/certificate hoạt động. Watch bind channel/resource/token, renewal có overlap và reconcile vẫn chạy. Local để trống. Refresh token External/Testing với Calendar scopes có thể hết hạn sau 7 ngày, cần cấp quyền lại. Phát hành cần OAuth verification/policy, không coi Testing là bản store-ready.

### 4. Email local (tùy chọn)

Cấu hình `SMTP_URL`, `MAIL_FROM` trong backend `.env` và cài [cloudflared](https://developers.cloudflare.com/tunnel/downloads/). Chạy lệnh sau **thay cho** `api:start:local`:

```sh
npm run api:start:local:mail
```

Runner mở tunnel chỉ cho trang reset mật khẩu. Giữ terminal chạy khi mở link email; URL tạm thay đổi khi khởi động lại.

## Kiểm tra và đóng góp

Lịch: nút làm mới giao job cho worker ngay khi được nhận, không chờ nhịp đối soát 60 giây. Loading nhỏ trong khung ngày và từng thẻ chỉ hiện khi người dùng bấm làm mới, dữ liệu cũ vẫn giữ khi tải. Đồng bộ nền cập nhật im lặng, không hiện loading hoặc đếm ngược cooldown; giới hạn quota/cooldown vẫn được backend thực thi. Loading thủ công dừng khi job hoàn tất, bị hoãn/lỗi hoặc sau tối đa 30 giây, không coi hết loading là lưu thành công. Chi tiết dùng dấu X để đóng, nút **Chỉnh sửa** và **Xóa sự kiện** rõ màu. Xóa yêu cầu xác nhận và thực hiện tại đúng nguồn Google/lịch máy đã liên kết, không xóa cả bộ lịch hoặc tài khoản. Google dùng webhook HTTPS kết hợp đối soát dự phòng; lịch máy dùng observer của Android. Không cam kết cập nhật tức thì khi mạng/provider/Android sync chậm. Native xóa cần build lại Android, không chỉ reload JavaScript. Kiểm thử thật nên dùng sự kiện tạm do người dùng tự tạo và xác nhận xóa.

```sh
npm run verify
npm run release:check
```

`verify` chạy kiểm tra source, typecheck, test và build backend; không thay kiểm thử Android thật. `release:check` chặn phát hành khi thiếu bằng chứng nghiệm thu.

Đọc [quy định đóng góp](CONTRIBUTING.md), [rule code/store](docs/store-coding-rules.md) và dùng [mẫu MR](docs/mr-template.md) trước khi gửi thay đổi.

**Mỗi lần vào code phải đọc phần liên quan và làm theo [Spec](docs/product-spec.md) + [Architecture](docs/architecture.md).** Nếu cần đổi thiết kế, thống nhất trước và cập nhật tài liệu trong cùng MR.

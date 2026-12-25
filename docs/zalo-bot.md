# Zalo bot: cài đặt và vận hành

Nhắn riêng cho bot, hoặc gọi bot trong nhóm bằng @tên-bot, để tạo lịch. Bot gửi lại nội dung để xác nhận; người dùng trả lời `OK` thì mới lưu. Bot không tải ảnh hay tệp. Trong nhóm, Zalo chỉ gửi cho bot tin nhắc tên bot hoặc trích lời bot.

**Giới hạn gói Basic của Zalo** (đọc ngày 23/12/2026): 50 người dùng mỗi bot, 3 nhóm, 3.000 tin gửi đi mỗi tháng. 50 người chỉ đủ cho nhóm thử, **không đủ để phát hành công khai**. Muốn mở rộng, cần hỏi Zalo về gói cao hơn trước.

**Thông báo đẩy:** mỗi tin nhắn tạo được nháp gửi một thông báo tới máy đã bật "Thông báo đẩy" trong Hồ sơ. Bấm vào sẽ mở đúng nháp, hoặc mở danh sách nếu tin có nhiều lịch. Thông báo không chứa nội dung lịch và viết theo ngôn ngữ đang chọn trong app. Nháp cũng nằm trong chuông của app cho tới khi được lưu, bỏ hoặc hết hạn. Cần `FCM_ENABLED=true` và cờ `jobReadyPush` đang bật; worker là nơi gửi.

## 1. Tạo bot

1. Trong Zalo, tìm Official Account **Zalo Bot Manager**, mở menu **Tạo bot**. Tên phải bắt đầu bằng "Bot".
2. Zalo gửi **Bot Token** qua tin nhắn. Ai có token đều điều khiển được bot: không gửi qua chat nhóm, không chụp màn hình, không commit.
3. Mở mã QR của bot trong Zalo và đọc link bên trong, dạng `https://zalo.me/<dãy số>`, để dùng cho `ZALO_BOT_URL` (bỏ `?src=qr`, đổi `http` thành `https`). Dãy số này **khác** `id` mà API `getMe` trả về. Mở thử link: trang phải hiện đúng tên bot. `https://zalo.me/` không có dãy số chỉ mở trang chủ Zalo.

## 2. Đặt biến trên server

Mở file `LENS_BACKEND_ENV_FILE` bằng trình soạn thảo (không dùng `echo`, vì giá trị sẽ nằm trong lịch sử shell):

| Biến | Giá trị |
| --- | --- |
| `ZALO_BOT_ENABLED` | `true` |
| `ZALO_BOT_TOKEN` | token Zalo gửi |
| `ZALO_BOT_WEBHOOK_SECRET` | chuỗi ngẫu nhiên 32-256 ký tự `A-Z a-z 0-9 _ -`, ví dụ kết quả của `openssl rand -hex 32` |
| `ZALO_BOT_URL` | `https://zalo.me/<dãy số trong mã QR>` |

Cần thêm `LENS_CHAT_ENABLED=true` và provider AI chính có trong `CHAT_PRIVATE_DATA_PROVIDERS`. Bot không dùng provider dự phòng. API và worker dùng chung file này; **worker phải chạy** (profile `calendar`) thì tin nhắn mới được xử lý.

**Kiểm tra trước khi bật:** `deploy/Caddyfile` trên server phải là bản có dòng `request>headers>X-Bot-Api-Secret-Token delete` trong khối `format filter`. Bản cũ sẽ ghi webhook secret vào log.

Sau đó tạo lại container để nhận biến mới:

```sh
alias lens='docker compose -f compose.yaml -f deploy/compose.prod.yaml --env-file deploy/.env.prod --profile calendar'
lens up -d --wait backend worker
lens restart caddy
```

## 3. Đăng ký webhook

Lệnh dưới đọc token và secret từ biến trong container, nên chúng không xuất hiện trong lịch sử shell hay danh sách tiến trình. Chỉ thay tên miền:

```sh
lens exec -T -e HOOK_URL=https://TEN-MIEN/v1/integrations/zalo/webhook backend node -e '
const e = process.env;
fetch(`https://bot-api.zaloplatforms.com/bot${e.ZALO_BOT_TOKEN}/setWebhook`, { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ url: e.HOOK_URL, secret_token: e.ZALO_BOT_WEBHOOK_SECRET }) })
  .then(async r => { const b = await r.json(); console.log(r.status, b.ok, b.result?.url); })
  .catch(() => console.log("Khong goi duoc Zalo"));'
```

Kết quả đúng là `200 true` kèm URL. Zalo tự gửi một yêu cầu thử; server trả 200 và bỏ qua.

Kiểm tra bằng tài khoản thử: nhắn bot một câu bất kỳ, bấm link bot gửi trên điện thoại có Lens, xác nhận trong app, rồi gửi một câu có tên việc, ngày và giờ. Trả lời `OK`: lịch phải xuất hiện trong Google Calendar, hoặc trong Lens nếu chưa kết nối.

**Bot nhận tin nhưng im lặng:** token sai. Token đúng có dạng `số:chuỗi`; `getMe` với token sai trả về `404 Not Found`.

## 4. Thử trên máy (không cần server)

Worker tự hỏi Zalo để lấy tin, nên máy không cần địa chỉ công khai. Nên tạo một bot riêng để thử: bot đang có webhook sẽ không lấy tin kiểu này được.

1. Mở `apps/backend/.env` bằng trình soạn thảo và đặt:

   ```
   NODE_ENV=development
   LENS_CHAT_ENABLED=true
   ZALO_BOT_ENABLED=true
   ZALO_BOT_MODE=polling
   ZALO_BOT_TOKEN=<token của bot thử>
   ZALO_BOT_WEBHOOK_SECRET=<chuỗi ngẫu nhiên>
   ZALO_BOT_URL=https://zalo.me/<dãy số trong mã QR>
   ```

   Cần `NODE_ENV=development` vì Docker image mặc định là `production`, và chế độ này bị từ chối ở production. Secret vẫn bắt buộc vì dùng để mã hóa; tạo bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

2. Trong cùng file, đặt AI: mặc định là `AI_PROVIDER=gemini`, cần `GEMINI_API_KEY`, `GEMINI_MODEL` và `CHAT_PRIVATE_DATA_PROVIDERS=gemini`. Dòng cuối cho phép gửi tin nhắn tới Gemini: gói miễn phí chỉ được dùng với câu bịa để thử, không dùng tin thật. Không chép cài đặt này lên server.

3. Chạy trong PowerShell ở thư mục gốc dự án:

   ```powershell
   docker compose --profile calendar up -d --build --wait
   docker compose logs -f worker | Select-String ZALO_BOT
   ```

4. Mở bản app dev trỏ vào backend trên máy (xem `docs/development.md`), nhắn bot một câu rồi bấm link bot gửi. App nối server chung không dùng được link của bot thử.

| Log của worker | Nghĩa |
| --- | --- |
| `ZALO_BOT_POLLING_RUNNING` | đang nhận tin |
| `ZALO_BOT_POLLING_WEBHOOK_SET` | bot còn webhook; tự gỡ (mục 6) nếu chắc không server nào đang dùng |
| `ZALO_BOT_POLLING_TOKEN_REJECTED` | sai token |
| `ZALO_BOT_POLLING_ANOTHER_POLLER` | có worker khác đang lấy tin, tự thử lại |
| `ZALO_BOT_POLLING_FAILED` | mạng hoặc Zalo lỗi, tự thử lại |
| `ZALO_BOT_POLLING_REFUSED_IN_PRODUCTION` | còn thiếu `NODE_ENV=development` |

Zalo chưa ghi rõ tin nhóm có những trường nào. Để tìm hiểu, đặt `ZALO_BOT_DEBUG_SHAPE=true`: log `ZALO_BOT_SHAPE` chỉ có tên trường, kiểu dữ liệu, loại chat, tin có bắt đầu bằng @ không và người gửi đã liên kết chưa. Không có nội dung, id hay tên. Tắt lại khi xong.

## 5. Dùng trong nhóm

1. Trưởng nhóm thêm bot bằng link **Mời Bot vào nhóm** của Zalo. Tính năng nhóm đang là Beta.
2. Mỗi người tự liên kết trong **chat riêng** với bot. Bot không bao giờ gửi link kết nối vào nhóm.
3. Trong nhóm, gõ `@tên-bot Họp nhóm thứ Ba 9h phòng B2`. Có thể thêm `/lich` trước nội dung. Lịch vào tài khoản của người gửi. Ghi thêm email thành viên (tối đa 10) thì sau khi người gửi trả lời `OK`, người dùng Lens có email đã xác minh đó nhận bản nháp riêng để tự duyệt; bot không cho nhóm biết email nào có tài khoản, và không gửi email cho AI.

- `HỦY` trong nhóm chỉ bỏ hoặc xóa lịch của chính người đó ở nhóm này; ngắt kết nối phải làm trong chat riêng.
- Nếu Zalo dùng id khác cho cùng một người ở nhóm và chat riêng, bot không ghép được và chỉ nhắc liên kết. Bot không đoán theo tên. Phải kiểm tra điều này với bot thật trước khi hứa có tính năng nhóm.
- Nếu tên bot còn lẫn vào nội dung lịch, đặt `ZALO_BOT_NAME` đúng tên hiển thị trong @nhắc-tên.
- Bot chưa đọc nội dung tin được trích dẫn.

## Xác nhận rồi mới lưu

1. Người dùng gửi lịch. Bot gửi lại đúng nội dung sẽ lưu (giờ Việt Nam; thiếu giờ kết thúc thì tính một tiếng) và hỏi "Đúng chưa?". Lúc này chưa lưu gì.
2. Trả lời `OK` để lưu, `HỦY` để bỏ, hoặc nhắn phần cần sửa. Lịch gửi thêm được gộp vào cùng câu hỏi, tối đa 10; `OK` áp dụng cho mọi lịch đang hiện.
3. Sau `OK`:

| Trường hợp | Kết quả |
|---|---|
| Đã kết nối Google Calendar | Lưu thẳng. Bot chỉ báo "Đã lưu" khi Google xác nhận. `HỦY` trong một giờ sẽ xóa, trừ lịch đã bị sửa |
| Chưa kết nối Google Calendar | Lens tự lưu vào lịch máy ở lần mở app kế tiếp, nếu người dùng đã chọn lịch máy và cấp quyền. Nếu chưa thì là bản nháp |
| Google Calendar mất kết nối, hết lượt hoặc từ chối | Bản nháp trong Lens |
| Thiếu giờ hoặc quy tắc lặp chưa rõ | Bản nháp trong Lens |
| Không trả lời trong 30 phút | Bản nháp trong Lens, có thông báo đẩy |

Server không ghi được lịch máy; chỉ app đang mở mới ghi được. Mỗi lịch dùng tối thiểu hai tin trả lời của bot trong hạn mức tháng. Trong chat riêng, khi đã kết nối Google Calendar, câu hỏi xác nhận có thêm dòng "trùng giờ với lịch đã có" kèm giờ của lịch đó. Server không đọc tên lịch kia, không gửi giờ bận cho AI và không báo trong nhóm. Google chậm quá 4 giây hoặc lỗi thì bot hỏi như thường. `OK` vẫn lưu.

`HỦY KẾT NỐI` ngắt Zalo khỏi Lens.

## 6. Tắt hoặc đổi token

- Tắt: đặt `ZALO_BOT_ENABLED=false`, chạy lại `lens up -d --wait backend worker`. Webhook trả 404; người dùng vẫn hủy liên kết và xem bản nháp cũ được. Cờ `chat` trong trang admin cũng dừng việc gọi AI ngay.
- Gỡ webhook: chạy lại lệnh ở mục 3 với `deleteWebhook` thay cho `setWebhook` và `body: "{}"`.
- Lộ token: tạo token mới trong Zalo Bot Manager, đổi `ZALO_BOT_TOKEN`, tạo lại container và đăng ký webhook lại.
- Đổi `ZALO_BOT_WEBHOOK_SECRET`: link kết nối và tin nhắn đang chờ sẽ hỏng (tối đa 15 phút); liên kết và bản nháp không ảnh hưởng.

Gỡ webhook trên máy, trong PowerShell (token lấy từ biến trong container):

```powershell
@'
fetch('https://bot-api.zaloplatforms.com/bot' + process.env.ZALO_BOT_TOKEN + '/deleteWebhook', { method: 'POST' })
  .then(async r => { const b = await r.json(); console.log(r.status, b.ok); }).catch(() => console.log('Khong goi duoc Zalo'));
'@ | docker compose --profile calendar exec -T worker node -
```

## 7. Dữ liệu và giới hạn

| Dữ liệu | Thời hạn |
| --- | --- |
| Liên kết: id Zalo, tên hiển thị, thời điểm và phiên bản đồng ý | đến khi hủy liên kết hoặc xóa tài khoản |
| Link kết nối dùng một lần (chỉ lưu hash có khóa), id và tên Zalo | 10 phút |
| Số tin bot gửi mỗi ngày, không có danh tính | 100 ngày |
| Nhóm đã dùng bot (chỉ hash) | 30 ngày |
| Danh sách lịch vừa tạo để `HỦY`, mã hóa, không có nội dung | 1 giờ |
| Nội dung tin nhắn và câu trả lời đang chờ gửi, mã hóa AES-256-GCM | xóa ngay khi xử lý xong, tối đa khoảng 15 phút |
| Vài tin nhắn trước và câu hỏi lại gần nhất của bot (nhớ tối đa 3 lượt hỏi liên tiếp), mã hóa | đến khi đủ thông tin, bỏ hoặc hỏi quá 3 lượt; tối đa khoảng 10 phút sau tin cuối |
| Bản nháp | 7 ngày, hoặc khi lưu, bỏ, hủy liên kết, xóa tài khoản |
| Dấu chống xử lý trùng: hash id tin nhắn, không có id Zalo sau khi xong | 3 ngày |
| Bộ đếm giới hạn theo id | tối đa khoảng 1 ngày |

- Mỗi người: 6 tin gọi AI/phút, 40 tin/ngày, 50 bản nháp chờ. Mỗi id Zalo: 40 trả lời/giờ, người chưa liên kết 5 link/giờ. Gửi nháp qua email: 40 lượt/ngày mỗi người gửi, 20 lượt/ngày mỗi người nhận.
- Mỗi nhóm: 30 trả lời/ngày, trong đó tối đa 6 lời nhắc liên kết; mỗi người chưa liên kết 1 lời nhắc/giờ. Quá giới hạn thì bản nháp vẫn được tạo, bot chỉ không trả lời.
- **Hạn mức tháng.** Zalo tính mỗi tin bot gửi (gói Basic: 3.000) và không có API xem số còn lại, nên Lens tự đếm theo ngày giờ Việt Nam. Xem ở trang admin, mục **Zalo bot**. Tài liệu Zalo không nói rõ hạn mức mở lại lúc nào; Lens giả định đầu tháng.

  | Đã dùng | Bot làm gì |
  |---|---|
  | Dưới 80% | Bình thường |
  | Từ 80% | Bỏ câu hướng dẫn trong nhóm, giảm số trả lời mỗi giờ và số link kết nối. Log `ZALO_BOT_QUOTA_LOW` |
  | Từ 95% | Lịch mới vào thẳng bản nháp trong Lens kèm thông báo đẩy, không hỏi lại trong Zalo; báo mỗi người một lần mỗi ngày. Vẫn trả lời `OK` cho lịch đang chờ và gửi link kết nối |
  | Zalo trả lỗi 429 | Ngừng gửi, vẫn nhận tin và tạo bản nháp. Câu hỏi chưa gửi được chuyển thành bản nháp ngay. App báo bot tạm hết tin. Thử lại sau mỗi 6 giờ và đầu tháng; log `ZALO_BOT_QUOTA_PAUSED`, `ZALO_BOT_QUOTA_RESUMED`. Người mới chưa kết nối được |

  Sau khi nâng gói: đặt `ZALO_BOT_MONTHLY_LIMIT`, `ZALO_BOT_USER_LIMIT`, `ZALO_BOT_GROUP_LIMIT` trong file env của backend và worker, khởi động lại hai service, rồi bấm **Thử gửi lại** trên trang admin nếu bot đang ngừng gửi.
- Worker dừng quá 15 phút thì tin đang chờ bị bỏ, người dùng cần gửi lại.
- Tin nhắn đi qua Zalo và provider AI. Cập nhật chính sách quyền riêng tư và `docs/data-inventory.md` trước khi mở cho người dùng thật.

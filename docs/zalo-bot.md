# Zalo bot: cài đặt và vận hành

Nhắn riêng cho bot, hoặc gọi bot trong nhóm bằng @tên-bot, để tạo bản nháp lịch chờ duyệt trong Lens. Bot không ghi vào lịch và không tải ảnh hay tệp. Trong nhóm, Zalo chỉ gửi cho bot tin nhắc tên bot hoặc trích lời bot.

**Giới hạn gói Basic của Zalo** (đọc ngày 23/12/2026): 50 người dùng mỗi bot, 3 nhóm, 3.000 tin gửi đi mỗi tháng. 50 người chỉ đủ cho nhóm thử, **không đủ để phát hành công khai**. Muốn mở rộng, cần hỏi Zalo về gói cao hơn trước.

**Thông báo đẩy:** mỗi tin nhắn tạo được nháp gửi một thông báo tới máy đã bật "Thông báo đẩy" trong Hồ sơ. Bấm vào sẽ mở đúng nháp, hoặc mở danh sách nếu tin có nhiều lịch. Thông báo không chứa nội dung lịch. Cần `FCM_ENABLED=true` và cờ `jobReadyPush` đang bật; worker là nơi gửi.

## 1. Tạo bot

1. Trong Zalo, tìm Official Account **Zalo Bot Manager**, mở menu **Tạo bot**. Tên phải bắt đầu bằng "Bot".
2. Zalo gửi **Bot Token** qua tin nhắn. Ai có token đều điều khiển được bot: không gửi qua chat nhóm, không chụp màn hình, không commit.
3. Lấy link HTTPS mở bot (từ trang hoặc mã QR của bot) để dùng cho `ZALO_BOT_URL`.

## 2. Đặt biến trên server

Mở file `LENS_BACKEND_ENV_FILE` bằng trình soạn thảo (không dùng `echo`, vì giá trị sẽ nằm trong lịch sử shell):

| Biến | Giá trị |
| --- | --- |
| `ZALO_BOT_ENABLED` | `true` |
| `ZALO_BOT_TOKEN` | token Zalo gửi |
| `ZALO_BOT_WEBHOOK_SECRET` | chuỗi ngẫu nhiên 32-256 ký tự `A-Z a-z 0-9 _ -`, ví dụ kết quả của `openssl rand -hex 32` |
| `ZALO_BOT_URL` | link HTTPS mở bot |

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

Kiểm tra bằng tài khoản thử: trong app lấy mã, gửi mã cho bot, trả lời `OK`, rồi gửi một câu có tên việc, ngày và giờ. Bản nháp phải xuất hiện trong Lens.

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
   ZALO_BOT_URL=<link HTTPS mở bot>
   ```

   Cần `NODE_ENV=development` vì Docker image mặc định là `production`, và chế độ này bị từ chối ở production. Secret vẫn bắt buộc vì dùng để mã hóa; tạo bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

2. Trong cùng file, đặt AI: mặc định là `AI_PROVIDER=gemini`, cần `GEMINI_API_KEY`, `GEMINI_MODEL` và `CHAT_PRIVATE_DATA_PROVIDERS=gemini`. Dòng cuối cho phép gửi tin nhắn tới Gemini: gói miễn phí chỉ được dùng với câu bịa để thử, không dùng tin thật. Không chép cài đặt này lên server.

3. Chạy trong PowerShell ở thư mục gốc dự án:

   ```powershell
   docker compose --profile calendar up -d --build --wait
   docker compose logs -f worker | Select-String ZALO_BOT
   ```

4. Mở bản app dev trỏ vào backend trên máy (xem `docs/development.md`), lấy mã liên kết, gửi cho bot rồi trả lời `OK`. Mã lấy từ app nối server chung sẽ không dùng được ở đây.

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
2. Mỗi người tự liên kết trong **chat riêng** với bot. Không gửi mã vào nhóm: mã lộ trong nhóm bị hủy ngay.
3. Trong nhóm, gõ `@tên-bot Họp nhóm thứ Ba 9h phòng B2`. Có thể thêm `/lich` trước nội dung. Bản nháp chỉ vào Lens của người gửi.

- `OK` và `HUY` trong nhóm không ảnh hưởng liên kết.
- Nếu Zalo dùng id khác cho cùng một người ở nhóm và chat riêng, bot không ghép được và chỉ nhắc liên kết. Bot không đoán theo tên. Phải kiểm tra điều này với bot thật trước khi hứa có tính năng nhóm.
- Nếu tên bot còn lẫn vào nội dung lịch, đặt `ZALO_BOT_NAME` đúng tên hiển thị trong @nhắc-tên.
- Bot chưa đọc nội dung tin được trích dẫn.

## 6. Tắt hoặc đổi token

- Tắt: đặt `ZALO_BOT_ENABLED=false`, chạy lại `lens up -d --wait backend worker`. Webhook trả 404; người dùng vẫn hủy liên kết và xem bản nháp cũ được. Cờ `chat` trong trang admin cũng dừng việc gọi AI ngay.
- Gỡ webhook: chạy lại lệnh ở mục 3 với `deleteWebhook` thay cho `setWebhook` và `body: "{}"`.
- Lộ token: tạo token mới trong Zalo Bot Manager, đổi `ZALO_BOT_TOKEN`, tạo lại container và đăng ký webhook lại.
- Đổi `ZALO_BOT_WEBHOOK_SECRET`: mã liên kết và tin nhắn đang chờ sẽ hỏng (tối đa 15 phút); liên kết và bản nháp không ảnh hưởng.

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
| Mã liên kết (chỉ lưu hash có khóa) | 10 phút |
| Nội dung tin nhắn và câu trả lời đang chờ gửi, mã hóa AES-256-GCM | xóa ngay khi xử lý xong, tối đa khoảng 15 phút |
| Tin nhắn trước và một câu hỏi lại của bot, mã hóa | đến câu trả lời kế tiếp, tối đa khoảng 10 phút |
| Bản nháp | 7 ngày, hoặc khi lưu, bỏ, hủy liên kết, xóa tài khoản |
| Dấu chống xử lý trùng: hash id tin nhắn, không có id Zalo sau khi xong | 3 ngày |
| Bộ đếm giới hạn theo id | tối đa khoảng 1 ngày |

- Mỗi người: 6 tin gọi AI/phút, 40 tin/ngày, 50 bản nháp chờ. Mỗi id Zalo: 5 mã sai/giờ, 40 trả lời/giờ, người chưa liên kết 3 hướng dẫn/giờ.
- Mỗi nhóm: 30 trả lời/ngày, trong đó tối đa 6 lời nhắc liên kết; mỗi người chưa liên kết 1 lời nhắc/giờ. Quá giới hạn thì bản nháp vẫn được tạo, bot chỉ không trả lời.
- Zalo tính mỗi câu trả lời vào hạn mức tin nhắn hằng tháng của bot. Hết hạn mức thì bản nháp vẫn được tạo nhưng bot ngừng trả lời; mỗi 6 giờ và đầu tháng bot thử lại một lần. Log worker ghi `ZALO_BOT_QUOTA_PAUSED skippedReplies=...` và `ZALO_BOT_QUOTA_RESUMED`. Trong lúc đó không liên kết mới được vì người dùng không thấy câu hỏi xác nhận.
- Worker dừng quá 15 phút thì tin đang chờ bị bỏ, người dùng cần gửi lại.
- Tin nhắn đi qua Zalo và provider AI. Cập nhật chính sách quyền riêng tư và `docs/data-inventory.md` trước khi mở cho người dùng thật.

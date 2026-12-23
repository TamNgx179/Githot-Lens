# Hướng dẫn xử lý sự cố vận hành (owner: Phát)

Cập nhật 13/12/2026. Áp dụng cho VPS demo hiện tại: Docker **rootless** dưới user `githot`, `LENS_EDGE=host-proxy`, proxy của máy phục vụ `api.lens.githot.io.vn` → `127.0.0.1:3100`. Host/IP lấy từ secret `VPS_HOST` của repo, không ghi vào tài liệu. Chi tiết triển khai: [deploy/README.md](../deploy/README.md); rollback: [mục 3](#3-rollback).

Nguyên tắc: **giữ bản đang chạy trước, tìm nguyên nhân sau**. Không xóa volume Mongo/Redis, không `docker system prune`, không sửa file trong `secrets/` khi chưa sao lưu (`cp x x.bak-<ngày>-<lý do>`), không dán token/env vào chat hay issue.

## 0. Lệnh nền

```bash
ssh githot@<VPS_HOST>                # đăng nhập thẳng user rootless; không cần root/sudo, DOCKER_HOST đã có sẵn
cd /srv/githot-lens/app/repo         # cây code của commit đang chạy (.lens-commit)
C="docker compose -f compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.candidate.yaml -f deploy/compose.tunnel.yaml --env-file /srv/githot-lens/secrets/compose.env"
$C ps                                # trạng thái 4 service
curl -s http://127.0.0.1:3100/v1/health/readiness   # {"status":"ready",...}
$C logs --since 30m --tail 200 backend   # log không chứa token/nội dung tài liệu; vẫn không chia sẻ ra ngoài
node scripts/deploy/deploy.mjs --releases --compose-env /srv/githot-lens/secrets/compose.env
node scripts/deploy/quota-status.mjs --compose-env /srv/githot-lens/secrets/compose.env   # quota AI hôm nay + 7 ngày
```

Máy dùng chung: chỉ làm việc trong `/srv/githot-lens` (file `/srv/githot-lens/CLAUDE.md` là luật của quản trị máy). Không đọc/sửa gì ngoài thư mục này, không `sudo`, không đụng cron/systemd/firewall; cần thứ ngoài phạm vi thì báo quản trị máy.

Trang admin (khi bật `LENS_ADMIN_UI`): **Tình trạng** cho Mongo, heartbeat worker, job theo trạng thái, push 24 giờ, cổng provider AI, chỉ mục RAG chờ dọn, account cleanup `attention`.

## 1. Bảng tra nhanh

| Triệu chứng | Kiểm tra | Xử lý |
| --- | --- | --- |
| App báo không kết nối được, readiness công khai lỗi | `curl` readiness local (mục 0). Local `ready` mà công khai lỗi → proxy/DNS/TLS của host | Local lỗi → mục 2. Công khai lỗi → kiểm proxy host (config `flush_interval -1`, cert); không đổi Lens |
| Vừa deploy xong thì lỗi | `--releases` xem bản trước; log backend | Rollback ngay: workflow **Deploy backend** `action=rollback` hoặc mục 3 |
| Job tài liệu/lịch kẹt `queued` | Admin: worker `ready=false` hoặc heartbeat cũ; `$C ps worker`; `$C logs worker` | Mục 4 |
| Chat/AI trả lỗi tạm dừng, job `failed` với `AI_QUOTA_EXHAUSTED` | Admin → Tình trạng → cổng provider (`blocked`, `retryAt`) | Mục 5 |
| Không nhận thông báo "kết quả sẵn sàng" | Admin: push 24 giờ (`sent/failed/skipped`); `FCM_ENABLED`; cờ `jobReadyPush` | Mục 6 |
| Một tính năng biến mất trong app | Admin → Cờ tính năng: `configured` (env) và `flag` | Cờ tắt có audit cho biết ai/lý do. Mongo lỗi > 30 s → mọi cờ đọc `false` (fail closed) — sửa Mongo trước |
| Admin không vào được | Phiên đăng nhập, vai trò tài khoản | Đăng nhập lại, kiểm tra vai trò được cấp; xem mục 7 |
| Ổ đĩa > 90% | `df -h /`; `docker system df` (không prune) | Mục 8 |
| Account cleanup `attention` > 0 | Admin Tình trạng | Thuộc phần Tâm (thu hồi Google); ghi lại, không xóa tay bản ghi |
| Build Android bị Play từ chối vì 16 KB | `npm run release:artifact -- <apk/aab>` | Mục 9 |

## 2. Backend không ready

1. `$C ps`: backend `unhealthy`/restart liên tục? `$C logs --tail 100 backend`.
2. Lỗi khởi động thường gặp và cách nhận ra:
   - `Cần MONGODB_URI và JWT_ACCESS_SECRET…`, `WEB_ORIGINS phải là HTTPS…`, `TRUST_PROXY_HOPS…`: env sai. So với bản `.bak` gần nhất, sửa rồi `$C up -d --no-deps --force-recreate backend worker`.
   - `MongoServerSelectionError`/`ECONNREFUSED mongo`: `$C ps mongo`, `$C logs --tail 50 mongo`. Mongo chạy nhưng chưa có primary → đợi 30 s; không `rs.reconfig` khi chưa sao lưu.
   - Codex `401`/`refresh token`: phiên `auth.json` hết hạn hoặc bị dùng ở máy khác. Đăng nhập lại theo [deploy/README.md › Codex với Docker rootless](../deploy/README.md#codex-với-docker-rootless). Không chép `auth.json` từ máy khác.
   - Bị OOM kill (`docker inspect … State.OOMKilled=true`, `dmesg`): RAM máy ~4 GB dùng chung, swap đã dùng nhiều. Không tăng giới hạn bừa; kiểm tiến trình khác trên máy.
3. Nếu bản hiện tại mới deploy và không tự hồi phục trong 5 phút → rollback (mục 3) rồi điều tra trên bản cũ.

## 3. Rollback

- Ưu tiên workflow GitHub **Deploy backend** → `action=rollback`, `ref` trống (bản ngay trước) hoặc SHA 40 ký tự có trong catalog.
- Trên VPS: `node scripts/deploy/deploy.mjs --rollback --env /srv/githot-lens/secrets/backend.docker.env --compose-env /srv/githot-lens/secrets/compose.env` (thêm `--to <image>` để chọn bản).
- Kết quả: `reverted` = xong; `revert_failed` (exit 1) = bản đích không ready, **bản đang dùng đã được khởi động lại**; `rollback_failed` (exit 2) = cả hai lỗi → xử lý tay: `$C up -d --no-deps backend worker` với `LENS_BACKEND_IMAGE` của bản tốt cuối trong catalog, kiểm readiness, rồi báo nhóm.
- Rollback không hoàn tác dữ liệu/migration và không đổi bản Android.

## 4. Worker kẹt hoặc không xử lý job

1. `$C ps worker`; nếu dừng: `$C up -d --no-deps worker`. Worker giữ singleton lease trong Redis; chỉ một consumer được chạy job.
2. Worker chạy nhưng không nhận job: log có `singleton`/`lease` → có tiến trình worker khác (vd candidate cũ) đang giữ. `$C ps -a` tìm `backend-candidate` còn sót: `$C --profile candidate rm -sfv backend-candidate`.
3. Redis: `$C exec redis redis-cli -a "$REDIS_PASSWORD" ping` (đọc mật khẩu từ `compose.env`, không in ra màn hình chung). Redis lỗi → cổng AI fail closed (`UNAVAILABLE`) và job không chạy.
4. Job đang chạy dở được tiếp tục sau khi worker trở lại (lease hết hạn, có deadline/retry). Không sửa tay trạng thái job trong Mongo.

## 5. Hết quota / tạm dừng provider AI

Provider: chính là GPT qua Codex (`AI_PROVIDER=codex`, lượt tính vào plan ChatGPT của nhóm); Gemini Free qua API cho embedding RAG và dự phòng chat (`AI_FALLBACK_PROVIDER=gemini`, chỉ chuyển khi request có consent). Ngày 13/12/2026 VPS **chưa bật** dự phòng chat.

Xem nhanh không cần admin web:

```bash
node scripts/deploy/quota-status.mjs --compose-env /srv/githot-lens/secrets/compose.env            # bảng dễ đọc
node scripts/deploy/quota-status.mjs --compose-env … --out /srv/githot-lens/evidence/quota-$(date +%F).json   # lưu bằng chứng
node scripts/deploy/quota-status.mjs --compose-env … --check; echo $?                               # 1 = có cảnh báo
```

Công cụ chỉ đọc Redis qua container backend, đầu ra không có owner id/prompt/secret. Cảnh báo: `PROVIDER_BUDGET_HIGH` (≥ 80% `AI_PROVIDER_CALLS_PER_DAY`), `PROVIDER_PAUSED` (cổng đang chặn), `PROVIDER_QUOTA_ERRORS` (provider trả 429/hết lượt hôm nay), `BUDGET_UNSET`, `AI_PROVIDER_UNSET`. File `--out` dùng trực tiếp cho `scripts/dev/ai-cost-report.mjs`.

- Cổng `RATE_LIMITED` tự mở khi hết `retryAt`. `QUOTA_EXHAUSTED` không rõ giờ mở: tạm dừng tới khi operator mở, tối đa 24 giờ.
- Đã xác nhận quota được cấp lại (ví dụ sang ngày mới, đã nạp thêm): Admin → Tình trạng → **Mở lại** (cần quyền operator/owner, lý do 5–200 ký tự, ghi audit `ai.resume`).
- Mở lại khi chưa có quota chỉ làm provider trả 429 lần nữa và cổng đóng lại.
- Codex hết lượt plan lâu (demo sắp diễn ra): đổi tạm `AI_PROVIDER=gemini` trong `backend.docker.env` (sao lưu trước), `$C up -d --no-deps --force-recreate backend worker`, kiểm readiness. Chỉ dùng dữ liệu demo khi chạy trên Gemini Free. Đổi lại `codex` sau khi plan được cấp lại.
- Muốn tăng/giảm hạn mức của Lens: `AI_PROVIDER_CALLS_PER_DAY` (mỗi model/ngày, cả hệ thống) và `AI_USER_CALLS_PER_DAY` (mỗi người/ngày) trong `backend.docker.env`, rồi recreate như trên. Hiện đặt 300 và 30.

## 6. Thông báo đẩy không đến

1. Admin push 24 giờ: toàn `skipped/PUSH_NOT_CONFIGURED` → `FCM_ENABLED` không phải `true` hoặc thiếu credentials mount (`FIREBASE_CREDENTIALS_DIR`, file 600). Preflight báo cụ thể.
2. `failed` tăng → log worker; token hỏng/hết hạn được gỡ tự động, thiết bị phải mở app để đăng ký lại.
3. Người dùng: đã bật thông báo trong app, quyền Android `POST_NOTIFICATIONS`, chưa đăng xuất. Hoàn tất quá 15 phút không gửi muộn (thiết kế).

## 7. Đăng nhập quản trị

- Vào `/admin/`, đăng nhập email/mật khẩu của tài khoản Lens đã được cấp vai trò. Không cần ứng dụng Authenticator, đăng ký TOTP hoặc nhập mã lại khi thay đổi cờ/triage/mở provider.
- `401`: phiên hết hạn hoặc bị thu hồi, đăng nhập lại. `ROLE_FORBIDDEN`: kiểm tra vai trò; viewer chỉ đọc, operator/owner được ghi. Không cấp vai trò từ giao diện đăng ký hoặc hồ sơ.
- Lỗi origin: kiểm tra origin admin nằm trong `WEB_ORIGINS`; không tắt CSRF hoặc kiểm tra phiên để khắc phục.
- Nghi lộ tài khoản: thu hồi vai trò bằng `grant-role.mjs --revoke` và thu hồi phiên qua quy trình tài khoản hiện có.
- Dữ liệu và endpoint MFA cũ chỉ giữ tương thích; không còn quyết định quyền dùng admin. Không cần reset hoặc xóa dữ liệu này khi cập nhật. Nếu trình duyệt còn hiện màn MFA, tải lại trang sau khi backend và admin bundle mới đã triển khai cùng phiên bản.

### Dashboard vận hành

- **Tổng quan** đọc `/v1/admin/status`, tự cập nhật mỗi 15 giây; có thể tạm dừng hoặc làm mới. Khi mất kết nối, giao diện giữ bản đọc thành công gần nhất và báo dữ liệu có thể đã cũ. Mỗi phần không đọc được hiển thị riêng, không quy thành số 0.
- Theo dõi API/MongoDB/heartbeat worker, AI usage 7 ngày UTC và lỗi provider, tác vụ cloud còn giữ, thông báo tác vụ sẵn sàng 24 giờ, RAG và cleanup tài khoản. Đây là số liệu ứng dụng, không phải CPU/RAM/ổ đĩa hay SLA của VPS.
- **Rate limit Calendar** phân biệt budget nội bộ Lens trong 60 giây với rate/quota Google. Hiển thị mức dùng chung của dự án và policy mỗi kết nối; không liệt kê danh tính kết nối. Mốc thử lại chỉ hiển thị khi xác định được; quota chưa biết reset vẫn ghi “Chưa rõ”. Không có nút reset/bỏ limiter từ admin.
- Bộ đếm Calendar ghi tổng hợp theo ngày UTC và nguồn `lens`/`google`, chỉ gồm `RATE_LIMITED`/`QUOTA_PAUSED`; Redis giữ các bucket 8 ngày. Mốc bắt đầu là lần quan sát đầu tiên trên bản có instrumentation, không truy hồi lịch sử cũ. Đây là telemetry theo khả năng ghi nhận; lỗi ghi telemetry không làm thay đổi quyết định admission hoặc lỗi gốc. Redis reset/mất dữ liệu sẽ bắt đầu mốc ghi nhận mới.
- **Zalo bot** hiển thị số tin đã gửi trong tháng so với gói, số còn lại ước tính, ngày dự kiến hết, tài khoản kết nối và nhóm. Đây là số Lens tự đếm từ ngày đầu có bộ đếm, không phải số của Zalo. **Thử gửi lại** chỉ hiện khi Zalo đang từ chối gửi, cần vai trò operator/owner, lý do và được ghi audit. Cách xử lý khi cạn: [zalo-bot.md](zalo-bot.md).
- **Feature flags** hiển thị cờ và hiệu lực cấu hình riêng. Đổi cờ cần lý do, dùng revision để tránh ghi đè thay đổi đồng thời. **Báo cáo AI** chỉ hiển thị đoạn người dùng đã chủ động gửi; xử lý cần lý do. **Audit** chỉ đọc, phân trang; tìm kiếm áp dụng trên các bản ghi đã tải.

## 8. Ổ đĩa đầy

Ngày 13/12/2026 `/` đã dùng 81% (23/29 GB, còn 5,6 GB). Image backend khoảng 830 MB; deploy cần chỗ để pull image mới.

1. `df -h /`, `docker system df`, `du -sh /srv/githot-lens/* 2>/dev/null`.
2. Image Lens cũ ngoài 5 bản giữ lại được xóa tự động sau mỗi lần deploy thành công. **Không** xóa image trong catalog (cần cho rollback) và không đụng volume.
3. Có thể dọn an toàn: build cache của Docker rootless (`docker builder prune`), log cũ trong `/srv/githot-lens/logs`, các file `*.bak` quá cũ trong `secrets/` sau khi xác nhận không cần. Phần đĩa ngoài `/srv/githot-lens` thuộc dịch vụ khác: báo quản trị máy, không tự dọn.

## 9. Bản Android phát hành

- Kiểm artifact trước khi nộp: `npm run release:artifact -- app-release.aab app-release.apk`. Lệnh kiểm mọi `.so` 64-bit có PT_LOAD ≥ 16 KB, `.so` không nén trong APK được zipalign 16 KB và (khi có `aapt2`) targetSdk ≥ 35, không debuggable. Không thay cho Play pre-launch report.
- Release bị Gradle chặn `Lens release signing inputs are missing`: cần bốn biến `LENS_UPLOAD_*` của khóa upload (chủ tài khoản giữ). Không dùng khóa debug.
- Lỗi 16 KB thường do một thư viện native cũ: xem tên `.so` trong báo cáo, nâng thư viện đó; NDK r28+ mặc định căn 16 KB.

## 10. Sau sự cố

Ghi vào nhật ký nhóm: thời điểm, triệu chứng, image trước/sau, lệnh đã chạy, kết quả readiness, và việc cần làm tiếp. Mọi thay đổi trên trang admin đã có trong Audit.

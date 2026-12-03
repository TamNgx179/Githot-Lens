# Hướng dẫn xử lý sự cố vận hành (owner: Phát)

Cập nhật 03/12/2026. Áp dụng cho VPS demo hiện tại: Docker **rootless** dưới user `githot`, `LENS_EDGE=host-proxy`, proxy của máy phục vụ `api.lens.githot.io.vn` → `127.0.0.1:3100`. Host/IP lấy từ secret `VPS_HOST` của repo, không ghi vào tài liệu. Chi tiết triển khai: [deploy/README.md](../deploy/README.md); rollback: [week5-phat.md](week5-phat.md#rollback).

Nguyên tắc: **giữ bản đang chạy trước, tìm nguyên nhân sau**. Không xóa volume Mongo/Redis, không `docker system prune`, không sửa file trong `secrets/` khi chưa sao lưu (`cp x x.bak-<ngày>-<lý do>`), không dán token/env vào chat hay issue.

## 0. Lệnh nền

```bash
ssh root@<VPS_HOST>
sudo -iu githot                      # mọi lệnh docker chạy dưới user này (rootless)
export XDG_RUNTIME_DIR=/run/user/$(id -u) DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock
cd /srv/githot-lens/app/repo         # cây code của commit đang chạy (.lens-commit)
C="docker compose -f compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.candidate.yaml -f deploy/compose.tunnel.yaml --env-file /srv/githot-lens/secrets/compose.env"
$C ps                                # trạng thái 4 service
curl -s http://127.0.0.1:3100/v1/health/readiness   # {"status":"ready",...}
$C logs --since 30m --tail 200 backend   # log không chứa token/nội dung tài liệu; vẫn không chia sẻ ra ngoài
node scripts/deploy/deploy.mjs --releases --compose-env /srv/githot-lens/secrets/compose.env
```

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
| Admin không vào được: `MFA_LOCKED` | Audit `mfa.lock` | Đợi 15 phút. Mất điện thoại → mục 7 |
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

- Cổng `RATE_LIMITED` tự mở khi hết `retryAt`. `QUOTA_EXHAUSTED` không rõ giờ mở: tạm dừng tới khi operator mở, tối đa 24 giờ.
- Đã xác nhận quota được cấp lại (ví dụ sang ngày mới, đã nạp thêm): Admin → Tình trạng → **Mở lại** (cần MFA trong 15 phút, lý do 5–200 ký tự, ghi audit `ai.resume`).
- Mở lại khi chưa có quota chỉ làm provider trả 429 lần nữa và cổng đóng lại.

## 6. Thông báo đẩy không đến

1. Admin push 24 giờ: toàn `skipped/PUSH_NOT_CONFIGURED` → `FCM_ENABLED` không phải `true` hoặc thiếu credentials mount (`FIREBASE_CREDENTIALS_DIR`, file 600). Preflight báo cụ thể.
2. `failed` tăng → log worker; token hỏng/hết hạn được gỡ tự động, thiết bị phải mở app để đăng ký lại.
3. Người dùng: đã bật thông báo trong app, quyền Android `POST_NOTIFICATIONS`, chưa đăng xuất. Hoàn tất quá 15 phút không gửi muộn (thiết kế).

## 7. MFA quản trị

- Lần đầu vào `/admin/` mỗi tài khoản admin phải bật TOTP. Mỗi phiên đăng nhập nhập mã một lần (hiệu lực 12 giờ); thay đổi cờ/triage/mở provider cần mã trong 15 phút gần nhất.
- 5 mã sai liên tiếp → khóa 15 phút (audit `mfa.lock`). Lệch giờ điện thoại cũng gây sai mã: bật giờ tự động.
- Mất thiết bị / nghi lộ: xác minh người yêu cầu ngoài kênh (gọi trực tiếp), rồi trong container backend:

  ```bash
  $C exec backend node scripts/admin/reset-mfa.mjs --email <email> --by "<người thực hiện>" --reason "<lý do>"           # dry run
  $C exec backend node scripts/admin/reset-mfa.mjs --email <email> --by "<người thực hiện>" --reason "<lý do>" --confirm
  ```

  Ghi audit `mfa.reset`; người đó đăng ký lại ở lần vào tiếp theo. Nghi lộ tài khoản: thu hồi vai trò trước bằng `grant-role.mjs --revoke`.
- Đổi `JWT_ACCESS_SECRET` làm mọi phiên đăng xuất **và** không giải mã được secret TOTP cũ (`MFA_SECRET_UNREADABLE`) → reset MFA cho từng admin.

## 8. Ổ đĩa đầy

Ngày 03/12/2026 `/` đã dùng 85% (24/29 GB). Deploy cần chỗ để pull image mới.

1. `df -h /`, `docker system df`, `du -sh /srv/githot-lens/* 2>/dev/null`.
2. Image Lens cũ ngoài 5 bản giữ lại được xóa tự động sau mỗi lần deploy thành công. **Không** xóa image trong catalog (cần cho rollback) và không đụng volume.
3. Có thể dọn an toàn: build cache của Docker (`docker builder prune`), log cũ ngoài Lens, các file `*.bak` quá cũ trong `secrets/` sau khi xác nhận không cần.

## 9. Bản Android phát hành

- Kiểm artifact trước khi nộp: `npm run release:artifact -- app-release.aab app-release.apk`. Lệnh kiểm mọi `.so` 64-bit có PT_LOAD ≥ 16 KB, `.so` không nén trong APK được zipalign 16 KB và (khi có `aapt2`) targetSdk ≥ 35, không debuggable. Không thay cho Play pre-launch report.
- Release bị Gradle chặn `Lens release signing inputs are missing`: cần bốn biến `LENS_UPLOAD_*` của khóa upload (chủ tài khoản giữ). Không dùng khóa debug.
- Lỗi 16 KB thường do một thư viện native cũ: xem tên `.so` trong báo cáo, nâng thư viện đó; NDK r28+ mặc định căn 16 KB.

## 10. Sau sự cố

Ghi vào nhật ký nhóm: thời điểm, triệu chứng, image trước/sau, lệnh đã chạy, kết quả readiness, và việc cần làm tiếp. Mọi thay đổi trên trang admin đã có trong Audit.

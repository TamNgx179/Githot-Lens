# Triển khai VPS demo (owner: Phát)

Trạng thái: cấu hình và preflight đã có trong repo; **chưa triển khai trên VPS thật**. Không coi file này là bằng chứng VPS/TLS hoạt động.

## Topology

- `compose.yaml` (dev) + `deploy/compose.prod.yaml` (overlay VPS).
- MongoDB/Redis chỉ ở mạng `private` (internal), không publish port; Redis có mật khẩu.
- Backend không publish port; chỉ Caddy mở 80/443 và tự lấy cert Let's Encrypt cho `LENS_DOMAIN`.
- MongoDB chưa bật auth (replica set cần keyfile) — chấp nhận cho demo vì không ra ngoài mạng internal; cần bổ sung trước khi có dữ liệu thật.

## Lần đầu trên VPS

1. Trỏ DNS A/AAAA của domain về VPS; mở firewall 22/80/443, đóng mọi cổng khác.
2. `mkdir -p /opt/githot-lens/secrets/codex && chmod 700 /opt/githot-lens/secrets /opt/githot-lens/secrets/codex`
3. Tạo `/opt/githot-lens/secrets/backend.env` theo `apps/backend/.env.example` (`chmod 600`). Production cần
   `AI_PROVIDER_CALLS_PER_DAY` và `AI_USER_CALLS_PER_DAY` > 0.
4. Copy `deploy/env.prod.example` → `deploy/.env.prod` (đã gitignore), điền domain/email/`REDIS_PASSWORD` (`openssl rand -hex 32`).
5. Codex (chỉ server demo): trên VPS chạy `codex login --device-auth` bằng tài khoản ChatGPT của nhóm, rồi
   `cp ~/.codex/auth.json /opt/githot-lens/secrets/codex/auth.json && chmod 600 …`. Trong `backend.env`:
   `AI_PROVIDER=codex`, `CODEX_MODEL=<model>`, `CODEX_AUTH_FILE=/run/secrets/codex/auth.json`.
   Không dùng chung một auth.json cho nhiều máy: refresh token bị xoay vòng.
6. Preflight rồi chạy:

```bash
node scripts/deploy/preflight.mjs --env /opt/githot-lens/secrets/backend.env --compose-env deploy/.env.prod
docker compose -f compose.yaml -f deploy/compose.prod.yaml --env-file deploy/.env.prod up -d --build --wait
curl -fsS https://$LENS_DOMAIN/v1/health/readiness
```

CI (`.github/workflows/verify.yml`) chạy `npm run verify`, preflight topology (gồm candidate) và build image trên mỗi PR/push main.

## Cập nhật bản mới: candidate → readiness → thay (tuần 3)

Không build image trên VPS (RAM trống chỉ ~400 MB; `npm ci` + `tsc` dễ OOM/swap). Image build trên GitHub, đẩy GHCR
với tag = commit SHA, VPS chỉ pull.

`scripts/deploy/deploy.mjs` (chạy trên VPS):

1. Preflight env/compose; image phải pin tag/digest (cấm `latest`).
2. Pull image nếu chưa có.
3. Đọc `MemAvailable`; cần ≥ `LENS_CANDIDATE_MEM` (mặc định 256m) + 64 MiB. Thiếu thì **dừng, giữ bản đang chạy**;
   không bao giờ tắt bản active để lấy chỗ.
4. Chạy `backend-candidate` (`deploy/compose.candidate.yaml`): cùng env file, mount Codex **read-only**, Mongo/Redis
   private; không ở mạng edge, không publish port nên không nhận traffic. Heap Node giới hạn `LENS_CANDIDATE_HEAP_MB`.
5. Chờ healthcheck + gọi `/v1/health/readiness` trong container. Lỗi → xóa candidate, bản active giữ nguyên, exit 1.
6. Xóa candidate (giải phóng RAM) rồi recreate `backend` (+ `worker` nếu đang chạy) với image mới; kiểm readiness lần nữa.
   Lỗi → tự quay về image trước (exit 1); quay về cũng lỗi → exit 2, cần xử lý tay.
7. Thành công → ghi `LENS_BACKEND_IMAGE` vào `deploy/.env.prod` (atomic) và thêm vào `deploy/.releases.json` (giữ 5 bản gần nhất).

Có một khoảng gián đoạn ngắn khi recreate backend (một instance duy nhất, không đủ RAM chạy song song lâu dài).
Readiness hiện chỉ chứng minh API + Mongo; không chứng minh provider AI/FCM/Calendar.

```bash
node scripts/deploy/deploy.mjs --image ghcr.io/<owner>/githot-lens-backend:<sha>   --env /opt/githot-lens/secrets/backend.env --compose-env deploy/.env.prod
```

### Workflow GitHub (`.github/workflows/deploy.yml`)

Chạy tay (`workflow_dispatch`) với SHA đã nằm trên main; job deploy dùng môi trường `production` (bật Required
reviewers trên GitHub). Cần chủ repo cấu hình **secrets** — chưa cấu hình, chưa chạy lần nào:

| Secret | Nội dung |
| --- | --- |
| `VPS_HOST`, `VPS_USER` | Host/user SSH dành riêng cho deploy (trong nhóm `docker`) |
| `VPS_SSH_KEY` | Private key riêng cho deploy, không dùng lại key cá nhân |
| `VPS_KNOWN_HOSTS` | Dòng `ssh-keyscan` của VPS, kiểm fingerprint bằng tay trước khi lưu |

Trên VPS cần clone repo tại `/opt/githot-lens/app` (deploy key read-only) để có compose/script đúng commit.
Token GHCR chỉ sống trong job, truyền qua stdin rồi `docker logout`.

Rollback thủ công/catalog đầy đủ và diễn tập là việc tuần 5.

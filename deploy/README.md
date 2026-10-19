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

CI (`.github/workflows/verify.yml`) chạy `npm run verify`, preflight topology và build image trên mỗi PR/push main.
CD candidate/rollback là việc tuần 3/5.

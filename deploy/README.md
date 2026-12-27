# Triển khai VPS demo (owner: Phát)

Trạng thái 13/12/2026: đang chạy trên VPS demo dùng chung theo chế độ `LENS_EDGE=host-proxy` (mục [Công khai qua reverse proxy của máy](#công-khai-qua-reverse-proxy-của-máy-lens_edgehost-proxy)), Docker rootless user `githot`, thư mục `/srv/githot-lens`. Theo dõi hệ thống và xử lý sự cố: [runbook](../docs/runbook-su-co.md). Mục "Lần đầu trên VPS" dưới đây là chế độ Caddy riêng (máy không dùng chung).

## Kiểm policy và yêu cầu xóa sau deploy

Sau khi bản có controller public đã qua CI và deploy, người vận hành đặt hai biến **công khai** trong cấu hình backend đang dùng, giữ nguyên các giá trị khác:

```dotenv
PUBLIC_PRIVACY_URL=https://api.lens.githot.io.vn/v1/public/privacy
PUBLIC_DELETION_URL=https://api.lens.githot.io.vn/v1/public/account-deletion
```

VPS hiện dùng `/srv/githot-lens/secrets/backend.docker.env`; đây là file riêng, không in/copy vào chat hoặc Git. Backend cần được recreate theo luồng deploy hiện có để nhận cấu hình mới; chỉ đổi file không thay environment của container đang chạy. Không ghi đè toàn file hoặc thay khóa để cấu hình hai URL này.

Chạy từ máy local hoặc checkout đã deploy:

```sh
node scripts/deploy/public-policy-check.mjs https://api.lens.githot.io.vn
node --test scripts/deploy/tests/public-policy-check.spec.mjs
```

Probe chỉ GET ba route cố định, không gửi cookie/token, không theo redirect và không thay ENV/tài khoản. Exit 0 khi hai trang HTML public và `account-links` trỏ đúng route; exit 1 nếu 404/chưa cấu hình/sai nội dung/mất mạng, exit 2 nếu origin đầu vào không hợp lệ. Output không chứa raw HTML hoặc lỗi mạng có dữ liệu riêng. Kiểm này không thay việc người phụ trách kiểm nội dung policy, tiếp nhận email xóa và khai báo Play Console. Với bản bàn giao giảng viên, việc nộp/duyệt Play do tài khoản của giảng viên thực hiện.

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
   Từ bản app 0.1.4, chat gửi ngay không có popup xác nhận và chỉ gửi nội dung riêng tư tới provider
   được khai báo. Chủ dự án đã duyệt Codex (21/12/2026), nên `backend.env` cần thêm
   `CHAT_PRIVATE_DATA_PROVIDERS=codex`. Nếu thiếu dòng này, app báo "chưa gửi được" cho mọi câu hỏi.
   Hỏi theo tài liệu cần thêm `LENS_RAG_INDEX_ENABLED=true` và `LENS_RAG_ANSWERING_ENABLED=true`.
   Không thêm `gemini` khi chưa xác nhận gói trả phí (BR-44). Deploy backend này cùng lúc với APK 0.1.4.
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

Tự chạy khi workflow **Verify code and store rules** đạt trên `main` (push của chính repo, không từ fork/PR), hoặc chạy tay
(`workflow_dispatch`) với SHA đã nằm trên main. Job `image` build và đẩy `ghcr.io/<owner>/githot-lens-backend:<sha>`;
job `deploy` (môi trường `production`) gửi code đúng commit và chạy candidate deploy trên VPS, rồi smoke test URL công khai.

Deploy key bị khóa bằng forced command `deploy/ci-deploy.sh` (cài ngoài cây code, vd `/srv/githot-lens/bin/ci-deploy`):

```
command="/srv/githot-lens/bin/ci-deploy",restrict ssh-ed25519 AAAA... githot-lens-ci
```

Key chỉ chạy được `repo <sha>` (nhận `git archive` qua stdin, thay cây code nguyên khối), `login <actor>` (token GHCR qua
stdin), `deploy <image của repo này đúng sha của cây code>`, `logout`, `apk-current` và `apk` (mục APK dưới đây). Không shell, không port forwarding; lộ secret cũng
không chạy được lệnh tùy ý hay image lạ.

Chủ repo cấu hình (chỉ owner/admin làm được):

| Loại | Tên | Giá trị |
| --- | --- | --- |
| Environment | `production` | Bật *Required reviewers* nếu muốn duyệt tay từng lần deploy |
| Secret | `VPS_HOST`, `VPS_USER` | Host và user deploy (Docker rootless) |
| Secret | `VPS_SSH_KEY` | Private key của deploy key ở trên |
| Secret | `VPS_KNOWN_HOSTS` | Dòng known_hosts của VPS (kiểm fingerprint trước khi lưu) |
| Variable | `LENS_PUBLIC_URL` | Vd `https://api.lens.githot.io.vn` cho smoke test |

Nếu image GHCR để private, token của job deploy (packages: read) được truyền qua stdin để VPS pull rồi `docker logout`.

### APK: tự build và đổi link tải

Workflow **Android APK** (`.github/workflows/android-apk.yml`) chạy sau mỗi lần deploy backend thành công. Nó hỏi VPS commit đang chạy (phải thuộc `main`) và APK đang ở link tải. Chỉ khi `versionCode` trong `apps/mobile/src/features/updates/android-build.json` của commit đó lớn hơn, nó mới build, ký, kiểm (manifest, 16 KB, phiên bản, đúng khóa upload), gửi lên VPS rồi tải lại từ link công khai để đối chiếu SHA-256. Không tăng `versionCode` thì không build.

Bật một lần:

1. VPS, bằng root: `chown githot:githot /srv/githot-lens-download`.
2. VPS, bằng user deploy, từ cây code đã có lệnh `apk`: `install -m 700 deploy/ci-deploy.sh /srv/githot-lens/bin/ci-deploy`.
3. GitHub → Settings → Environments → tạo `android-release`, *Deployment branches and tags* chỉ cho `main`, rồi thêm:

   | Loại | Tên | Giá trị |
   | --- | --- | --- |
   | Secret | `LENS_UPLOAD_KEYSTORE_BASE64` | File khóa upload mã hóa base64 |
   | Secret | `LENS_UPLOAD_STORE_PASSWORD`, `LENS_UPLOAD_KEY_ALIAS`, `LENS_UPLOAD_KEY_PASSWORD` | Như cấu hình build trên máy |
   | Secret | `GOOGLE_SERVICES_JSON` | Toàn bộ nội dung `google-services.json` |
   | Secret hoặc variable | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Web client ID (công khai) |

4. Environment `production`: thêm variable `LENS_APK_RELEASE` = `true`. Chưa có biến này thì workflow không làm gì.

VPS chỉ nhận file đúng SHA-256 và `versionCode` lớn hơn bản đang phục vụ, đổi `latest.apk` trong một bước và giữ 3 bản gần nhất. Bản mới lỗi thì sửa rồi tăng `versionCode`: máy đã cài bản mới không cài lùi được. Để người mới tải bản cũ trong lúc chờ, trỏ lại link bằng tay: `ln -sfn <file cũ>.apk latest.apk`; lần deploy sau workflow sẽ build lại, và VPS từ chối nếu file cùng `versionCode` khác bản đã đăng; tắt `LENS_APK_RELEASE` trong lúc chờ để khỏi build thừa. Ai sửa được code trên `main` đều có thể dùng khóa ký qua workflow.

PR sửa phần build Android chạy build thử bằng khóa tạm, không đọc secret và không đăng.

Cần AAB để nộp store: Actions → **Android AAB** (`.github/workflows/android-aab.yml`) → *Run workflow* trên `main`. Workflow build commit đã đưa `versionCode` hiện tại vào `main`, ký cùng khóa upload, kiểm rồi lưu file ở mục *Artifacts* trong 7 ngày. Nó không gửi gì lên VPS và không đổi link tải.

### App báo có bản mới

Đặt `LENS_DOWNLOAD_DIR=/srv/githot-lens-download` trong compose env. Backend đọc tên file mà `latest.apk` trỏ tới và trả ở `GET /v1/app-release/android`; app thấy `versionCode` lớn hơn thì hiện nhắc và mở link tải. CD đổi link là đủ, không phải sửa số bằng tay. Không đặt biến này thì app không báo gì, deploy vẫn chạy.

Bắt buộc cập nhật: đặt `ANDROID_MIN_VERSION_CODE=<versionCode>` trong backend.env rồi recreate backend. App thấp hơn số đó phải cập nhật mới dùng tiếp. Chỉ dùng khi bản cũ không còn chạy đúng với server. Bản 0.1.6 trở về trước không có phần nhắc này.

### Quay về bản trước (tuần 5)

Tự động: bản mới không ready sau khi thay thì script deploy quay về image trước (exit 1). Thủ công, khi bản đã thay xong mới lộ lỗi:

```bash
node scripts/deploy/deploy.mjs --releases --compose-env <compose.env>                       # xem catalog
node scripts/deploy/deploy.mjs --rollback --env <backend.env> --compose-env <compose.env>   # về bản ngay trước
node scripts/deploy/deploy.mjs --rollback --to <image trong catalog> --env … --compose-env …
```

Hoặc chạy workflow **Deploy backend** với `action=rollback` (`ref` trống = bản ngay trước, hoặc SHA 40 ký tự đã từng chạy). Chỉ nhận image
trong catalog 5 bản gần nhất của chính máy đó; không chạy candidate; bản đích không ready thì bản đang dùng được khởi động lại.
Sau mỗi lần thay thành công, image cũ của cùng repository ngoài 5 bản được giữ bị xóa khỏi máy (repository khác không bị động tới).
Rollback không hoàn tác dữ liệu và dùng compose của cây code hiện tại. Xem [runbook rollback](../docs/runbook-su-co.md#3-rollback); việc có script không chứng minh đã diễn tập trên production.


## Chế độ tunnel cho VPS dùng chung (`LENS_EDGE=tunnel`)

Dùng khi máy đã có dịch vụ khác giữ 80/443. `deploy/.env.prod` đặt `LENS_EDGE=tunnel`; `deploy.mjs` tự thêm
`deploy/compose.tunnel.yaml`: Caddy chỉ chạy với `--profile edge` (mặc định tắt), backend publish
`127.0.0.1:${LENS_TUNNEL_PORT:-3100}`, giới hạn RAM chặt (mongo 450m, redis 160m, backend 400m, worker 320m).
Preflight bỏ yêu cầu domain/PUBLIC_AUTH_URL/WEB_ORIGINS; AI chỉ kiểm khi `AI_PROVIDER` được đặt.

Nên chạy **Docker rootless** dưới một user riêng không thuộc nhóm `docker`/`sudo` (nhóm `docker` tương đương root).
Image build ở máy khác rồi `docker save | gzip | ssh … docker load`; không build trên VPS dùng chung.

```bash
# Lần đầu (chưa có bản active):
docker compose -f compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.candidate.yaml -f deploy/compose.tunnel.yaml   --env-file <compose.env> --profile calendar up -d --wait mongo mongo-init redis backend worker
# Các lần sau:
node scripts/deploy/deploy.mjs --image githot-lens-backend:<sha> --env <backend.env> --compose-env <compose.env>
# Truy cập từ máy quản trị:
ssh -N -L 3100:127.0.0.1:3100 <user>@<vps>
```

### Công khai qua reverse proxy của máy (`LENS_EDGE=host-proxy`)

Giống tunnel về compose, nhưng proxy của host phục vụ `LENS_DOMAIN` qua HTTPS tới `127.0.0.1:3100`. Backend env cần
`PUBLIC_AUTH_URL=https://<LENS_DOMAIN>/v1/auth/action` và `TRUST_PROXY_HOPS=1`; nếu thiếu, mọi client sau proxy dùng
chung một hạn mức rate limit `/v1/auth` (1 người spam chặn đăng nhập của tất cả). Không đặt `TRUST_PROXY_HOPS` khi
cổng API truy cập thẳng được, vì client có thể giả `X-Forwarded-For`. Proxy phải giữ SSE không buffer (`flush_interval -1`),
HSTS, và không log query string, giống `deploy/Caddyfile`.

### Codex với Docker rootless

Đăng nhập một phiên riêng cho Lens (không chép `auth.json` của tiến trình khác: refresh token xoay vòng sẽ đăng xuất một bên):

```bash
CODEX_HOME=<secrets>/codex codex login --device-auth      # người giữ tài khoản xác nhận mã trên trình duyệt
# Container chạy bằng user node (uid 1000) → trên host là một subuid; chuyển quyền bằng container tạm:
docker run --rm -v <secrets>/codex:/d --user 0 <backend-image> sh -c 'chown -R 1000:1000 /d && chmod 711 /d && chmod 600 /d/auth.json'
```

711 cho phép preflight kiểm file tồn tại/quyền 600 mà không liệt kê được thư mục. Backend env: `AI_PROVIDER=codex`,
`CODEX_MODEL`, `CODEX_REASONING_EFFORT` (chat dùng `low`), `CODEX_AUTH_FILE=/run/secrets/codex/auth.json`,
`AI_USER_CALLS_PER_DAY`/`AI_PROVIDER_CALLS_PER_DAY` > 0. Gemini Free qua API: `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL` (embedding RAG,
bắt buộc cho tài liệu) và `GEMINI_MODEL`; thêm `AI_FALLBACK_PROVIDER=gemini` để chat chuyển một lần sang Gemini khi Codex hết lượt/lỗi
tạm thời (chỉ với request có consent). Theo dõi lượt dùng: `node scripts/deploy/quota-status.mjs --compose-env <compose.env>`.
Đổi env không đổi image thì recreate:
`docker compose … up -d --no-deps --force-recreate backend worker`.

## Admin web, cờ tính năng và thông báo "kết quả sẵn sàng" (tuần 4)

- Image đã chứa bản build `apps/admin/dist`. Bật bằng `LENS_ADMIN_UI=true` trong backend.env và thêm `https://LENS_DOMAIN` vào `WEB_ORIGINS` (preflight kiểm; chế độ `tunnel` không có origin HTTPS nên bị từ chối). Trang: `https://LENS_DOMAIN/admin/`, CSP chặt, không có nút rollback/Docker.
- Cấp vai trò (đăng ký không bao giờ cấp admin), ghi audit cùng giao dịch:
  ```sh
  docker compose ... exec backend node scripts/admin/grant-role.mjs --email ops@domain --role operator --by "Phat" --reason "Lý do" --confirm
  ```
  Bỏ `--confirm` để chạy thử; `--revoke` để thu hồi. viewer = chỉ đọc, operator/owner = đổi cờ và xử lý báo cáo.
- Admin đăng nhập bằng email/mật khẩu Lens và vai trò được cấp trên máy chủ; không cần MFA/TOTP hoặc step-up khi thao tác. Viewer chỉ đọc, operator/owner được ghi; session, CSRF, rate limit và audit vẫn áp dụng. Endpoint/dữ liệu MFA cũ chỉ giữ tương thích, không cần reset để vào admin. Xem [runbook](../docs/runbook-su-co.md#7-đăng-nhập-quản-trị).
- Dashboard có monitoring ứng dụng và rate limit Calendar chỉ đọc. Không cần env telemetry mới; Calendar dùng cấu hình và Redis hiện có. Phải deploy backend và admin bundle cùng phiên bản để thấy trường `rateLimits.calendar`. Bộ đếm mới bắt đầu khi có yêu cầu được quan sát, không đại diện lịch sử trước deployment. Không có nút thay đổi quota Google, reset limiter hoặc thao tác VPS từ UI.
- Cờ (`chat`, `ragAnswer`, `ragIndex`, `calendarDraft`, `cloudJobs`, `jobReadyPush`) chỉ tắt bớt việc mới; không bật được tính năng chưa cấu hình env. Mongo lỗi > 30 giây thì mọi cờ đọc là tắt (fail closed); dọn dẹp/xóa/trạng thái không phụ thuộc cờ.
- Worker đọc outbox `document_job_completions` mỗi 5 giây khi giữ singleton. `FCM_ENABLED=false` hoặc cờ `jobReadyPush` tắt → đánh dấu `skipped` (không gửi dồn sau); hoàn tất cũ hơn 15 phút → `stale`; lỗi FCM chỉ đánh dấu `failed`, không đổi trạng thái job.
- Bật FCM: service account của **đúng Firebase project mà `google-services.json` của APK dùng** (role *Firebase Cloud Messaging API Admin*), đặt trong `FIREBASE_CREDENTIALS_DIR` (compose env), chown cho uid 1000 của container như thư mục Codex, `chmod 600`. backend.env: `FCM_ENABLED=true`, `GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/firebase/<file>.json`. Thư mục mount read-only vào backend + worker + candidate; preflight kiểm đường dẫn, file trên host và quyền. Recreate backend + worker, rồi bật cờ `jobReadyPush` trong admin.
- `LENS_RELEASE_IMAGE` do compose đặt từ `LENS_BACKEND_IMAGE`, chỉ để admin hiển thị bản đang chạy.

## Trang công khai `lens.githot.io.vn`

`deploy/site/` là trang tĩnh (giới thiệu, `/privacy`, `/account-deletion`, `/terms`), Caddy của máy phục vụ từ `/srv/githot-lens-web`. Không qua backend, compose hay CI, nên merge không tự cập nhật trang. Ba đường dẫn policy dùng để khai trong Play Console: không đổi.

- Sửa policy: cập nhật cả `deploy/site/*.html` và `apps/mobile/src/features/profile/model/policy-content.ts`, rồi chạy `node --experimental-strip-types scripts/quality/policy-docs.mjs --write`. Màu trong `style.css` lấy từ `apps/mobile/src/shared/preferences/palette.ts`.
- Đăng trang (quản trị máy): `scp deploy/site/* root@<vps>:/srv/githot-lens-web/`. Không cần reload Caddy. Thư mục này công khai, không đặt file khác vào.
- `/download` trả `/srv/githot-lens-download/latest.apk`. CD tự cập nhật, xem [APK](#apk-tự-build-và-đổi-link-tải). Làm tay: tăng `versionCode`, ký cùng khóa, chép APK vào thư mục, đối chiếu SHA-256 rồi `ln -sfn <file>.apk latest.apk`. Không đặt AAB hoặc khóa ký vào đây.
- Cấu hình Caddy nằm ở repo hạ tầng của máy, không nằm trong repo này.

# Bàn giao phần Phát — tuần 8 (khóa bản và bàn giao vận hành)

Nhánh `feat/phat-week8` (từ main `0751c6d`, 13/12/2026). Phạm vi theo bảng IE307 tuần 8: chốt kết nối AI (Codex/Gemini), tìm kiếm tài liệu, báo cáo AI, quản trị, thông báo và quy trình triển khai; bàn giao cấu hình VPS cùng hướng dẫn theo dõi quota, triển khai và phục hồi; tổng hợp kết quả kiểm tra bản phát hành. Khớp dòng Phát tuần 8 trong [kế hoạch](implementation-plan.md#tuần-8--khóa-bản-và-bàn-giao).

Tuần 7: code (bộ đếm usage, công cụ đo) đã merge ở PR #42 và đang chạy trên VPS. Chủ dự án đã xác nhận tuần 7 (xem [tam-week8-handoff.md](tam-week8-handoff.md)) và không mở lại 33 phiên thử hay diễn tập rollback; các số đo cần máy thật trong [week7-phat.md](week7-phat.md#kết-quả-đo) giữ nguyên trạng thái "chưa đo", không điền số giả lập.

## Đã làm trong nhánh

| Đầu việc | Thay đổi | Kiểm tra |
| --- | --- | --- |
| Theo dõi quota AI không cần admin web | `scripts/deploy/quota-status.mjs`: đọc `lens-ai:*` trong Redis qua `docker compose exec -T backend node -` (dùng `REDIS_URL` của chính backend), in hạn mức, lượt dùng hôm nay, 7 ngày usage, cổng provider đang chặn và cảnh báo. `--out` lưu JSON cùng dạng `ai.usage` của admin status (đưa thẳng vào `ai-cost-report.mjs`); `--check` trả exit 1 khi có cảnh báo | `scripts/deploy/tests/quota-status.spec.mjs` (6 test, gồm chạy collector với Redis giả để chứng minh owner id bị bỏ trong container); chạy thật trên VPS ngày 13/12 |
| Tài liệu provider khớp thực tế | Model chính GPT qua Codex (kiểu Hermes Agent), Gemini Free qua API là dự phòng + embedding; Groq không dùng. Sửa `architecture.md`, `product-spec.md` (phạm vi, BR-44), `store-coding-rules.md` (AI-02), `store-release.md`, `data-inventory.md`, `research.md`, `implementation-plan.md`, `apps/backend/.env.example` | Đối chiếu với `ai.module.ts`, `ai.config.ts`, `ai-gateway.service.ts` và env thật trên VPS |
| Runbook và deploy README | SSH thẳng user `githot` (không root/sudo, theo luật máy dùng chung); mục quota dùng công cụ mới; cách đổi tạm sang Gemini khi Codex hết lượt; số liệu ổ đĩa 13/12; trạng thái "chưa triển khai" cũ trong `deploy/README.md` | Lệnh trong runbook chạy được trên VPS bằng user `githot` |
| Sửa nhỏ | `week7-phat.md` ghi `/v1/health/ready` (404) → `/v1/health/readiness` | `curl` local và công khai trả `ready` |

## AI provider

| Vai trò | Cấu hình | Trạng thái VPS 13/12/2026 |
| --- | --- | --- |
| Chính: GPT qua Codex | `AI_PROVIDER=codex`, `CODEX_MODEL`, `CODEX_REASONING_EFFORT=low`, `CODEX_AUTH_FILE` (token ChatGPT của nhóm, kiểu Hermes Agent `openai-codex`) | Đang chạy. Chat, trả lời RAG, trích bản nháp lịch trong worker |
| Embedding RAG: Gemini Free | `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-001` | Đang chạy. Codex không có embedding |
| Dự phòng chat: Gemini Free | `AI_FALLBACK_PROVIDER=gemini` + `GEMINI_MODEL` | **Chưa bật**: `GEMINI_MODEL` đã đặt nhưng `AI_FALLBACK_PROVIDER` trống |
| Groq | adapter + test còn trong code | Không cấu hình, không thuộc phương án chốt |

Cách dự phòng hoạt động trong code (`ai-gateway.service.ts`, BR-44): chỉ chuyển **một lần**, chỉ với lỗi `RATE_LIMITED`/`QUOTA_EXHAUSTED`/`COOLDOWN`/`UNAVAILABLE`/`TIMEOUT` xảy ra **trước khi có nội dung**, và chỉ khi request mang `consentedProviders` chứa `gemini`. Hiện chưa luồng nào (chat, RAG, worker) gửi `consentedProviders`, nên kể cả khi đặt env thì chat vẫn chưa chuyển sang Gemini. Để dự phòng chạy thật cần: (1) mobile hỏi đồng ý gửi tới Gemini (phần UI consent của Thanh), API nhận và chuyển cờ đó vào request; (2) đặt `AI_FALLBACK_PROVIDER=gemini` rồi recreate backend + worker. Gemini Free chỉ dùng với dữ liệu demo (product-spec, AC-26).

Khi Codex hết lượt plan trước buổi demo mà dự phòng chưa có: đổi tạm `AI_PROVIDER=gemini` ([runbook mục 5](runbook-su-co.md#5-hết-quota--tạm-dừng-provider-ai)).

## Cấu hình VPS (bàn giao)

Không ghi host/IP, khóa hay giá trị secret vào repo. Host lấy từ secret `VPS_HOST`; quyền SSH do chủ dự án cấp.

| Mục | Giá trị |
| --- | --- |
| Tài khoản | User `githot` (không sudo), Docker **rootless**; đăng nhập thẳng `ssh githot@<VPS_HOST>`. Máy dùng chung: chỉ làm trong `/srv/githot-lens` (luật ở `/srv/githot-lens/CLAUDE.md`) |
| Máy | 4 vCPU, RAM 3,8 GiB + swap 4 GiB dùng chung với dịch vụ khác; `/` 29 GB, đã dùng 81% |
| Edge | `LENS_EDGE=host-proxy`: proxy của máy phục vụ `api.lens.githot.io.vn` → `127.0.0.1:3100`; backend không mở cổng nào khác |
| Container | `mongo` 7.0.24 (giới hạn 450 MiB), `redis` 7.4.2 (160 MiB, `noeviction`, AOF), `backend` (400 MiB), `worker` (320 MiB); tất cả `restart=unless-stopped`; Mongo/Redis chỉ ở mạng nội bộ |
| Dữ liệu | Docker volume `githot-lens_mongo-data`, `githot-lens_redis-data` (nằm dưới `/srv/githot-lens/.local/share/docker/volumes`). Không xóa volume, không `docker system prune` |
| Thư mục | `app/repo` (cây code của commit đang chạy, `.lens-commit`), `app/repo.previous`, `bin/ci-deploy` (forced command của deploy key), `secrets/` (env, Codex, Firebase), `evidence/` (bằng chứng đo) |
| `secrets/compose.env` | Tên biến: `LENS_EDGE`, `LENS_TUNNEL_PORT`, `LENS_DOMAIN`, `REDIS_PASSWORD`, `LENS_BACKEND_ENV_FILE`, `CODEX_AUTH_DIR`, `LENS_BACKEND_IMAGE`, `LENS_CANDIDATE_MEM`, `LENS_CANDIDATE_HEAP_MB`, `LENS_ACME_EMAIL`, `FIREBASE_CREDENTIALS_DIR` |
| `secrets/backend.docker.env` | Auth/mail (`JWT_ACCESS_SECRET`, `PUBLIC_AUTH_URL`, `TRUST_PROXY_HOPS`, `SMTP_URL`, `MAIL_FROM`, `GOOGLE_CLIENT_IDS`), AI (`AI_PROVIDER`, `CODEX_*`, `GEMINI_*`, `AI_PROVIDER_CALLS_PER_DAY=300`, `AI_USER_CALLS_PER_DAY=30`), Calendar (`CALENDAR_*`), FCM (`FCM_ENABLED=true`, `GOOGLE_APPLICATION_CREDENTIALS`), cờ composition (`LENS_CHAT_ENABLED`, `LENS_RAG_*`, `LENS_DOCUMENT_CALENDAR_ENABLED`). `LENS_ADMIN_UI` chưa bật |
| Bản đang chạy | `ghcr.io/tamngx179/githot-lens-backend:0751c6d…` (deploy 07/12/2026 14:18 UTC). Catalog 5 bản: `0751c6d`, `188e13c`, `638c62a`, `a2a9978`, `a976e2e`. Trên máy còn image `0751c6d` và `188e13c`; quay về bản cũ hơn thì script tự pull từ GHCR (chạy qua workflow để có token nếu package private) |
| Readiness | `curl -s http://127.0.0.1:3100/v1/health/readiness` và `https://api.lens.githot.io.vn/v1/health/readiness` → `{"status":"ready",…}` (13/12/2026) |

## Hướng dẫn theo dõi quota

1. Hằng ngày trong tuần demo (hoặc trước mỗi buổi): `ssh githot@<VPS_HOST>`, `cd /srv/githot-lens/app/repo`, chạy
   `node scripts/deploy/quota-status.mjs --compose-env /srv/githot-lens/secrets/compose.env`.
2. Đọc: hạn mức Lens (300 lượt/model/ngày, 30 lượt/người/ngày), lượt đã dùng hôm nay và giờ đặt lại, số người đã hết lượt, usage 7 ngày (lượt, token vào/ra, lỗi theo mã), cổng provider đang chặn.
3. Cảnh báo cần xử lý: `PROVIDER_BUDGET_HIGH` (≥ 80% hạn mức hệ thống) → cân nhắc tăng `AI_PROVIDER_CALLS_PER_DAY` nếu plan còn lượt; `PROVIDER_PAUSED`/`PROVIDER_QUOTA_ERRORS` → [runbook mục 5](runbook-su-co.md#5-hết-quota--tạm-dừng-provider-ai).
4. Lưu bằng chứng sau mỗi buổi: thêm `--out /srv/githot-lens/evidence/quota-<ngày>.json`; chi phí: `node scripts/dev/ai-cost-report.mjs <file> prices.json` (Codex ghi `plan`, giá Gemini lấy từ trang giá trong ngày đo).
5. Lượt plan ChatGPT của tài khoản nhóm (giới hạn thật của Codex) không đọc được từ server: người giữ tài khoản xem trong ChatGPT. Lens chỉ dừng sớm hơn bằng hạn mức của mình.

Kết quả đo ngày 13/12/2026 (lưu `evidence/quota-status-20261213.json` trên VPS): provider `codex`, hạn mức 300/30, **0 lượt gọi AI** trong 35 ngày giữ dữ liệu, không cảnh báo. Bộ đếm usage có từ bản `0751c6d` (07/12); từ đó đến lúc đo chưa có ai dùng chat/RAG/trích lịch trên production, nên đây không phải số đo tải.

## Triển khai và phục hồi

Không đổi quy trình; tóm tắt để bàn giao (chi tiết: [deploy/README.md](../deploy/README.md), [runbook](runbook-su-co.md)):

- **Triển khai:** merge vào `main` → workflow *Verify* đạt → workflow *Deploy backend* build image `ghcr.io/<owner>/githot-lens-backend:<sha>`, gửi cây code đúng commit qua deploy key bị khóa (`bin/ci-deploy`), chạy candidate (không nhận traffic) → readiness → thay `backend` + `worker` → readiness lần nữa → smoke test URL công khai. Thiếu RAM cho candidate thì dừng và giữ bản đang chạy.
- **Tự phục hồi:** bản mới không ready sau khi thay → tự quay về image trước (exit 1).
- **Phục hồi tay:** workflow *Deploy backend* `action=rollback` (bản ngay trước, hoặc SHA trong catalog), hoặc trên VPS `node scripts/deploy/deploy.mjs --rollback --env /srv/githot-lens/secrets/backend.docker.env --compose-env /srv/githot-lens/secrets/compose.env`. Rollback không hoàn tác dữ liệu.
- **Đổi env không đổi image:** sao lưu file env (`cp x x.bak-<ngày>-<lý do>`), sửa, `docker compose … up -d --no-deps --force-recreate backend worker`, kiểm readiness.
- Diễn tập rollback trên production: không chạy (chủ dự án quyết định không mở lại). Bằng chứng hiện có là 32 fault test tự động và các lần deploy thật trong catalog.

## Tổng hợp kiểm tra bản phát hành

Nguồn: [tam-week8-handoff.md](tam-week8-handoff.md), [release-readiness.json](release-readiness.json) (xem lại 07/12/2026), [week6-phat.md](week6-phat.md#bản-android-phát-hành) và lượt chạy test ngày 13/12/2026 trên main `0751c6d` + nhánh này.

| Hạng mục | Kết quả | Nguồn |
| --- | --- | --- |
| AAB/APK ký upload 0.1.1 (code 2) | Đạt chữ ký upload, package, targetSdk 36, `debuggable=false`, bundletool, 92 `.so`/4 ABI căn 16 KB | Tâm tuần 8 |
| Manifest release | Đã gỡ overlay, storage cũ, alias dev, tắt backup (các mục tuần 6 Phát nêu đã được Tâm xử lý) | Tâm tuần 8, Phát tuần 6 |
| Runtime Android 16 KB | APK upload trước lượt sửa UI cuối chạy trên AVD `PAGE_SIZE=16384`; APK cuối chưa chạy lại | Tâm tuần 8 |
| AI + FCM trên VPS thật | Worker trả đúng hai bản nháp; FCM hiện khi app ở nền, chạm mở đúng kết quả | Tâm tuần 8 (07/12) |
| Backend | `npm run api:test`: 30 suite, **482/482** test đạt (Mongo replica set + Redis cô lập) | 13/12/2026 |
| Admin web | `npm run admin:check`: typecheck, test, build đạt | 13/12/2026 |
| Deploy/quota | `node --test scripts/deploy/tests/*.spec.mjs`: **38/38** (32 cũ + 6 quota-status) | 13/12/2026 |
| Dev tools | `npm run dev:check`: 70 đạt, 2 bỏ qua (ca Android opt-in khi không có thiết bị), 0 lỗi | 13/12/2026 |
| Store rules | `npm run rules:check`: test và kiểm tĩnh PASS (chỉ kiểm tĩnh, không phải duyệt store) | 13/12/2026 |
| Gate phát hành công khai | 7/7 gate (`UI-01-04`, `DATA-01`, `POL-01`, `AI-01`, `SEC-PERM`, `REL-01`, `REL-02`) **blocked**: chưa duyệt policy/OAuth verification/Data safety/Play Console | `release-readiness.json` |

Kết luận: bản demo (backend trên VPS + APK ký upload) chạy được; **chưa đủ điều kiện phát hành công khai** trên Play. Không tự nộp store hay đổi gate.

## Tài nguyên máy chủ lúc nghỉ

10 mẫu, mỗi phút một lần, 13/12/2026 12:57–13:06 UTC, không có người dùng (`scripts/dev/server-usage.mjs`, file `evidence/usage-baseline-20261213.jsonl` trên VPS). Đây là mức nền khi rảnh, **không** phải số đo trong buổi dùng thử.

| Container (giới hạn) | RAM p50 / max | CPU p50 / max |
| --- | --- | --- |
| backend (400 MiB) | 116 / 127 MiB | 0,2% / 23,3% |
| worker (320 MiB) | 85 / 85 MiB | 1,0% / 1,2% |
| mongo (450 MiB) | 285 / 306 MiB | 1,6% / 7,8% |
| redis (160 MiB) | 6 / 6 MiB | 0,8% / 0,9% |

Máy: RAM khả dụng thấp nhất 1.956 MiB, swap dùng tới 1.374 MiB (của cả máy dùng chung), ổ đĩa 80%; 2 image Lens trên máy (≤ 5). Mức CPU 23% của backend trùng lúc chạy `quota-status.mjs` (một tiến trình node trong container). Mongo dùng 68% giới hạn RAM ngay khi rảnh: nếu tải tăng, Mongo là container cần theo dõi đầu tiên.

## Hạn chế còn lại

- Dự phòng chat sang Gemini chưa chạy trên production (thiếu consent ở client và env), xem [AI provider](#ai-provider).
- Không có số đo tải thật cho AI/RAG/push trên production sau khi có bộ đếm (0 lượt gọi kể từ 07/12); AC-16 và 33 phiên thử của tuần 7 chưa có số liệu.
- Admin web chưa bật trên production (`LENS_ADMIN_UI`), nên chưa có admin nào đăng ký MFA trên VPS; theo dõi quota dùng công cụ dòng lệnh.
- Mongo trong compose chưa bật auth (chỉ ở mạng nội bộ); cần trước khi có dữ liệu thật.
- Ổ đĩa máy dùng chung 81%: mỗi image backend ~830 MB.
- Bản phát hành chính thức giữ nguyên Codex + Gemini Free theo quyết định của chủ dự án ngày 13/12/2026, chấp nhận rủi ro khóa tài khoản ChatGPT ([store-release.md](store-release.md#quyết-định-provider-cho-bản-phát-hành)).

## Kiểm tra

| Lệnh | Kết quả |
| --- | --- |
| `npm run api:build` | Đạt |
| `npm run api:test` | 30/30 suite, 482/482 test |
| `npm run admin:check` | Đạt |
| `npm run dev:check` | 70 đạt, 2 bỏ qua |
| `npm run rules:check` | PASS |
| `node --test scripts/deploy/tests/*.spec.mjs` | 38/38 |
| `quota-status.mjs` trên VPS thật | Đạt, exit 0, không cảnh báo |

## File của người khác đã sửa

Chỉ tài liệu chung, để mô tả provider đúng runtime: `product-spec.md`, `architecture.md`, `store-coding-rules.md`, `store-release.md`, `data-inventory.md`, `research.md`, `implementation-plan.md` và chú thích trong `apps/backend/.env.example`. Không sửa code của Tâm/Thanh/Nam.

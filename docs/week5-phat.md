# Bàn giao phần Phát — tuần 5

Nhánh `feat/phat-week5` (từ main `4350d05`, 16/11/2026). Phạm vi theo [kế hoạch tuần 5](implementation-plan.md#tuần-5--thích-nghi-và-phục-hồi) và bảng IE307: quay về phiên bản trước khi triển khai lỗi; thông báo trùng, đăng ký thiết bị hết hiệu lực, người dùng đã đăng xuất; hết quota AI; dọn dữ liệu tìm kiếm tài liệu hết hạn. Tài liệu này **không** là bằng chứng FCM/thiết bị thật hay diễn tập rollback trên VPS.

Cấu hình prod hiện tại (đọc trên VPS 16/11/2026, không chứa secret): `AI_PROVIDER=codex`, embedding `gemini-embedding-001`, chưa đặt `AI_FALLBACK_PROVIDER`, `FCM_ENABLED=false`, catalog có 5 bản, bản đang chạy `37f3d51`.

| Đầu việc | Trạng thái | Bằng chứng |
| --- | --- | --- |
| Rollback thủ công + catalog ≤5 + dọn image | Implemented; đã diễn tập CLI trên VPS prod 16/11. **Chưa diễn tập qua workflow** (cần cài lại forced command) | `scripts/deploy/deploy.mjs`, `deploy/ci-deploy.sh`, `.github/workflows/deploy.yml`; 31 test `scripts/deploy/tests` |
| Push: thử lại, chống trùng, token hỏng/hết hạn, đăng xuất | Implemented, Mongo thật + FCM giả lập. **Chưa gửi FCM thật** (prod đang tắt FCM) | `notifications/`, `auth/security/session.service.ts`, `push-open.ts`; `phat-week5.spec.ts`, `push-policy.spec.ts` |
| Hết quota Codex/Gemini/Groq | Implemented: cooldown dùng chung API + worker qua Redis, admin xem và mở lại | `ai/provider-gate.ts`, `ai-gateway.service.ts`, `ai-budget.ts`, `platform-admin/`; `phat-week5.spec.ts` |
| Dọn chỉ mục RAG hết hạn / lệch model | Implemented: worker quét 5 phút/lần, admin thấy số còn chờ dọn | `rag/rag-index.store.ts`, `rag-retriever.ts`, `apps/worker/src/consumer.mjs`; `phat-week5.spec.ts` |

## Rollback

- Tự động (đã có từ tuần 3): bản mới không ready sau khi thay → quay về image trước, exit 1.
- Thủ công (mới): `deploy.mjs --rollback [--to <image>]`. Mặc định quay về bản chạy ngay trước bản đang dùng; `--to` chỉ nhận image nằm trong catalog `.releases.json` của chính máy đó (image lạ → `no_target`, không chạm Docker). Không chạy candidate vì bản đích đã từng qua readiness và thiếu RAM có thể chính là lý do rollback. Bản đích không ready → khởi động lại bản đang dùng (`revert_failed`, exit 1); cả hai lỗi → `rollback_failed`, exit 2, xử lý tay. File env chỉ đổi sau khi readiness đạt; catalog ghi thêm `kind: rollback`.
- `deploy.mjs --releases` in catalog (chỉ tên image).
- Giữ tối đa 5 image: sau mỗi lần thay thành công, tag của **cùng repository** không còn trong danh sách giữ (bản đang chạy, bản trước, rồi catalog) bị `docker image rm`. Repository khác (mongo, redis…) không bao giờ bị xóa; xóa lỗi không làm hỏng lần deploy. Bản đã bị xóa mà vẫn trong catalog sẽ được pull lại khi rollback.
- CI: forced command thêm `rollback [image]` và `releases`, cùng regex image với `deploy`. Workflow **Deploy backend** chạy tay với `action=rollback`, `ref` để trống (bản ngay trước) hoặc SHA 40 ký tự; không build, không đổi cây code.
- Giới hạn: rollback dùng compose của cây code hiện tại với image cũ (giống rollback tự động). Rollback không hoàn tác dữ liệu/migration. Deploy backend không đổi bản Android.

### Diễn tập trên VPS prod (16/11/2026)

1. 14:35:05 UTC chạy `deploy.mjs --rollback` trực tiếp trên VPS dưới user deploy: preflight PASS, kết quả `reverted` sau 14 giây, backend + worker chạy `37f3d51`, readiness công khai `ready`, catalog có dòng `kind: rollback`, `LENS_BACKEND_IMAGE` đổi theo.
2. Chạy workflow Deploy backend với `action=deploy`, `ref=8c70e19`: candidate đạt, thay xong 14:36:57 UTC, backend + worker chạy `8c70e19`, worker 0 lần restart, readiness `ready`.

Chưa diễn tập: đường `action=rollback` qua workflow. Forced command đang cài trên VPS (`/srv/githot-lens/bin/ci-deploy`, bản 23/10) chưa có verb `rollback`/`releases`; chủ máy cần cài lại từ `deploy/ci-deploy.sh` (`install -m 700`, giữ owner là user deploy) trước khi dùng workflow rollback. Chưa diễn tập ca bản đích không ready trên máy thật (chỉ có test giả lập).

## Push "kết quả sẵn sàng"

- Thử lại: lỗi tạm thời của FCM → completion chuyển `retry` với `nextAt` (30 giây, rồi 2 phút), tối đa 3 lần và chỉ khi kết quả còn trong 15 phút. Hết lượt → `failed`; quá 15 phút → đóng với `RETRY_EXPIRED`, không gửi muộn. Job luôn giữ `succeeded` (BR-20).
- Không trùng: completion lưu khóa băm của thiết bị đã nhận (`push.devices`, không chứa token hay installationId); lần thử lại chỉ gửi cho thiết bị chưa nhận. Một installation xuất hiện hai lần chỉ nhận một thông báo. Một thiết bị lỗi không chặn thiết bị khác. Claim bị ngắt giữa chừng vẫn là `unknown`, không gửi lại. FCM gắn `tag`/`collapseKey` theo job nên nếu có bản trùng thì thay thế thay vì chồng lên. App: cùng một job chỉ báo "sẵn sàng" một lần trong phiên.
- Đăng ký hết hiệu lực: thiết bị quá 30 ngày không làm mới, token FCM từ chối → gỡ khỏi tài khoản.
- Đã đăng xuất: `POST /v1/auth/logout` gỡ ngay thiết bị của phiên đó; `logout-all` xóa mọi thiết bị; phiên bị thu hồi/hết hạn mà chưa gỡ thì gỡ ở lần gửi kế tiếp và không nhận gì.

## Hết quota AI

- `ProviderGate` lưu trạng thái tạm dừng ở Redis (`lens-ai:gate:<provider>:<model>`) nên 429/hết quota do API (chat) hay worker (bản nháp lịch, embedding) gặp đều chặn tiến trình còn lại. Không rút ngắn thời gian chặn đã có. Redis lỗi → từ chối gọi provider (`UNAVAILABLE`, fail closed). Quota không rõ giờ mở lại: tạm dừng tới khi operator mở, tối đa 24 giờ rồi thử lại.
- Embedding Gemini đi qua cùng cổng: sau 429 không gọi lại cho tới khi hết cooldown.
- Job cloud: `COOLDOWN`, và `QUOTA_EXHAUSTED`/`BUDGET_EXCEEDED` có giờ mở lại trước deadline của job → hẹn chạy lại (tối đa 3 lần như cũ). Quota dài hơn deadline → job `failed` với diagnostic `AI_QUOTA_EXHAUSTED`/`AI_BUDGET_EXCEEDED`; app đã có câu báo tương ứng.
- Dự phòng: `AI_FALLBACK_PROVIDER=gemini` dùng được khi provider chính là Codex (cần `GEMINI_API_KEY` + `GEMINI_MODEL`), bên cạnh `groq` đã có. Vẫn chỉ chuyển một lần, trước khi có nội dung, và **chỉ khi request có consent cho provider dự phòng**.
- Admin: Tình trạng hiển thị từng provider (đang mở / tạm dừng do 429 / hết quota, giờ mở lại). `POST /v1/admin/ai/providers/:id/resume` (operator/owner, lý do 5–200 ký tự) mở lại cho mọi tiến trình và ghi audit `ai.resume`.

**Chưa có:** chat chưa gửi `consentedProviders` (luồng đồng ý thuộc phần chat/consent của Thanh) nên trên thực tế chưa request nào chuyển sang provider dự phòng; prod cũng chưa đặt `AI_FALLBACK_PROVIDER`. Gemini Free tier chỉ được nhận dữ liệu demo (E-68), nên bật dự phòng Gemini cho dữ liệu riêng tư cần quyết định của nhóm, không tự bật.

## Chỉ mục RAG hết hạn

- Đọc vẫn tự chặn như trước: hết hạn, sai owner/phiên bản, lệch model đều không trả dữ liệu.
- Dọn vật lý: worker (chỉ khi giữ singleton) quét 5 phút/lần, mỗi lượt tối đa 200 bản ghi: xóa chỉ mục `expiresAt` đã qua và chỉ mục còn hạn nhưng tạo bằng embedding model khác model hiện tại (không bao giờ truy vấn lại được, app sẽ báo cần chuẩn bị lại). Log chỉ ghi số lượng.
- Admin Tình trạng: số chỉ mục còn hiệu lực và số hết hạn chờ dọn; số chờ dọn > 0 kéo dài nghĩa là worker không quét.
- TTL index Mongo, xóa theo job/tài liệu/tài khoản giữ nguyên.

## Đã sửa file của người khác (cần chủ sở hữu review)

| File | Chủ | Thay đổi |
| --- | --- | --- |
| `auth/security/session.service.ts` | Tâm | `logout` gỡ thiết bị push của phiên; `logoutAll` xóa `pushDevices` trong cùng transaction |
| `document-jobs/cloud-jobs.service.ts` | Tâm | Một điều kiện: coi `COOLDOWN` và quota/budget có giờ mở lại là lỗi được hẹn chạy lại như `RATE_LIMITED` |
| `apps/worker/src/consumer.mjs` | Tâm | Thêm vòng quét RAG (5 phút, dưới singleton), dừng cùng worker |

## Kiểm tra (16/11/2026, Windows local)

| Lệnh | Kết quả |
| --- | --- |
| `npm run api:build`, `npm run admin:check`, `npm run rules:check` | Đạt |
| `node --test scripts/deploy/tests/*.spec.mjs` | 31/31 |
| jest `phat-week5`, `admin-week4`, `auth`, `push-policy`, `notifications`, `ai-*`, `chat`, `rag-*` (Mongo replica set thật trong bộ nhớ) | Đạt; 2 ca `RedisGateStore` bị bỏ qua vì máy local không chạy được Docker |
| Mobile `src/features/notifications` | 14/14 |

Bộ đầy đủ `npm run verify` (gồm Redis thật cho `RedisGateStore`, `cloud-jobs`, `calendar`) chạy ở CI của PR, không chạy được ở máy local trong đợt này.

**Chưa có:** rollback qua workflow (forced command trên VPS còn bản cũ); FCM + thiết bị Android thật (AC-11); consent cho provider dự phòng ở chat; MFA admin (AC-12, tuần 6). `release-readiness.json` giữ nguyên.

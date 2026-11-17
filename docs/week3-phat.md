# Bàn giao phần Phát — tuần 3

Nhánh `feat/phat-week3` (từ main `7f1be4b`, 23/10/2026). Phạm vi theo [kế hoạch tuần 3](implementation-plan.md#tuần-3--lịch-tài-liệu-và-nền-vận-hành) và bảng phân công IE307: CD candidate/readiness, push FE (quyền/bật tắt/đăng ký thiết bị), hoàn thiện lập chỉ mục RAG và phương án Groq. Tài liệu này không xác nhận phần của Tâm/Thanh/Nam và **không phải bằng chứng đã triển khai VPS**.

| Đầu việc | Trạng thái | Bằng chứng |
| --- | --- | --- |
| CD: kiểm bản mới trước khi thay bản đang chạy | Implemented; đã chạy thật trên VPS demo chế độ tunnel (Docker rootless), workflow GitHub chưa cấu hình secrets | `scripts/deploy/deploy.mjs`, `deploy/compose.candidate.yaml`, `.github/workflows/deploy.yml`; 7 test quyết định (candidate lỗi giữ active, thiếu RAM dừng, lỗi sau khi thay tự quay về) |
| Push FE: xin quyền, bật/tắt, đăng ký thiết bị | Implemented, chưa kiểm trên thiết bị thật/FCM thật | `notifications/services/push-controller.ts` + 10 test; trạng thái denied/blocked/unconfigured/unsupported có thông báo EN/VN |
| RAG: lập chỉ mục idempotent, cleanup hook, retrieval/allowlist | Implemented ở mức handler/store/API; **chưa ghép vào worker** (việc của Tâm) | `rag/rag-index.handler.ts`, `rag-index.store.ts`, `rag-retriever.ts`, `rag.module.ts`; test memory store và Mongo thật đều đạt |
| Groq | Implemented: adapter + fallback opt-in đúng BR-44; mặc định tắt | `ai/adapters/groq.adapter.ts`, `ai-gateway.service.ts`; 11 test |

## CD candidate (VPS ~400 MB RAM trống)

Image build trên GitHub, đẩy GHCR tag = commit SHA; VPS chỉ pull. Candidate chạy song song bản active nhưng giới hạn `mem_limit` 256m và heap 160 MB, không ở mạng edge, không publish port, mount Codex read-only. Trước khi chạy, script đọc `MemAvailable`; dưới 256 + 64 MiB thì dừng và giữ bản cũ — không tắt bản active để lấy chỗ. Chi tiết và danh sách secrets cần cấu hình: [deploy/README.md](../deploy/README.md).

Giới hạn: một instance nên recreate backend có gián đoạn ngắn; readiness chỉ chứng minh API + Mongo. Rollback thủ công và catalog: xem [tuần 5](week5-phat.md).

## Push FE

`PushController` tách logic khỏi UI, dependency inject để test:

- Bật: tạo channel → hỏi quyền (chỉ khi Android còn cho hỏi) → lấy token → `POST /notifications/devices` → lưu `pushEnabled=true`. Server trả `enabled=false` (chưa cấu hình FCM) thì gỡ đăng ký và báo `unconfigured`, không bật preference. Lưu preference lỗi thì gỡ đăng ký thiết bị vừa tạo.
- Tắt: tắt preference trước (server ngừng gửi ngay) rồi mới gỡ thiết bị; gỡ lỗi không đảo preference.
- Đăng xuất: chỉ gỡ thiết bị, giữ preference tài khoản. Khi mở app/đổi token: chỉ đăng ký lại nếu user đã bật và quyền còn.

`ProfileScreen` (Tâm) chỉ đổi phần handler của toggle sang controller; bố cục giữ nguyên, test UI contract hiện có vẫn đạt. Mở đúng kết quả khi bấm thông báo và sender sau job hoàn tất là tuần 4.

## RAG index — contract cho Tâm và Thanh

**Tâm (worker):** đăng ký tại composition root của worker:

```ts
registry.register(createRagIndexHandler(embeddingProvider, app.get(RagIndexRepository)));
```

- Owner lấy từ `JobExecutionContext`, payload ghi owner khác bị từ chối. `assertCurrent()` được gọi trước mọi lần ghi; ghi Mongo fence theo `jobId/generation` (generation cũ không ghi đè hay nhận lại index của generation mới).
- Idempotent: cùng owner/document/version/nội dung/model và còn hạn thì nhận lại index, không gọi embedding lần nữa. Cùng version mà nội dung khác → `INVALID_CHUNKS`. Version mới thay version cũ.
- `cleanup(context)` xóa index do đúng job đó (≤ generation) tạo; index đã được job khác nhận lại không bị xóa.
- **Cần Tâm sửa runtime trước khi bật `rag.index`:** runtime hiện chỉ chấp nhận output `{ kind: 'extracted-text' }`; handler trả `{ kind: 'rag-index', documentId, version, chunkCount, embeddingModel, dimensions, expiresAt, reused }` (`parseRagIndexResult`). Input nhận RagChunks v1 trực tiếp hoặc `{ text }` chứa JSON đó. JSON của tài liệu 50.000 ký tự vượt giới hạn intake 50.000 ký tự/tệp hiện tại — cần chốt giới hạn riêng cho `purpose: rag-index`.
- Xóa tài khoản: gọi `RagIndexRepository.deleteOwner(ownerId)` trong luồng cleanup của Tâm.

**Thanh (mobile/chat):**

- `RagIndexClient.status` ↔ `GET /v1/rag/indexes/:documentId?version=N` → `{ status: 'ready', chunkCount, embeddingModel, expiresAt }` hoặc `{ status: 'missing' }` (hết hạn, khác owner, version cũ đều là missing). `remove` ↔ `DELETE /v1/rag/indexes/:documentId` → `{ deleted: true }` sau khi Mongo xóa xong. `submit` đi qua cloud job `purpose: rag-index` của Tâm.
- Chat backend dùng `RagRetriever.retrieve()` → `contexts` + `citationAllowlist`; kiểm citation của model bằng `checkCitations`. `insufficient_sources` phải báo thiếu nguồn, không chuyển sang chat thường.

## Groq

- `AI_PROVIDER=groq` dùng Groq làm provider chính (cấu hình). Embedding vẫn ở Gemini, không bao giờ đổi model index ngầm.
- Fallback chỉ khi `AI_FALLBACK_PROVIDER=groq` **và** request có `consentedProviders: ['groq']` (consent đúng provider/payload do caller lấy), chỉ cho lỗi 429/hết quota/cooldown/5xx/timeout xảy ra **trước khi có nội dung**, request vừa ngữ cảnh `GROQ_MAX_INPUT_CHARS`. Chuyển tối đa một lần; mỗi lần gọi tính budget Lens. Không fallback safety/auth/input/eligibility/budget hay stream partial.
- Chưa chọn model Groq thật, chưa kiểm Console quota/retention (AC-26); mặc định tắt.

## Kiểm tra (23/10/2026, máy Windows local)

| Lệnh | Kết quả |
| --- | --- |
| `npm run api:build` | Đạt |
| `npm run api:test` (Docker bật, Redis cô lập + Mongo replica set thật) | 16/16 suite, 282/282 tests đạt, gồm `rag-index-handler` (cả 2 test Mongo thật), `ai-fallback`, `cloud-jobs`, `calendar` |
| `npm run mobile:check` | TypeScript đạt; 577 logic + 191 UI tests đạt |
| `node --test scripts/deploy/tests/*.spec.mjs` | 15/15 |
| `npm run rules:check`, `npm run dev:check` | Đạt |
| `node scripts/deploy/preflight.mjs --compose` (gồm `compose.candidate.yaml`) | PASS |

### VPS demo (23/10/2026, Docker rootless, chế độ tunnel)

- Stack mongo 7.0.24 + redis + backend + worker chạy dưới user riêng, backend chỉ ở `127.0.0.1:3100`; truy cập qua SSH tunnel. Từ Internet tới cổng 3100: không kết nối được.
- `deploy.mjs` thật: `2e4633b → 39258f9` kết quả `switched` (candidate ready → thay backend+worker → ghi image active + release catalog).
- Image cố tình hỏng (thoát sau 3 s): kết quả `candidate_failed`, exit 1, bản `39258f9` vẫn chạy, readiness 200.
- Tìm ra và sửa lỗi: `compose.candidate.yaml` bắt buộc `LENS_CANDIDATE_IMAGE` làm các lệnh compose khác (bước thay bản) lỗi; test giả lập không bắt được, CI preflight nay không bơm biến này nữa.
- RAM thực tế: mongo ~232MiB, backend ~73MiB, worker ~73MiB, redis ~5MiB.
- Công khai qua Caddy hệ thống (`LENS_EDGE=host-proxy`): `https://api.lens.githot.io.vn`, cert Let's Encrypt (hết hạn 21/01/2027), HSTS + nosniff, route cần đăng nhập trả 401, cổng 3100 không truy cập thẳng từ Internet. Deploy `39258f9 → f487a68` switched.
- Rate limit `/v1/auth` sau proxy: header `RateLimit` cho thấy partition key theo IP client thật (máy kiểm thử ra Internet bằng 2 IP nhà mạng → 2 key riêng), không còn chung một key của proxy.
- Codex: phiên `codex login --device-auth` riêng cho Lens trên cùng tài khoản ChatGPT với Hermes (không chép auth.json của Hermes vì refresh token xoay vòng). File ở thư mục secret, chown cho uid `node` của container rootless, mount rw để adapter tự refresh. Probe thật qua `CodexAdapter`: `gpt-6.1-sol` + `CODEX_REASONING_EFFORT=low` trả lời đúng, đầu tiên ~3.3 s, xong ~5.4 s. `AI_PROVIDER` chưa bật (chờ chốt budget; Chat/AiModule chưa mount ở AppModule).
- Gemini (key dùng chung với Hermes, chưa xác nhận gói billing → coi là Free: chỉ tài liệu mẫu/tổng hợp): `gemini-embedding-001`, 3072 chiều. Codex bật `AI_PROVIDER=codex`, budget 30/người/ngày, 300/ngày.
- Sửa lỗi: embedding provider báo model chat (`GEMINI_MODEL`) thay vì model embedding, làm nhãn model của index sai.
- RAG đầu-cuối thật trong container (owner giả, đã xóa): index 3 đoạn 711 ms, nhãn `gemini:gemini-embedding-001`; chạy lại cùng nội dung → reused (không gọi embedding); hỏi "Thi cuối kỳ ở phòng nào?" → đúng đoạn, cosine 0.762, 395 ms; citation giả bị loại; owner khác → missing; cleanup xóa 1 index.
- **Chưa đạt:** câu hỏi không liên quan ("phở bò") vẫn trả `ok` với cosine 0.560 vì ngưỡng `minScore` mặc định 0.3 chỉ hợp với embedder giả. Phải hiệu chỉnh ngưỡng cho `gemini-embedding-001` bằng bộ câu hỏi AC-16 trước khi bật hỏi đáp; không đoán ngưỡng từ 2 mẫu.
- Lỗi tìm ra khi chạy thật: bỏ `LENS_ACME_EMAIL` khỏi compose env làm mọi lệnh compose lỗi (compose.prod.yaml vẫn nội suy biến của Caddy) → candidate_failed, bản active giữ nguyên; preflight nay bắt buộc giá trị giữ chỗ.

Chưa có: FCM/thiết bị thật, provider Groq thật.

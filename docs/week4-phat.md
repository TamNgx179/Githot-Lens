# Bàn giao phần Phát — tuần 4

Nhánh `feat/phat-week4` (từ main `8604e7b`, 02/11/2026). Phạm vi theo [kế hoạch tuần 4](implementation-plan.md#tuần-4--demo-end-to-end) và bảng IE307: gửi thông báo khi tác vụ hoàn thành và mở đúng kết quả khi bấm; trang quản trị bật/tắt tính năng + xem tình trạng; báo cáo câu trả lời AI và tiếp nhận ở backend. Tài liệu này **không** là bằng chứng FCM/thiết bị thật, MFA admin hay duyệt store.

| Đầu việc | Trạng thái | Bằng chứng |
| --- | --- | --- |
| Push khi job hoàn tất | Implemented; chạy thật trong worker Docker (đánh dấu `skipped/PUSH_NOT_CONFIGURED` vì chưa có FCM). **Chưa gửi FCM thật** | `notifications/job-ready-push.dispatcher.ts`, gắn ở `apps/worker/src/consumer.mjs`; 5 test Mongo thật |
| Bấm thông báo → mở đúng kết quả | Implemented, chưa kiểm thiết bị thật | `notifications/services/push-open.ts`, `PushTargetProvider.tsx`, `MainNavigator.tsx`, `CloudJobsPanel.tsx`; 4 test |
| Admin: RBAC, cờ, audit, tình trạng | Implemented (API + web `/admin/`), đã kiểm trên Chrome. **MFA chưa làm → AC-12 chưa đạt** | `feature-flags/`, `platform-admin/`, `apps/admin/`; 9 test API + 8 test admin + E2E Docker + trình duyệt |
| Báo cáo AI | Implemented: nút trong Chat → xem trước/đồng ý → mã tiếp nhận; admin xử lý | `reports/` (backend + mobile); 6 test API + 9 test mobile |

## Push "kết quả sẵn sàng"

- Nguồn sự kiện: `document_job_completions` — Tâm đã ghi cùng transaction với `state: succeeded` (outbox bền vững, dedupe theo job/generation). Không dùng EventEmitter, không endpoint gửi public.
- `JobReadyPushDispatcher.drain()` chỉ được gọi trong worker, 5 giây/lần, khi đang giữ singleton (`worker.assertOwner()`). Mỗi bản ghi: claim nguyên tử → đọc lại job (phải còn `succeeded`, đúng owner/generation) → `NotificationsService.sendJobReady` (kiểm opt-in, phiên còn hiệu lực, thiết bị ≤30 ngày, gỡ token hỏng) → ghi `push.state`.
- Không gửi trùng: tối đa một lần thử. Claim treo > 2 phút → `unknown` (không gửi lại). Hoàn tất > 15 phút → `stale`. `FCM_ENABLED≠true` hoặc cờ `jobReadyPush` tắt → `skipped` ngay, nên bật lại không "bắn" thông báo cũ. Lỗi FCM → `failed`, job vẫn `succeeded` (BR-20). Retry/backoff và dedupe theo thiết bị là tuần 5.
- Payload chỉ `{ kind: 'job-ready', jobId }`, nội dung chung chung, không PII (BR-19).
- Mobile: bấm → `PushOpenRouter` (bỏ trùng giữa cold start và listener) → tab Tài liệu → `CloudJobsPanel` tìm job **trong danh sách job local của phiên hiện tại**, gọi lại API trạng thái (server kiểm owner) rồi viền nổi + cuộn tới; không có trên máy thì báo "không có trên máy hoặc đã xóa". Nhận khi app đang mở → chỉ hiện thông báo nhỏ, không tự chuyển màn. Thông báo khác giữ hộp thoại chung như trước.

## Admin

- Danh tính dùng Auth hiện có (phiên web: cookie refresh `__Secure-`, access token trong bộ nhớ). Vai trò đọc lại từ DB mỗi request → thu hồi có hiệu lực ngay. Cấp vai trò chỉ qua `scripts/admin/grant-role.mjs` trên máy chủ (ghi audit cùng transaction); đăng ký/sửa hồ sơ không cấp được.
- `GET /v1/admin/me|status|audit|flags|reports` cho viewer/operator/owner; `PATCH /v1/admin/flags/:key`, `PATCH /v1/admin/reports/:id` cho operator/owner. Người dùng thường 403, chưa đăng nhập 401.
- Cờ: boolean, CAS theo `expectedRevision` (409 khi người khác vừa sửa), bắt buộc lý do, audit cùng transaction (audit lỗi → không lưu). Hiệu lực = env đã cấu hình **và** cờ bật; cờ không bật được tính năng chưa cấu hình. Đọc cache 5 giây, giữ giá trị cũ khi Mongo lỗi tối đa 30 giây rồi fail closed. Chặn: `POST /v1/chat/stream` (`chat`), tạo/submit cloud job (`cloudJobs` + `calendarDraft`/`ragIndex` theo purpose), truy xuất RAG (`ragAnswer`), push (`jobReadyPush`), và `GET /v1/integrations/features` để app tự ẩn. Không chặn trạng thái/kết quả/hủy/xóa/dọn dẹp/báo cáo.
- Tình trạng (chỉ đọc): Mongo ping, heartbeat worker thật (Redis), số job theo trạng thái, push 24 giờ, báo cáo đang mở, image đang chạy (`LENS_RELEASE_IMAGE`). Không có rollback/Docker (BR-23).
- Web `apps/admin` (React + Vite, không thêm dependency vào backend): API phục vụ ở `/admin/` khi `LENS_ADMIN_UI=true`; CSP `default-src 'self'`, `frame-ancestors 'none'`, không script inline. Banner nhắc MFA chưa có.

## Báo cáo AI (AI-01, BR-25)

- Chat: nút "Báo cáo câu trả lời" cho câu trả lời hoàn tất/bị ngắt → chọn lý do, xem trước và có thể cắt bớt đoạn trích (≤4.000 ký tự, chỉ câu trả lời đó, không gửi câu hỏi hay hội thoại), ghi chú tùy chọn, tích đồng ý → `POST /v1/reports` → mã `R-XXXXXXXXXX`. Gửi lại cùng `clientReportId` trả cùng mã. Vẫn báo cáo được khi cờ chat tắt.
- Server: 20 báo cáo/người/24 giờ (429), lưu 90 ngày (TTL), xóa cùng tài khoản. Admin thấy đoạn trích + `ownerRef` (băm), không thấy userId/email; xử lý một lần (`reviewed`/`dismissed`, lần hai 409), audit không chứa nội dung.

## Đã sửa file của người khác (cần chủ sở hữu review)

| File | Chủ | Thay đổi |
| --- | --- | --- |
| `apps/backend/src/app.module.ts`, `feature-integration.module.ts` | Tâm | Đăng ký module tuần 4; capabilities/retriever AND cờ admin |
| `apps/worker/src/consumer.mjs` | Tâm | Thêm vòng drain push (5 giây, dưới singleton), dừng cùng worker |
| `apps/backend/src/features/auth/auth.service.ts` | Tâm | Xóa tài khoản xóa thêm `ai_reports`, `document_job_completions` trong cùng transaction |
| `document-jobs/cloud-jobs.controller.ts` | Tâm | `@RequireFlag` cho tạo/submit |
| `chat/chat.controller.ts`, `chat/screens/ChatScreen.tsx`, `test/chat-http.spec.ts` | Thanh | `@RequireFlag('chat')`; prop `onReportAnswer` + nút; test override guard cờ |
| `apps/mobile/src/app/*` (CloudJobsPanel, ConnectedFeatureScreens, use-feature-integration, navigation) | Tâm (root) | Focus job từ push; ghép dialog báo cáo; type điều hướng |

## Kiểm tra (02/11/2026, Windows local)

| Lệnh | Kết quả |
| --- | --- |
| `npm run api:build` | Đạt |
| `npm run api:test` (Docker, Redis cô lập, Mongo replica set thật) | 21/21 suite, 331/331 test, gồm `admin-week4` (14) và `admin-static` (3) |
| `npm run mobile:check` | TypeScript đạt; 681 logic + 286 UI test |
| `npm run admin:check` | Typecheck, 8 test, build đạt |
| `node --test scripts/deploy/tests/*.spec.mjs`, `scripts/admin/tests` | 23/23, 3/3 |
| `npm run rules:check`, preflight `--compose` và `--compose --tunnel` | PASS |
| `docker build -f deploy/Dockerfile.backend` | Đạt; image chứa admin dist + script, chạy user 1000 |

E2E trên stack Docker cô lập (image vừa build, Mongo/Redis tạm, khóa giả lập, đã xóa): đăng ký 2 user → cấp operator bằng CLI → user thường 403, operator vào được; status thấy heartbeat worker thật; tắt `cloudJobs` → tạo job 503 `FEATURE_DISABLED`, revision cũ 409, bật lại; báo cáo → mã `R-…` → admin thấy ẩn danh → xử lý; audit có `role.update/flag.update/report.triage`; `/admin/` trả HTML có CSP. Chèn một hoàn tất → **worker thật** đánh dấu `skipped/PUSH_NOT_CONFIGURED` trong ≤5 giây.

Trình duyệt (Chrome, cùng stack + Caddy TLS nội bộ tại `https://localhost:5443/admin/`, tài khoản giả lập): đăng nhập phiên web → màn Tình trạng (Mongo OK, worker sẵn sàng, 1 báo cáo) → tắt `cloudJobs` có lý do (rev 1) → người khác bật qua API (rev 2) → bấm "Bật lại" trên UI cũ báo xung đột và tải lại, không ghi đè → xử lý báo cáo → audit đủ 4 dòng, không chứa nội dung báo cáo → F5 giữ phiên qua cookie httpOnly → đăng xuất rồi F5 về màn đăng nhập; console không lỗi. Sửa sau khi kiểm: form lý do tự đóng khi xung đột 409.

**Chưa có:** FCM + thiết bị Android thật (AC-11), thử bấm thông báo trên máy, kiểm UI admin ở màn hẹp/TalkBack, MFA admin (AC-12), retry/dedupe push (tuần 5). `release-readiness.json` giữ nguyên, không tự chuyển AI-01 sang verified.

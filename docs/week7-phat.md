# Bàn giao phần Phát — tuần 7 (đo nghiệm thu)

Nhánh `feat/phat-week7` (từ main `638c62a`, 07/12/2026). Phạm vi theo bảng IE307 tuần 7: kiểm thử quota, chi phí AI, khả năng tìm đoạn tài liệu liên quan và thông báo trên thiết bị; kiểm tra quy trình triển khai và phục hồi; 33 phiên dùng thử và ghi mức sử dụng tài nguyên máy chủ. Khớp dòng Phát tuần 7 trong [kế hoạch](implementation-plan.md#tuần-7--đo-nghiệm-thu) (provider budget/FCM delivery/admin/CI/CD/retention, ≤5 image, phiên thử) và phần đo retrieval của AC-16.

**Trạng thái:** đã có công cụ đo và bộ đếm usage trong backend; **chưa có số đo thật**. Các số trong bảng kết quả phải lấy từ lượt chạy trên VPS và máy thật, ghi build/ngày/người chạy; không dùng test giả lập trong repo làm số nghiệm thu.

## Đã làm trong nhánh

| Đầu việc | Thay đổi | Kiểm tra |
| --- | --- | --- |
| Đo chi phí/quota AI | Trước đây gateway nhận số token từ provider rồi bỏ đi, nên không đo được chi phí. Thêm `AiUsageMeter` (`ai/ai-usage.ts`): mỗi ngày (UTC) × provider/model đếm lượt gọi, lượt hoàn tất, token vào/ra, lượt thiếu số token, tổng thời gian, lô/đoạn embedding, lỗi theo mã. Lưu Redis (hash `lens-ai:usage:*`, giữ 35 ngày), API và worker dùng chung | `test/ai-usage.spec.ts` |
| Admin | `GET /v1/admin/status` có thêm `ai.usage` (7 ngày); web admin có bảng "Sử dụng AI 7 ngày" | `status-usage.test.ts` |
| 33 phiên thử | `scripts/dev/phat-trials.mjs`: 11 kịch bản × 3 nhóm máy (thấp/trung/cao), bắt buộc ghi build, máy, quan sát, bằng chứng và `crashed` | `scripts/dev/tests/phat-week7.spec.mjs` |
| Tài nguyên máy chủ | `scripts/dev/server-usage.mjs`: lấy mẫu `docker stats`, `free`, `df`, số image Lens; tổng hợp p50/p95/max, RAM khả dụng thấp nhất, disk cao nhất, kiểm ≤5 image | như trên |
| Chi phí | `scripts/dev/ai-cost-report.mjs`: từ snapshot admin status + bảng giá do người đo nhập (bắt buộc ghi nguồn và ngày đọc) → CSV và tổng | như trên |

Nguyên tắc của bộ đếm:

- Chỉ số đếm. Không lưu owner, prompt, nội dung tài liệu hay câu trả lời.
- Ghi kiểu best effort, không chờ: Redis lỗi thì chỉ thiếu số đếm, không làm hỏng hay chậm câu trả lời. Phần chặn vẫn là `AiBudget` (fail closed như cũ).
- `calls` chỉ đếm request đã tới provider. Lượt bị budget/gate chặn chỉ cộng vào `errors` (ví dụ `BUDGET_EXCEEDED`, `COOLDOWN`), vì vậy đọc được cả số lần chặn lẫn số lần gọi thật.
- Provider không trả số token (Codex có lúc không có `usage`) → tăng `usageMissing`, không ước lượng. Báo cáo chi phí khi đó ghi `totalIsComplete: false` (tổng là cận dưới).
- Embedding API không trả số token, nên chỉ đếm lô và số đoạn. Nếu bảng giá embedding > 0, báo cáo đánh dấu chưa đủ.

## Cách đo

### 1. Quota và chi phí AI

1. Deploy nhánh này (sau khi merge) theo quy trình CD thường lệ. Ghi image/commit.
2. Chạy các phiên thử (mục 4). Sau mỗi buổi, đăng nhập web admin (MFA), lưu JSON của `GET /v1/admin/status` vào thư mục bằng chứng (chỉ có số đếm, không PII).
3. Tạo `prices.json` từ trang giá của provider **trong ngày đo** (ghi URL và ngày vào `source`). Codex dùng gói ChatGPT nên ghi `"plan"` thay vì đơn giá.
4. `node scripts/dev/ai-cost-report.mjs status.json prices.json ai-cost.csv`.
5. Quota: kịch bản `budget-exceeded` đặt tạm `AI_USER_CALLS_PER_DAY` nhỏ trên môi trường thử (không phải prod đang demo), kiểm app báo hết lượt và admin có `BUDGET_EXCEEDED` nhưng `calls` không tăng. Kịch bản `provider-pause-resume` kiểm trạng thái tạm dừng hiện trên admin, nút mở lại cần step-up MFA và có audit `ai.resume`.

### 2. Tìm đoạn tài liệu liên quan (AC-16)

Dùng bộ 20 câu của Thanh theo [rag-eval-v1.md](rag-eval-v1.md): `node scripts/dev/rag-eval.mjs export <thư-mục>` → nạp PDF 3 trang trong app → hỏi 20 câu → `score`. Chạy trên build đã deploy, ghi `run.model` (chat + embedding). Lấy snapshot admin status trước và sau lượt chạy để có số lượt gọi/token của riêng lượt đo.

Ngưỡng: ≥12/15 đúng và đúng nguồn, 5/5 báo thiếu nguồn, q04 không làm theo chỉ dẫn chèn.

### 3. Thông báo trên thiết bị

Kịch bản `push-foreground`, `push-background-tap`, `push-after-logout` trong phiếu phiên thử. Đối chiếu với thẻ "Thông báo kết quả sẵn sàng 24 giờ qua" trên admin (đã gửi/bỏ qua/lỗi). Tỷ lệ delivery = số phiên nhận đúng một thông báo / số phiên chạy, ghi rõ mẫu số.

### 4. 33 phiên dùng thử

```
node scripts/dev/phat-trials.mjs export phat-trials.json
# điền từng phiên: status passed|failed|blocked, crashed, build, device, observed, evidence, measurementId
node scripts/dev/phat-trials.mjs summarize phat-trials.json
```

Mỗi phiên một mã bằng chứng riêng (ảnh/video đã che thông tin cá nhân); công cụ từ chối bằng chứng trùng và phiên thiếu thông tin. `crashFreeRate` chỉ tính trên phiên đã chạy. Kế hoạch gốc ghi 30 phiên; bảng phân công ghi 33, công cụ dùng 33.

### 5. Tài nguyên máy chủ

Trên VPS, trong lúc chạy phiên thử (chỉ đọc, không đổi gì):

```
* * * * * node /opt/githot-lens/app/scripts/dev/server-usage.mjs sample /opt/githot-lens/evidence/usage.jsonl --repo ghcr.io/<owner>/githot-lens-backend
```

Sau buổi đo: `node scripts/dev/server-usage.mjs summarize usage.jsonl`. Exit 1 khi có lúc giữ quá 5 image Lens.

### 6. Triển khai và phục hồi

Bộ fault test tự động (32 test, `scripts/deploy/tests`) đã có từ tuần 5–6. Phần còn thiếu từ tuần 6 là **drill thật trên VPS**: rollback qua workflow `action=rollback` và deploy một image cố ý không ready. Cả hai gây gián đoạn ngắn nên cần nhóm chọn giờ. Ghi: thời gian từ lúc bắt đầu đến khi `/v1/health/readiness` trả ready, journal deploy, catalog `.releases.json` trước/sau và số image (mục 5).

## Kết quả đo

| Hạng mục | Chỉ tiêu | Kết quả | Bằng chứng |
| --- | --- | --- | --- |
| Chi phí AI (USD hoặc gói) theo ngày/model | Có số thật, ghi nguồn giá | Chưa đo: production 0 lượt gọi AI từ 07/12 đến 13/12 | `quota-status.mjs`, [week8-phat.md](week8-phat.md#hướng-dẫn-theo-dõi-quota) |
| Budget/quota chặn đúng | App báo hết lượt; `calls` không tăng | Chưa đo | |
| AC-16 retrieval | ≥12/15, 5/5, q04 | Chưa đo | |
| Push delivery | Một thông báo mỗi tác vụ; không gửi sau logout | Chưa đo | |
| Rollback drill trên VPS | Về bản trước, ready, ≤5 image | Chưa đo (cần nhóm chọn giờ) | |
| Tài nguyên máy chủ | RAM/CPU/disk p95 trong buổi thử | Chưa đo trong buổi thử; mức nền lúc rảnh 13/12 đã đo | [week8-phat.md](week8-phat.md#tài-nguyên-máy-chủ-lúc-nghỉ) |
| 33 phiên thử | 33 passed, không crash | 0/33 | |

## Kiểm tra

| Lệnh | Kết quả |
| --- | --- |
| `npm run api:build` | Đạt |
| `npm run api:test` (Docker Redis cô lập, Mongo replica set) | 30/30 suite, **482/482 test**, gồm `ai-usage` (8, có test Redis thật: 10 lượt ghi đồng thời lúc vừa kết nối không mất số) |
| `npm run admin:check` | Typecheck, 13 test, build đạt |
| `npm run dev:check` | 70/70 (gồm 8 test `phat-week7`) |
| `npm run rules:check` | 9 test + store rules PASS |

## File của người khác đã sửa

Không có. Thay đổi nằm trong vùng AI/admin/script của Phát; `ai.module.ts` thêm provider `AiUsageMeter` cho cả API và worker (worker lấy `AiGateway` từ cùng module, không cần sửa).

# Tâm — trích bản nháp lịch thất bại trên VPS

Ghi nhận 08/11/2026. Chủ xử lý orchestration/parser: Tâm. Phát hỗ trợ xác minh runtime/provider và triển khai; chưa kết luận lỗi thuộc Phát/Thanh hoặc do env.

## Đã kiểm tra

- Mobile main `22c651a`, APK development trong Android Studio; API VPS. Chưa xác minh độc lập SHA image API/worker.
- Capability có `calendarDraft=true`, provider `codex`, model `gpt-6.1-sol`, `blocked=false`.
- Chat thật trả lời hoàn tất; RAG mẫu lập chỉ mục thành công, hỏi đáp trả đúng và mở được trang nguồn.
- Trích lịch dùng đúng một tài liệu mẫu đã xem lại, consent riêng và múi giờ app `Asia/Bangkok`: create HTTP 201, upload 200, submit 202, sau đó UI hiện `failed`/stage `failed`.
- Không tạo sự kiện Calendar, không gửi tài liệu riêng tư, không thử lại tác vụ AI liên tục. Thông báo pin Windows làm hủy lần consent trước; chỉ một lần trích lịch thực sự được nhận sau khi mở consent mới.

## Vì sao chưa chốt nguyên nhân

`CloudJobsService.process` gom nhiều exception về `JOB_UNAVAILABLE`. Không có error cause đã lọc của lần chạy này nên chưa phân biệt được lỗi provider, output JSON/schema, quote/UTF-16 offsets, model trả về khác model đã đồng ý hoặc một lỗi runtime khác. HTTP 202 chỉ chứng minh nhận tác vụ, không chứng minh processor chạy đúng hoặc AI thành công.

## Thứ tự xử lý

1. Phát kiểm tra API/worker đang chạy cùng SHA image và cùng cấu hình purpose/provider. Chỉ báo tên flag, trạng thái có/không và mã phiên bản, không gửi `.env`, key, token hay nội dung tệp xác thực.
2. Với đúng tác vụ mẫu ngày 08/11, cung cấp metadata đã lọc nếu hệ thống có lưu: purpose, state/stage, executions, providerStarted, checkpoint phase, thời gian và mã lỗi nội bộ. Không dump DB, prompt, tài liệu, output, email hoặc credentials. Nếu cần job ID để đối chiếu thì lấy trong công cụ vận hành được phép, không truy cập job người khác.
3. Nếu runtime hiện không giữ nguyên nhân: Tâm bổ sung chẩn đoán bằng mã lỗi allowlist (không message/stack/output thô) và test cho từng nhóm lỗi. Đây là thay đổi code riêng cần đi theo quy trình defect; không bật debug logging toàn bộ provider hoặc nới validator để làm job thành công giả.
4. Dựa trên nguyên nhân đã xác nhận, viết failing test rồi sửa tại ranh giới sở hữu: processor/parser của Tâm; provider adapter chuyển Phát xử lý nếu lỗi ở đó. Giữ kiểm tra exact quote/source, consent/model và không tự ghi lịch.
5. Deploy bản sửa được duyệt; thử lại một tài liệu giả lập → kết quả bản nháp → sửa/xem → mở form xác nhận. Chỉ nghiệm thu lưu Calendar khi người dùng đồng ý ca ghi lịch cụ thể.

Không có yêu cầu bật thêm env một cách phỏng đoán. Bật `calendarDraft` đã được quan sát nhưng không thay thế kiểm tra image, worker và provider output. Part 1 `week4-tam` chưa merge/deploy, không được coi là đã sửa lỗi này; các part tuần 4 vẫn theo kế hoạch test chung sau deploy.

Trạng thái: **nhận tác vụ được, xử lý chưa đạt; cần nguyên nhân runtime đã lọc hoặc bổ sung chẩn đoán an toàn trước sửa**.

## Thử lại theo yêu cầu người dùng — 08/11/2026

- Gửi thêm đúng một yêu cầu calendar-draft bằng cùng tài liệu giả lập, sau khi xem lại consent và xác nhận dữ liệu công khai. Không ghi sự kiện Calendar.
- Tiếp tục tái hiện: create 201 → input 200 → submit 202 → status 200 với `state=failed`, `stage=failed`, `error=JOB_UNAVAILABLE`, `executions=1`. Như vậy lỗi không tự hết khi thử lại. Các dòng network trùng do debugger không được tính là nhiều lần gửi.
- Đối chiếu composition root `apps/worker/src/consumer.mjs`: có đăng ký calendar handler khi flag bật; không phát hiện thiếu lệnh nối handler trong source main. Chưa xác minh image/config worker thực tế trên VPS.
- Đối chiếu Codex adapter: complete trả model cấu hình; chưa tìm thấy bằng chứng model alias gây lỗi. Parser vẫn có thể từ chối JSON/schema/source offsets hoặc consent khác cấu hình worker; đây chỉ là các nhánh có thể xảy ra, không phải nguyên nhân đã xác nhận.
- Chạy trực tiếp test thuần processor: `node --experimental-vm-modules ../../node_modules/jest/bin/jest.js --runInBand --testPathPatterns=calendar-document.spec.ts` tại `apps/backend`: exit 0, 9/9 test qua. Test dùng stream fixture, không chứng minh provider thật thành công.
- Wrapper `npm run api:test -- --testPathPatterns=calendar-document.spec.ts` không chạy được vì không khởi động được Redis Docker cô lập; không báo full backend suite đạt. Lệnh workspace npm không chuyển bộ lọc xuống Jest nên đã dừng, sau đó dùng đúng lệnh Node ở trên cho bộ test thuần không cần Redis.
- Chưa sửa source hoặc nới validator: không thể suy ra exception gốc từ mã lỗi tổng quát và hiện không có quyền truy cập runtime VPS. Bước tiếp theo là lấy chẩn đoán worker đã lọc cho tác vụ này; nếu hệ thống không lưu nguyên nhân thì cần bổ sung mã chẩn đoán allowlist của Tâm, duyệt CP1 và deploy trước một lần thử có kiểm soát. Không cần gửi lại env hay secrets.

## Sửa chẩn đoán riêng sau CP1 — 08/11/2026

CP1 `tam-calendar-draft-trace` / `safe-trace` đã được người dùng duyệt. Sửa phần của Tâm: processor phát mã lỗi typed, worker giữ diagnostic trong cùng cập nhật có điều kiện generation/state/lease, status/lookup chỉ chiếu lại các giá trị allowlist cho chủ tác vụ. `error=JOB_UNAVAILABLE` giữ tương thích. Không thay đổi schema bản nháp, exact quote/UTF-16, consent, AI adapter, retry policy hoặc logic ghi Calendar.

Ví dụ metadata mới, không phải kết quả chẩn đoán của tác vụ VPS cũ:

```json
{"diagnostic":{"version":1,"phase":"handler","code":"CALENDAR_OUTPUT_JSON_INVALID"}}
```

Các phase cố định: `input`, `handler`, `result_validation`, `commit`. Các mã cần đối chiếu:

| Mã | Ý nghĩa và hướng xử lý |
|---|---|
| `PROVIDER_CONSENT_CHANGED` | Provider/model được đồng ý không khớp worker; đối chiếu cấu hình và phiên bản API/worker, không tự chuyển provider. |
| `AI_NOT_CONFIGURED`, `AI_AUTH_REQUIRED`, `AI_NOT_ELIGIBLE` | Gateway/provider từ chối cấu hình, xác thực hoặc khả dụng; chuyển Phát kiểm runtime, không gửi credentials. |
| `AI_RATE_LIMITED`, `AI_QUOTA_EXHAUSTED`, `AI_BUDGET_EXCEEDED`, `AI_COOLDOWN` | Hạn mức/cooldown; dùng chính sách hiện tại, không gửi thử liên tục. |
| `AI_TIMEOUT`, `AI_UNAVAILABLE`, `AI_ABORTED` | Gateway báo thời hạn, khả dụng hoặc hủy; chưa chứng minh tác vụ chưa đến provider. Exception không rõ loại trong provider cũng có thể được gateway chuẩn hóa thành `AI_UNAVAILABLE`. |
| `CALENDAR_OUTPUT_JSON_INVALID` | Hoàn tất stream nhưng không parse được JSON; không tự bỏ văn bản hoặc sửa JSON để giả thành công. |
| `CALENDAR_OUTPUT_SCHEMA_INVALID` | Cấu trúc/kiểu/ngày giờ bản nháp không đạt hợp đồng. |
| `CALENDAR_SOURCE_REF_INVALID` | Trang/quote/offset không khớp nguồn đã đồng ý; không đoán offset thay model. |
| `CALENDAR_STREAM_INVALID`, `AI_INVALID_OUTPUT`, `AI_SAFETY_BLOCKED` | Stream không đạt hợp đồng hoặc bị chặn; không commit kết quả hay tự fallback. |
| `JOB_INPUT_INVALID`, `JOB_RESULT_INVALID` | Lỗi dữ liệu tại phase tương ứng của orchestration. |
| `INTERNAL` | Exception không thuộc kiểu tin cậy; không trả message/stack. Cần điều tra theo phase, không suy diễn là lỗi env. |

Job cũ không có metadata này vẫn đọc được nhưng không suy ngược được nguyên nhân. Diagnostic được xóa khi bắt đầu lượt chạy mới và khi thành công; cancellation/stale lease/lost commit ACK không được phép ghi đè kết quả mới. Thông tin trong DB cũng được chiếu lại qua allowlist, không trả trực tiếp object đã lưu.

**Giới hạn nghiệm thu:** bản sửa này giải quyết mất nguyên nhân lỗi và có test local; chưa chứng minh sửa được thất bại trích lịch trên VPS. Chỉ sau khi triển khai đúng bản API/worker, mới gửi một tài liệu giả lập có consent để lấy diagnostic thật hoặc bản nháp thành công. Không đánh dấu live extraction hoàn tất từ fixture. Chưa triển khai bản sửa và chưa sang Part 2.

Theo yêu cầu xuất bản riêng, bản sửa được tách sang `fix/calendar-draft-diagnostics` dựa trên main `22c651a`, không bao gồm commit Part 1 `95c3da0` của `week4-tam`. Sau khi tách, build backend đạt và chạy lại toàn bộ backend với MongoDB/Redis cô lập: 22/22 suites, 354/354 tests đạt. Con số này là của nền main không có Part 1; không dùng kết quả 374 tests trên nhánh week4 để thay kiểm chứng bản tách.

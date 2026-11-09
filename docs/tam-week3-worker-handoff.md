# Bàn giao worker tuần 3 — Tâm (chưa nghiệm thu live)

## Ghi chú chuyển tiếp tuần 3 sang tuần 4 — 08/11/2026

- Phần triển khai của Tâm đã bàn giao; vẫn giữ mục nghiệm thu tích hợp tài liệu của Thanh → worker/provider → kết quả → duyệt bản nháp → xác nhận lưu lịch ở trạng thái chờ. Người dùng cho biết Thanh đang sửa phần của mình; đây chưa phải kết luận về nguyên nhân lỗi hoặc bằng chứng tích hợp đã đạt.
- Khi Thanh bàn giao bản sửa, kiểm tra đúng revision mobile/API/worker và chạy lại toàn luồng bằng dữ liệu mẫu. Không đánh dấu toàn bộ tuần 3 đã nghiệm thu chỉ vì các module riêng có code hoặc tests đạt.
- Bản sửa phản hồi múi giờ Calendar `fc0ee3b` đã merge vào main qua PR #22, merge commit `22c651a`; đã cập nhật local main và tạo nhánh `week4-tam` từ mốc này. Chưa xác minh deploy hoặc kiểm thử lại sau deploy trong lượt cập nhật này. Ca xóa chuỗi bên Google đã kiểm tra Lens hết sự kiện sau mở lại/làm mới; chưa chứng minh độ trễ webhook tự động.
- Có thể bắt đầu các việc tuần 4 độc lập trong [kế hoạch triển khai](implementation-plan.md#tuần-4--demo-end-to-end), giữ riêng checklist nghiệm thu tuần 3 còn chờ. Không thay phân công hoặc deadline của Thanh, Phát và Nam.

Bổ sung26/10/2026: quy tắc giờ lịch đích trong mô tả baseline bên dưới đã được thay bằng [múi giờ app trong Settings](tam-week3-timezone-handoff.md). Theo thiết bị mặc định hoặc chọn IANA riêng, tạo theo appzone và xem theo appzone mỗi máy; không thay instant khi đổi zone. Kết quả kiểm23/10 bên dưới là lịch sử, không thay kết quả verification bản26/10. Nhánh/PR cũ không phải yêu cầu tạo PR mới; không tạo PR nếu chưa được yêu cầu rõ.

Phạm vi từ main `32a2e81`, nhánh `feat/tam-week3-worker`. Code và kiểm tra local đã hoàn tất, CP2 được người dùng duyệt để xuất bản nhánh/PR; trạng thái xuất bản được ghi riêng trong PR. Không tự xác nhận đã deploy VPS hoặc hoàn thành nghiệm thu tuần 3.

## Luồng và trách nhiệm

Thanh giữ nguyên OCR/PDF và SelectedContent. Phát giữ nguyên AiGateway/provider/RAG, timeout cấu hình và Compose/CD. Tâm thêm processor orchestration vào shared worker, root review/consent/result và recovery; không đổi deadline công việc của người khác. Các artifact agent/checkpoint giữ local, không đưa vào repo sản phẩm.

Người dùng chọn trang và bấm dùng nội dung -> root hiển thị đúng text/provider/model và yêu cầu xác nhận dữ liệu mẫu -> intake calendar-draft -> worker -> typed calendar-drafts -> bấm xem kết quả -> sửa trường còn thiếu -> mở form Calendar -> chọn lịch đích/kiểm timezone và xác nhận từng sự kiện. Không tự ghi/import khi job xong hoặc khi mở lại app. Giờ trong bản nháp là wall-clock của timezone nguồn; nếu đổi lịch đích sang timezone khác, người dùng phải kiểm lại trong form. Chưa tự chuyển đổi giờ giữa nguồn và mọi đích.

## Hợp đồng mới

- Chỉ purpose `calendar-draft`, consent `calendar-draft-demo-v1`; không dùng consent cũ của extract-text/rag-index. Extract-text cũ không được biến thành trích sự kiện. Processor document.process thật chỉ phục vụ purpose mới này.
- Một tệp text/plain UTF-8 chứa JSON `{version:1,documentId,documentVersion,provider:{id,model},pages:[{page,text,sha256}]}`. Tối đa50 trang, tổng nguồn50000 ký tự, envelope2MiB; không upload raw PDF/ảnh. Page hash/bytes/chữ ký nguồn kiểm ở BE; provider/model phải còn khớp khi thực thi.
- Output calendar-drafts schemaVersion1, source/version/hash/pages, referenceTime/timezone, provider/model, ≤5drafts và issues/truncated. Trường ngày giờ thiếu là null/needs_input; sourceRefs kiểm quote và UTF-16 offsets trên text gốc. Không coi model inference là sự thật đã nghiệm thu; người dùng kiểm mọi sự kiện và coverage. Không có sự kiện là kết quả rỗng rõ ràng, không tạo mẫu giả.
- Kết quả schema lỗi/tool call/safety/partial không thành succeeded. Result checksum và server owner/version được kiểm lại khi mở; nguồn local đổi/xóa chặn review. Result API cũ giữ extracted-text/rag-index, output mới opt-in qua capability/purpose mới; client cũ không tự nhận job loại này từ màn cũ.

## Recovery và giới hạn

Job mới runtimeVersion2, deadline15phút; legacy giữ deadline cũ, không giả định budget bằng0. Tối đa3 executions/job tổng cộng, tối đa5 reservation tái giao queue; lưu budget/due trước I/O. Primary-only AiGateway request, không consent fallback ngầm. Timeout caller của Tâm ≤90s; không sửa config timeout của Phát.

Retry tự động bảo thủ cho RATE_LIMITED trước partial hoặc phục hồi validated-result checkpoint; timeouts/network/provider effect chưa rõ không tự replay. Lỗi khác fail closed. Retry giữ due + hint; không reset bằng đổi request ID/generation. Calendar giữ retry/unknown-write policy riêng.

Checkpoint token/input-bound; validated-result được resume mà không gọi provider lại. Không hỗ trợ tiếp tục từ từng token AI hoặc phần embedding dang dở. Progress hiển thị stage, không phải % AI suy đoán. Transaction kết quả/completion outbox và majority read-back khi exception tránh ghi đè success đã commit. Cancel/delete/TTL/account deletion fence kết quả muộn và cleanup.

Worker entrypoint là supervisor parent và **một** consumer child. Global concurrency3 dùng chung Calendar/document/RAG. Parent theo dõi tiến độ/event loop, drain10s, startup90s, silence30s, job100s, tối đa3 lần thay; chờ child cũ đóng trước khi thay. Hết replacement thì parent ở trạng thái cần operator restart (không consumer/không health), tránh Compose restart tự reset budget. Handler bỏ qua abort làm runtime poisoned; không nhận thêm job trước thay process. Kill process không chứng minh provider bên ngoài đã hủy, nên unknown không replay mù.

`GET /v1/integrations/features/worker` cần access token, trả ready boolean theo singleton owner/TTL, consumer và maintenance; API `/health/readiness` hiện vẫn là kiểm Mongo/API, không dùng thay worker health. Compose/CD health wiring do Phát sở hữu, chưa sửa trong nhánh này.

## Cấu hình và chạy lại

Flag mới `LENS_DOCUMENT_CALENDAR_ENABLED=false` trong example. Chỉ bật cùng API/worker sau khi chủ môi trường cấu hình provider hợp lệ và chấp thuận demo-only/budget. Không đưa credentials vào mobile/Git. Flag/capability không tự chứng minh worker đang chạy. Môi trường VPS chưa được bật hoặc deploy bởi task này.

Mobile dùng URL backend thuần qua EXPO_PUBLIC_API_URL; URL không thêm /v1, không chứa key. Một build cũ chưa có code root/typed result không tự đổi khi deploy backend mới; cần reload/rebundle mobile phù hợp.

Kiểm local: `npm run api:build`, `npm run api:test` (runner dùng Redis/Mongo replica set test riêng), `npm run mobile:check`, `node --test apps/worker/tests/*.spec.mjs`, `npm run rules:check`, `npm run dev:check`. Không chạy fault tests vào DB/worker VPS người dùng. Không reset volume hoặc Wipe Data để khắc phục lỗi.

## Kết quả kiểm tra local — 23/10/2026

Trên main32a2e81 + working diff (chưa commit): api:build exit0; api:test19suites/311tests đạt (Redis riêng/Mongo replica set thật,55.017s); mobile:check typecheck +631logic/261UI tests đạt; worker process tests3/3; rules:check3tests/staticPASS và dev:check3tests đạt; git diff --check đạt. Tests end-to-end service dùng gateway/handler/DB thật với provider được kiểm soát ở biên, không phải Gemini/Codex live. Ca mất ACK sau commit, checkpoint sau khi đã dùng3executions, handler bỏ qua abort và consent đổi provider có test riêng.

## Điều kiện chưa được tuyên bố đạt

- Chưa chạy provider thật với tài liệu mẫu qua toàn luồng mobile -> VPS -> result; tests gateway/processor dùng provider kiểm soát tại biên.
- Chưa nghiệm thu UI mới trong Android Studio/điện thoại thật, Google write/timezone/DST thực tế hoặc chất lượng trích sự kiện đạt18/20. Existing Calendar tests không thay provider acceptance.
- Chưa deploy code mới, không bật RAG answering và không đổi relevance algorithm của Phát. Không sửa hoặc đánh dấu release-readiness đạt.
- Test process local không thay diễn tập Linux/VPS/rootless/CPU-RAM thực tế; cần Phát xác nhận footprint/health wiring trước deploy.

Tài liệu kết quả verification/CP2 phải ghi đúng lệnh/count/revision và lỗi đã sửa; không dùng các giới hạn trên để tự đánh dấu toàn bộ tuần3 done.


## Bổ sung tuần 4 Part 3 — vòng đời webhook (08/11/2026)

Phần này dùng lại endpoint `POST /v1/integrations/google-calendar/webhook`, lịch công việc Mongo và consumer chung. Không thêm env, schema, dependency hoặc đổi deadline của nhóm. Chưa deploy/đăng ký watch thật trong lượt này.

Phản hồi `events.watch` phải có `resourceId` là chuỗi hữu hạn không chứa ký tự điều khiển, thời hạn Unix milliseconds nguyên còn hiệu lực và biểu diễn được bằng Date. Thời điểm gia hạn dựa expiration thực tế; thời hạn ngắn không đặt lịch gia hạn sau khi kênh hết hạn. Pending binding vẫn được lưu trước gọi Google để nhận `sync` đến sớm.

Tạo/bind kênh và cập nhật `watchDueAt` kiểm lại owner/generation/calendar/status, cùng lease nếu được worker giữ. Worker kiểm singleton/job lease trước ghi nhận và chỉ hoàn tất watch job sau transaction kiểm cả connection/job. Kết nối đã đổi/ngắt hoặc lease mất trong lúc chờ không được ghi thành gia hạn thành công. Webhook nhận vào kiểm lại active/expiration và binding trong transaction, không dựa việc Mongo TTL đã xóa bản ghi hay chưa.

Giữ kênh cũ tới khi kênh mới bind thành công; `channels/stop` lỗi có thể để hai kênh chồng lấp tới hết hạn. Không xóa event, không dùng message number làm cursor. Mất credentials/lease sau Google nhận watch vẫn có thể để kênh remote tồn tại tới expiration; không hứa cleanup tức thì hoặc dùng credentials của kết nối mới để dọn kênh cũ. Các hint từ kênh không còn hợp lệ không được coi là dữ liệu sự kiện.

Chạy lại: `npm run api:build`, `node scripts/dev/backend-tests.mjs` (Mongo replica set/Redis test cô lập), `npm run rules:check`, `npm run dev:check`, `node --test apps/worker/tests/*.spec.mjs`. Ca Google được kiểm soát ở transport boundary, các service/DB/queue/limiter thật; không dùng kết quả test này thay nghiệm thu provider/VPS.

Sau khi có quyết định deploy riêng: xác nhận API/worker cùng revision, HTTPS webhook đúng route và config đang nạp; tài khoản thử liên kết lịch, tạo/sửa/xóa dữ liệu mẫu **sau khi được phép**, kiểm app refetch theo múi giờ đang chọn, duplicate/missed-hint và renew theo thời hạn thật. Thiết bị dùng observer của Android, không đi qua webhook Google trực tiếp. Không bật flag hoặc thay cấu hình VPS trong lượt Part3 này.

Kết quả local Part3: backend build đạt; toàn bộ backend 23 suites/389 tests đạt trước hai ca race cuối; sau bổ sung hai ca đó, Calendar chạy lại 90/90 đạt. Worker supervisor 3 tests; rules 3 tests/static; dev tooling 24 tests; mobile regression 36 logic +106 UI đạt. Hai ca race dùng DB thật xác nhận kênh hết hạn/vô hiệu hóa sau auth read vẫn bị từ chối trong transaction. Chưa ép DB/Redis thật outage trong lượt Part3; có chạy regression outbox/410/pagination và dirty-hint. UI regression có cảnh báo act từ timer Paper có sẵn; không sửa UI để che cảnh báo.

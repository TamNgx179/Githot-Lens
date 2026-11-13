# Bàn giao tích hợp tuần 2 của Tâm

Phạm vi: nối các module hiện có tại composition root; không viết lại UI Chat/Tài liệu của Thanh, thuật toán/provider AI/RAG hoặc quy trình deploy của Phát. Base `68fcdf7`; nhánh `feat/tam-feature-integration`. Chưa phát hành production và chưa chạy thử bằng nội dung riêng tư.

## Đã nối

| Luồng | Điểm nối của Tâm | Chủ module giữ nguyên |
| --- | --- | --- |
| Chat local → xác nhận gửi → SSE | FeatureRuntimeProvider, use-feature-integration, FeatureIntegrationModule | Thanh: ChatScreen/ChatService/transport; Phát: AiGateway/provider/budget |
| PDF/ảnh → OCR local, đọc trạng thái máy | native-feature-tools gắn picker, DocumentImportController, device reader vào DocumentsScreen | Thanh: UI, OCR/PDF/native, device policy |
| Trang đã kiểm → job cloud | createTextJobUploader + một CloudJobRuntime dùng chung với CloudJobsPanel | Thanh: CloudSubmitPanel xem đúng nội dung trước khi gửi |
| Trang được duyệt → RagChunks → shared worker → typed result | RagIndexClient adapter, bounded JSON intake, đăng ký handler trong worker hiện có | Thanh: chunking/RagIndexService; Phát: createRagIndexHandler/Mongo index |
| Hỏi đáp theo tài liệu, mở nguồn | version-bound selection và citation callback tới đúng trang | Thanh: ChatScreen/DocumentsScreen; Phát: retriever |
| Chat đề xuất sự kiện → form lịch | CalendarAction → bản nháp có thể sửa, không ghi sự kiện trước xác nhận | Tâm: CalendarScreen/adapters |
| Xóa tài khoản | transaction fence document jobs + xóa rag_indexes của đúng owner | Các module auth/provider không đổi thuật toán |

Thanh **đã có UI** Chat và Tài liệu trong source: ChatScreen có lịch sử, hàng đợi local, trạng thái đang trả lời, citation/tool proposal; DocumentsScreen có nhập chữ, sửa trang, import tệp, RAG/cloud review khi root cung cấp adapter. Không đánh đồng “đã có UI” với “UI thiết kế hoàn thiện” hay “mọi tính năng cloud đã sẵn sàng”. Phát chủ yếu làm backend/provider/RAG/deploy, không phải người viết hai màn hình này.

## Cấu hình và giới hạn

Đọc tên biến trong `apps/backend/.env.example`; giá trị thật ở ngoài Git. Không gửi private key, auth.json, API key hoặc nội dung .env vào nhóm/chat/commit.

- `LENS_CHAT_ENABLED=false` mặc định: Auth/Calendar/local vẫn khởi động khi chưa có AI credentials. Bật mới mount endpoint `/v1/chat/stream` và khởi tạo AiModule.
- `LENS_RAG_INDEX_ENABLED=false` mặc định: muốn bật phải cấu hình embedding hợp lệ ở **cả API và worker**; worker chỉ đăng ký `rag.index` vào consumer singleton hiện có. Không tạo queue/worker thứ hai.
- `LENS_RAG_ANSWERING_ENABLED=false`: giữ tắt cho đến khi Phát chứng minh câu hỏi không liên quan trả insufficient_sources. Bằng chứng tuần 3 hiện có ghi nhận ngưỡng relevance chưa đạt yêu cầu; Tâm không tự đổi thuật toán/ngưỡng.
- `CHAT_PRIVATE_DATA_PROVIDERS=`: mặc định từ chối private chat. Đồng ý gửi không thay thế điều kiện provider/terms. Khi provider chỉ đủ điều kiện demo, người dùng phải xác nhận toàn bộ câu hỏi/lịch sử là dữ liệu công khai/giả lập. RAG hiện chỉ demo, không dùng tài liệu riêng tư.
- `/v1/integrations/features` yêu cầu access token; không trả secret. Capability là cấu hình/điều kiện của API, **không phải heartbeat worker**. API có thể nhận job trong khi worker chưa online.
- Gửi cloud cần xem lại đúng text và xác nhận; chỉ `text/plain`, 50.000 ký tự, 2 MiB UTF-8, 5 lượt tệp/ngày và 1 job pending/owner. Không tự tải ảnh/PDF gốc lên cloud.
- RAG: một JSON batch/job, tối đa 100 chunk, 4.000 ký tự/chunk, tổng 50.000 ký tự nguồn, envelope ≤2 MiB. Server kiểm UTF-8/bytes/hash, JSON/chunk checksum/owner trước khi chạy handler. `rag-demo-v1` là phiên bản disclosure, không phải quyền truy cập hay bằng chứng nội dung thực sự công khai.
- `waiting_handler` nghĩa là đã nhận và chờ tối đa 24h, không phải đã xử lý thành công. `document.process` vẫn chưa có processor thật; không cài handler giả để biến text thành kết quả thành công.
- Result v1 hỗ trợ `extracted-text` và `rag-index`; checksum của RAG là SHA-256 của object chuẩn hóa theo thứ tự `kind,documentId,version,chunkCount,embeddingModel,dimensions,expiresAt,reused`.
- Không tự retry thao tác ghi sau 401/mất mạng. Chỉ token getter được phép refresh phiên. Request ID/manifest được lưu trước khi gửi; thử lại cùng payload tra request cũ trước, cập nhật cùng danh sách trạng thái.
- Tắt app/logout không đồng nghĩa server xóa dữ liệu. Xóa job/index phải đợi receipt của server; đang chạy thì có thể báo cleanup pending. Input/index tạm có thời hạn; account deletion fence job và xóa index owner trong transaction, sweep tiếp tục cleanup nếu có writer đang dừng.

## Cách chạy và kiểm tra

1. Dùng Node theo package.json, Docker Desktop đang chạy. Cài dependencies bằng `npm install` nếu thiếu; không reset volume.
2. `npm run api:build`, `npm run api:test`: runner tạo Redis riêng + Mongo replica set test, không dùng DB người dùng.
3. `npm run mobile:check`, `npm run rules:check`, `npm run dev:check`.
4. Local stack hiện có: rebuild backend/worker với đúng compose override đã dùng trước đó; không in resolved compose/env, không `down -v`.
5. Android Studio mở `apps/mobile/android`, bật launch emulator trong Running Devices; mở Lens Lite API 36 từ panel này, không tạo máy mới/Wipe Data.
6. `npm run mobile:start`; native mới cần `npm run android --workspace @githot-lens/mobile -- --no-bundler --device Lens_Lite_API_36`. Reload JS không đủ để thêm module native/network.
7. Mở Chat: lưu câu hỏi local, xác nhận chưa gửi. Nếu chưa cấu hình provider thì nhận thông báo chưa khả dụng. Khi cấu hình đúng, xem disclosure rồi mới đồng ý gửi dữ liệu mẫu.
8. Mở Tài liệu: nhập chữ local; chọn tệp PDF/ảnh công khai để kiểm OCR tuần tự; sensor không có phải hiện unknown. Kiểm pin/nhiệt/bộ nhớ/mạng trên thiết bị thật riêng, không dùng số máy ảo để kết luận benchmark.
9. Chọn trang → xem nội dung → đồng ý gửi cloud → theo dõi waiting_handler. Chỉ bật RAG demo khi đủ cấu hình, kiểm typed receipt/index readiness. Hỏi đáp vẫn phải bị từ chối khi quality gate tắt; không fallback sang chat thường.
10. Tool proposal chỉ mở form lịch, sửa tiêu đề/ngày/giờ/lịch đích và tự xác nhận. Không test ghi Google Calendar thật nếu chưa có yêu cầu/dữ liệu thử được duyệt.
11. Kiểm đổi phiên, background/cancel, mất phản hồi create rồi thử lại, nguồn đổi version, xóa job/index, xóa tài khoản thử. Không dùng dữ liệu/tài khoản thật cho test phá hủy.

## Phần nhóm cần tiếp tục

- Phát: cấu hình provider/terms/budget, xác nhận worker trên môi trường đích; hiệu chỉnh và chứng minh relevance/insufficient-sources trước bật RAG answering. Tài liệu/script deploy hiện có không đồng nghĩa feature mới đã deploy.
- Thanh: nghiệm thu UI/UX của chính Chat/Documents và các trạng thái error/empty/streaming; kiểm OCR/PDF/sensor trên thiết bị thật. Adapter Tâm đã có để Thanh không phải chờ một khung nối rỗng.
- Tâm: giữ trách nhiệm vận hành intake/shared worker, contract/cleanup và luồng Calendar; phối hợp kiểm thử end-to-end thật sau khi các điều kiện provider/quality được duyệt.
- Nam: Help/policy và tích hợp Help theo phân công hiện có; không tự thay logic cấp quyền/consent của module khác.

## Kết quả phiên triển khai

Kiểm tra ngày 23/10/2026 trên base `68fcdf7` + working diff của nhánh này (không phải clean-release build):

| Lệnh | Kết quả thực chạy |
| --- | --- |
| `npm run api:build && npm run api:test` | Exit 0; 18 suite, 294 test; Mongo replica set và Redis test riêng. Lần cuối 14:48:47–14:51:13 GMT+7; có negative test không publish kết quả gắn nhầm tài liệu |
| `npm run mobile:check` | Exit 0; typecheck; 64 suite logic/629 test và 14 suite UI/258 test. Lần cuối 14:44:15–14:46:04 GMT+7 |
| `npm run rules:check && npm run dev:check` | Exit 0; 3 test policy + static rules PASS, 3 test dev PASS. Không phải store approval |
| Rebuild compose local backend/worker bằng override hiện có | Exit 0; API/worker/Mongo/Redis healthy; readiness HTTP 200. Giữ nguyên volume/dữ liệu; không deploy VPS |
| Build/cài Android dev client | Lần đầu APK đã cài nhưng auto-open exit 1 do Android user `RUNNING_LOCKED`. Sau khi người dùng mở khóa, chạy lại cùng lệnh exit 0; Gradle 33s, 487 task (13 executed, 474 up-to-date), mở đúng máy ảo nhúng |
| Quan sát Android Studio Running Devices | Thấy Chat thật, Tài liệu thật, nút Chọn tệp mở picker Android. Hủy picker, không chọn/đọc/upload tệp người dùng; không tạo/sửa lịch |
| `git diff --check` | Exit 0. Diff chỉ Tâm composition/jobs/Calendar/cleanup, tests và docs/template, không sửa feature implementation của Thanh/Phát |

Metro và máy ảo được để chạy để chủ dự án xem. Container test đã được runner tự dọn; stack local trước đó được giữ và cập nhật. Cảnh báo Gradle deprecated APIs/Expo patch update và npm báo 1 moderate vulnerability trong dependency tree của Docker build vẫn được ghi nhận; không tự nâng phiên bản hoặc chạy audit fix ngoài phạm vi.

Live AI/VPS, Google writes, benchmark thiết bị thật và bài kiểm định relevance của Phát chưa nằm trong bằng chứng này. Chưa có project e2e/device automation hoàn chỉnh. Không gọi phần này là production-ready hoặc đã triển khai tính năng mới lên VPS. Trạng thái xuất bản nhánh sẽ được xác nhận riêng sau CP2; tài liệu không khẳng định đã commit/push/merge.

## Bổ sung Tâm tuần 4 — Part 4 Auth/Profile (08/11/2026)

STORE-RULES: reviewed. Nền `c0f0e69`, nhánh `week4-tam`. Chỉ nối vòng đời xóa tài khoản; giữ các phần tuần 4 trước đó. Chưa xuất bản/deploy bản bổ sung này.

Trước đây root `authApi.deleteAccount` tự đăng xuất và dọn local ngay trong callback `SessionManager.authorized`. Vì đăng xuất đổi mã phiên, bộ kiểm tra phiên coi chính phản hồi thành công là `SESSION_CHANGED`, làm mất thông báo xác nhận. API giờ chỉ làm request; root `accountActions` điều phối chung cho Profile và đường Auth dự phòng: nhận `{ok:true}` → thông báo một lần → vô hiệu phiên → dọn dữ liệu đúng chủ sở hữu. Không nới kiểm tra phiên hay chính sách backend, không thêm Google consent/scopes.

Lỗi mạng/phản hồi không xác nhận không được coi là đã xóa, không dọn local và không tự gửi lại DELETE. Cơ chế refresh đúng một lần sau 401 hiện có được giữ. Hai thao tác đồng thời dùng chung khóa. Phản hồi hoặc lỗi đến sau khi đổi tài khoản/mã phiên không được đăng xuất phiên mới hay hiện thông báo cũ. Server đã xác nhận nhưng SecureStore/SQLite lỗi thì hiển thị thông tin dọn local chưa hoàn tất, không báo thành xóa trên server thất bại.

Dọn local dùng hàng đợi ghi và journal sẵn có của `LocalFeatureRuntime`, chỉ xóa documents/chat/cloud references của owner đã xác nhận; giữ owner khác, tùy chọn cài đặt và sự kiện lịch trên máy. Journal đã ghi được sẽ được xử lý khi runtime khởi tạo lại. Nếu ghi journal thất bại thì chưa có bảo đảm tự khôi phục. Nếu cùng owner đăng nhập bằng phiên mới trong lúc chờ phản hồi cũ, hoãn dọn để tránh xóa dữ liệu của phiên mới; chưa có marker bền mới cho nhánh này. Mất phản hồi mạng cũng không chứng minh server chưa xóa. Đây là các giới hạn cần lưu ý khi hỗ trợ người dùng.

Kiểm tra cục bộ: `npm run mobile:check` đạt TypeScript, 77 suites logic/746 tests và 24 suites UI/310 tests; sau ba ca biên cuối, TypeScript và 7 suites logic liên quan/55 tests chạy lại đạt. Có test actual root module, SessionManager và HTTP client với biên mạng giả; SQLite thật trong bộ nhớ; UI Auth/Profile/FeedbackProvider được render, xác nhận bằng nút/text. Các ca gồm đổi phiên khi phản hồi đến muộn, chống bấm trùng, proof mật khẩu, EN/VN, thông báo còn sau khi đóng Profile, lỗi SecureStore, journal/SQLite và khôi phục runtime. Không xóa tài khoản của người dùng trên máy ảo.

`npm run api:build`, backend 23 suites/391 tests với Mongo replica set và Redis kiểm thử cô lập, dev scripts 24 tests, policy 3 tests và static rules đều đạt. Không sửa backend, module AI/OCR của Thanh/Phát, env, schema, deadline hoặc CI/deploy. Thay đổi chỉ TypeScript nên không yêu cầu build native mới; kiểm thử trên đây không phải nghiệm thu xóa tài khoản thật hoặc provider/VPS.

## Chốt kiểm tra tuần 4 — Part 5 (08/11/2026)

Đối chiếu nhánh `week4-tam` tại `51d4d06` với phân công tuần 4: Part 5 là tổng hợp nghiệm thu và bàn giao các phần đã ghép, không thêm một tính năng ngoài phân công. Không sửa deadline hay tự đánh dấu các gate phát hành của nhóm là đạt.

| Luồng | Bằng chứng hiện có | Phần cần nghiệm thu tiếp |
| --- | --- | --- |
| Cloud consent, admission và kết quả | Test kiểm purpose, consent, mất phản hồi create, request ID bền, checksum và trạng thái thật; UI không coi waiting/failure là thành công | API/worker/mobile cùng contract; gửi tài liệu mẫu có đồng ý, đóng/mở app rồi lấy kết quả thật |
| Bản nháp → Calendar | Test kiểm lại nguồn/version, result hết hạn và bước chọn lịch/xác nhận; không tự lưu khi mở kết quả | Sửa tiêu đề/giờ/múi giờ/lịch đích rồi xác nhận một lần trên môi trường đã deploy |
| Calendar sync | Backend có test mất/trùng webhook, 410 rebuild, renew/reconcile và fencing; mobile có test nguồn thiết bị và timezone | Thay đổi/xóa sự kiện mẫu bên Google, refetch; webhook HTTPS và renewal thật |
| Auth/Profile | Part 4 đã kiểm actual root composition, đổi phiên, lỗi SecureStore/SQLite, journal và thông báo | Không dùng tài khoản người dùng để thử xóa; nếu nghiệm thu phá hủy cần tài khoản thử riêng |

Giữ kết quả test đã chạy trong Part 4, không chạy lại toàn bộ chỉ để tăng số lượt: mobile 746 logic/310 UI; sau ba ca biên cuối, TypeScript và 55 tests liên quan đạt; backend 391, dev 24, policy 3/static đạt. Chạy thêm `node --test apps/worker/tests/*.spec.mjs`: 3/3 đạt, gồm process treo/exit và drain có giới hạn. Đây là bằng chứng từng lớp với biên provider được kiểm soát, chưa phải một phiên Android → VPS → provider thật xuyên suốt.

Kiểm tra bổ sung gặp hai giới hạn môi trường local: `npm run admin:check` dừng ở TS2688 vì chưa cài `vite/client` (Vite/Vitest có khai báo nhưng không resolve được); tests/build Admin chưa chạy. `node --test scripts/deploy/tests/*.spec.mjs` đạt 21, lỗi 3 ca shell vì WSL không có `/bin/bash`; chưa kết luận CI Linux hoặc code deploy bị lỗi. Không sửa code/lockfile của Phát để né các kiểm tra này.

Máy ảo hiện có trong Android Studio đã mở được Chat, Tài liệu/cloud, Hồ sơ và Lịch; giữ nguyên phiên/dữ liệu. Panel cloud hiện báo chưa kiểm tra/xác nhận được khả năng xử lý và hiển thị trạng thái job cũ trung thực. Lịch mở được không đồng nghĩa đã chứng minh đồng bộ thành công hoặc đã có sự kiện. Không gửi AI mới, tạo/xóa sự kiện hoặc xóa tài khoản trong lượt kiểm tra này.

Chưa tạo AAB phát hành: `apps/mobile/android/app/build.gradle` vẫn dùng `signingConfigs.debug` cho release, `versionCode` hiện là 1; workflow Verify hiện kiểm source và backend image, chưa có bằng chứng build AAB ký phát hành. Giữ nguyên khóa/cấu hình ký và `release-readiness.json`; không coi APK debug là bản store. Bản này chỉ cần cập nhật JS cho các sửa Auth/Profile, không build APK/AAB lớn thêm khi chưa cần.

Thứ tự nghiệm thu tiếp: merge các phần đã được duyệt trên `week4-tam` khi chủ dự án cho phép → đợi CI/deploy API và worker cùng SHA → cập nhật mobile → kiểm capabilities đúng purpose → dùng một tài liệu công khai để chạy consent → job → đóng/mở app → xem/sửa bản nháp → xác nhận lịch → kiểm thay đổi từ Google. Ghi riêng SHA, môi trường và kết quả thực tế; không đánh dấu E2E đạt nếu chỉ có test fixture hoặc readiness API. Phần Admin/deploy shell cần môi trường dependency/Linux phù hợp; ký AAB và gate store là bước riêng.

## Kiểm tra trước merge (09/11/2026)

- Git mô phỏng ghép `week4-tam` (`51d4d06`) với `origin/main` (`3ef332e`) thành công, không có xung đột. Phần mới từ main gồm bản sửa mount thư mục xác thực Codex vào worker và kiểm tra preflight đi kèm. Xác nhận lại worker sau khi deploy bản kết hợp vì Git chỉ kiểm tra khả năng ghép source.
- Build thử AAB local trên `51d4d06` đạt. Gradle chạy `:app:bundleRelease -PreactNativeArchitectures=arm64-v8a` với init script local để bỏ cấu hình ký release và dùng thư mục CMake ngắn cho Google Sign-In. Lượt đầu thiếu dependency trong cache. Sau khi tải dependency, Ninja bị lặp tạo lại `build.ninja`. Lượt dùng thư mục ngắn đạt trong 2 phút 16 giây, gồm release lint. Không cần sửa Gradle của dự án để chạy lượt thử.
- Artifact ở `apps/mobile/android/app/build/outputs/bundle/release/app-release.aab`, 34.452.211 byte, SHA-256 `e3e1a1cc92339435542cc74c906b0a4621f3eec04a48c48374eeef1192d471e7`. Kiểm tra ZIP, manifest và thư viện ARM64 đạt. AAB chưa ký và lượt build dùng cấu hình public để kiểm đóng gói, chưa kiểm Google Sign-In trên binary. Pipeline hiện có kiểm tra source, topology và build image backend. Bước xuất artifact Android từ pipeline của Phát vẫn còn. Ký phát hành thuộc mốc ký app của kế hoạch.
- Nghiệm thu sau deploy dùng tài liệu mẫu công khai. Xác nhận cloud trả đúng kết quả khi mở lại app, bản nháp chỉ lưu khi người dùng xác nhận, và sự kiện mẫu do Google thay đổi hoặc xóa được đồng bộ về Lens.

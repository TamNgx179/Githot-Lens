# Quy định đóng góp và MR/PR

Tất cả người đóng góp phải đọc tài liệu này và [mẫu MR](docs/mr-template.md) **trước khi bắt đầu**, rồi đọc [spec](docs/product-spec.md), [architecture](docs/architecture.md), [DB](docs/database-design.md) và [phân công](docs/implementation-plan.md). Thay đổi admin/deploy phải đọc [admin](docs/product-spec.md#platform-admin-va-feature-flag) và [rollback](docs/product-spec.md#cd-va-rollback-tren-vps).

Repo dùng GitHub nên tên chính thức là Pull Request (PR); nhóm gọi MR thì vẫn dùng cùng template. Không thêm template GitLab không được dùng. CI/ruleset chưa triển khai; quy định dưới đây là bắt buộc trong nhóm, chưa được cưỡng chế kỹ thuật trên GitHub.

## Trước khi sửa

- Làm trên branch tính năng, một phạm vi rõ. Không push trực tiếp main, force push hoặc sửa file thuộc người khác nếu chưa thống nhất chủ sở hữu.
- Chốt contract trước tích hợp; không copy schema/adapter hoặc thay kiến trúc/DB/queue âm thầm.
- Không đọc/commit secret, .env thật, khóa ký, credentials; dùng example và dữ liệu tổng hợp.
- Không bypass owner/auth/consent/native confirmation/TTL bằng flag. Không consumer BullMQ trong API process.
- Mọi câu nói đã test/deploy phải có bằng chứng; mock không chứng minh device, transaction, worker restart hoặc CD rollback thật.

## Khi mở MR/PR

**Mọi thay đổi code, cấu hình hoặc docs đều bắt buộc tạo MR/PR từ branch riêng, điền đủ [mẫu MR](docs/mr-template.md), có ít nhất một người khác review rồi mới merge vào main.** Không push trực tiếp main, không bỏ qua mẫu vì thay đổi nhỏ. Áp dụng cho mọi thành viên; docs-only cũng phải ghi bằng chứng kiểm tài liệu và cách kiểm lại.

Điền đủ mục template, issue/phạm vi/chủ sở hữu, thay đổi API/DB/flags, ca thành công/lỗi và fallback, lệnh thực tế cùng kết quả, bằng chứng đã lọc dữ liệu và rollback. Không áp dụng thì ghi N/A kèm lý do, không bỏ trống hoặc đánh dấu test đã chạy khi chưa có command. Thay đổi docs-only ghi rõ không chạy app tests và kiểm link/diagram/whitespace.

Ít nhất một thành viên kỹ thuật khác review; thay đổi contract chung cần review chủ sở hữu liên quan. Comment quan trọng phải xử lý; thay đổi sau review cần review lại. Không squash/merge nếu còn failing checks, thiếu bằng chứng hoặc rủi ro chưa có hướng xử lý. Template không phải bằng chứng người viết thực sự đã đọc; reviewer kiểm hiểu contract qua nội dung và diff.

## Cổng cưỡng chế cần triển khai khi scaffold

1. Workflow kiểm PR description có đủ bốn heading What changed / Why / Verification evidence / How to re-test, nội dung không trống, không placeholder hoặc comment hướng dẫn chưa thay; phần N/A phải có lý do. Dùng job tên riêng, không chạy code không tin cậy với secret. Yêu cầu đọc docs do reviewer kiểm, không thêm heading/checklist bắt buộc vào mẫu.
2. Required checks cho tests/contracts/build và kiểm template; review ít nhất 1 người, stale approval khi code đổi, giải quyết conversation.
3. Branch protection/ruleset áp dụng main, cấm bypass/direct push theo quyền hỗ trợ gói GitHub; quyền tài khoản/plan cần kiểm trước bật.
4. CI/CD production chỉ sau gate và người có quyền duyệt; fork PR không có deploy secret. Quyền cấu hình GitHub/registry/VPS cần chủ repo cho phép riêng, không tự cấu hình remote từ việc viết docs.

Đã có scaffold/lệnh verify; CI gate vẫn cần triển khai, không tạo kết quả pipeline giả. Chủ hạ tầng Phát triển khai gate với scaffold; Tâm/Thanh cung cấp test/check contract của phần mình. Nếu plan repo không hỗ trợ required protection, giữ quy trình review thủ công có bằng chứng và ghi rõ chưa enforce, không tuyên bố template tự chặn merge.

Nguồn: [GitHub PR template](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/creating-a-pull-request-template-for-your-repository), [protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

Mẫu bắt buộc ở [docs/mr-template.md](docs/mr-template.md) giữ đúng bản nhóm cung cấp, gồm What changed / Why / Verification evidence / How to re-test. Không có mục When hoặc các heading bổ sung. User yêu cầu bỏ file pull_request_template; GitHub không còn tự điền mẫu. Copy nội dung MR vào PR description và xóa từng comment hướng dẫn khi điền. Ví dụ `pnpm verify:backend` trong mẫu là ví dụ nguyên bản, không phải lệnh của project; dùng lệnh thực tế trong package.json/context và ghi kết quả thật.

Comment đầu mẫu mô tả cơ chế validator của bản được cung cấp. Hiện chưa có `scripts/git/validate-mr-description.sh` trong harness local và chưa triển khai CI validator cho project; mẫu chưa tự chặn merge. Reviewer kiểm thủ công cho đến khi gate được triển khai và kiểm chứng. Không tạo file GitLab để giả đang dùng GitLab.

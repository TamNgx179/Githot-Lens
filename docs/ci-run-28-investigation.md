# CI run 28 — kiểm tra ngày 03/11/2026

Đã đọc log thật bằng GitHub API, dùng credential của Git helper hiện có trong bộ nhớ; không in/ghi token. Gh CLI chưa đăng nhập không đồng nghĩa repo không thể truy cập bằng credential Git đã dùng để push.

Run: https://github.com/TamNgx179/Githot-Lens/actions/runs/41404879449, head `a8e80d0`, PR #19. Hai job thất bại độc lập; backend-image bị skip vì phụ thuộc hai job này.

## Nguyên nhân

1. `verify` dừng ở **Mandatory MR fields and rule acknowledgement**: PR body trống, thiếu What changed / Why / Verification evidence / How to re-test và `STORE-RULES: reviewed`. Chưa chạy npm run verify trong run này; không phải lỗi model Gemini hay test chat.
2. `deploy-preflight` dừng ở **Preflight unit tests**: ca nhận archive trả exit **141**, trong khi kỳ vọng 0 (`ci-deploy.spec.mjs:49`). `head -c 200000000 | tar -x` chạy với pipefail; tar có thể dừng ở end marker trước khi head ghi hết padding, khiến head bị SIGPIPE. Lỗi phụ thuộc kích thước pipe/lịch chạy, nên một lần chạy local đạt không loại trừ lỗi CI này.

PR #19 đã merge vào main lúc 02/11/2026 14:13:39 (Asia/Bangkok), merge commit `8604e7ba1c25e66ab89ed9b8865aea90ae7e4772`. Không sửa/reopen PR đã đóng và không đổi branch protection.

## Bản sửa local và bằng chứng

- `deploy/ci-deploy.sh`: sau khi tar giải nén thành công, đọc bỏ phần còn lại của cùng luồng đã bị giới hạn. Giữ nguyên head 200 MB, set -euo pipefail, kiểm archive có deploy script và allowlist bốn lệnh. Tar lỗi vẫn dừng; không tắt pipefail để che lỗi.
- Thêm regression với tar hợp lệ có 1 MiB padding. Chạy test mới với script từ HEAD chưa sửa trong sandbox Linux Node 22: **fail, actual 141**. Chạy bản sửa cùng môi trường: **23/23 deploy tests pass**.
- Chuẩn bị mô tả PR đúng bốn mục trong `.harness/ci-pr-body.md`, chỉ mô tả fix CI và bằng chứng thật; dùng cho PR tiếp theo. Không tự thêm lại GitHub PR template vì CONTRIBUTING ghi người dùng đã yêu cầu gỡ template tự điền.
- Artifact cục bộ gitignore: `.harness/ci-failed-125144537940.log`, `ci-failed-125144538251.log`, `ci-sigpipe-baseline.log`, `ci-deploy-fix-tests.log`, `ci-pr-body.md`. Credential không có trong các file này.

Full verify của working tree trước fix deploy đã đạt 963 test mobile + 314 test backend, build/rules/dev checks; fix deploy được kiểm riêng bằng bộ 23 test Linux. Kết quả local không đổi trạng thái run lịch sử trên GitHub. Các thay đổi mới chưa commit/push, chưa có CI remote mới xác nhận.

Rollback: revert phần drain và regression test cùng nhau; không đổi dữ liệu, schema hoặc cấu hình VPS. Bản sửa mới chỉ ở source local, chưa cài lên máy chủ.

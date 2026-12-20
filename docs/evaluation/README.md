# Đánh giá offline

Manifest [cases.json](cases.json) có 10 kịch bản tổng hợp, **không phải 10 ca đã chạy**. [CSV mẫu](observations-template.csv) cố ý chỉ có header. Không đóng gói tài liệu cá nhân hoặc kết quả giả.

```sh
npm run evaluation:test
npm run evaluation:run -- docs/evaluation/cases.json docs/evaluation/observations-template.csv
```

Lệnh thứ hai phải trả `observations: 0`, `complete: false`, số đo `null`. Công cụ chỉ đọc file, không gọi AI, DB, mạng, thiết bị hay đo tự động.

## Định dạng

Manifest JSON: `schemaVersion: 1`, `dataClass: synthetic|public`, `cases` từ 1 đến 10.000 mục. Mỗi mục gồm `id`, `scenario`, `input`, `expected`, `sourcePage` (số trang từ 1 hoặc null). ID duy nhất, chỉ chữ/số/gạch nối/gạch dưới, tối đa 64 ký tự.

Kết quả JSON là mảng quan sát; hoặc CSV UTF-8 theo header mẫu. Mỗi quan sát có `caseId` trong manifest, `runId`, `status` là `passed`, `failed` hoặc `blocked`. Cặp case/run không được trùng. Các trường số đo **tùy chọn**, chỉ ghi nếu thật sự đo:

| Trường | Đơn vị |
| --- | --- |
| durationMs | mili giây, không âm |
| peakMemoryMb | megabyte, không âm |
| bytesTransferred | byte nguyên an toàn, không âm |
| batteryPercent | phần trăm pin tiêu thụ trong ca, từ 0 đến 100 |

Không dùng 0 thay cho chưa đo. Bỏ trống ô CSV hoặc bỏ field JSON. Tệp tối đa 5 MiB; tối đa 100.000 quan sát. CSV hỗ trợ BOM, CRLF, quote/escaped quote; header lạ/sai đơn vị/giá trị không hợp lệ bị từ chối.

## Đọc kết quả

Output **schemaVersion 2** dùng ID thay thế `case-00001`, `case-00002` theo **thứ tự ca trong manifest**. Không xuất ID gốc, run ID, input, kỳ vọng, prompt hoặc ghi chú. Đối chiếu ca bằng vị trí trong manifest ở máy người chạy, không đính kèm bảng ánh xạ có thông tin cá nhân vào báo cáo công khai. Alias chỉ ổn định khi giữ nguyên thứ tự manifest; ghi revision bộ ca riêng khi so sánh các lượt chạy. Đầu vào manifest vẫn là schemaVersion 1; công cụ đọc báo cáo phiên bản 1 cần cập nhật cách đối chiếu ID, không join ID đầu ra trực tiếp với ID gốc.

Mean và nearest-rank p50/p95 tính riêng trên số đo thực sự có; `samples` cho biết mẫu số. `complete` chỉ có nghĩa mọi ca có quan sát, không có nghĩa đã đạt. `allObservedPassed` không thay kiểm tra complete hoặc nghiệm thu store. stdout chỉ có JSON kết quả khi thành công; stderr khi lỗi chỉ dùng thông báo cố định, không phản chiếu dữ liệu JSON/CSV hay đường dẫn tệp.

Đây là giảm dữ liệu xuất, **không phải chứng nhận ẩn danh**: số đo, nhóm chỉ có một quan sát hoặc manifest đi kèm vẫn có thể giúp nhận diện người. Chỉ cung cấp số đo thử nghiệm tổng hợp/công khai; không nhét số điện thoại, tài khoản hoặc bí mật vào trường số đo. `dataClass` là khai báo của người chạy, không phải bộ phát hiện PII.

Người chạy phải tự kiểm kỳ vọng và ghi trạng thái trung thực. Một test tự động pass không là bằng chứng notification/OAuth/provider thật. Ghi build/hash, thiết bị/API/page-size, điều kiện mạng, thời điểm và vị trí bằng chứng trong báo cáo nghiệm thu riêng đã che thông tin. CLI không tải log hoặc đọc secret.

## English

The manifest contains synthetic scenarios, not executed results. Supply JSON observations or UTF-8 CSV with explicit metric units. Omit unmeasured fields. The CLI validates inputs and aggregates only supplied observations; it never invokes providers or fabricates measurements. Output schema version 2 replaces original case IDs with ordinal aliases in manifest order; input manifests remain version 1. Errors never echo input fragments or file paths. An empty template intentionally reports incomplete coverage and null statistics. Aliasing does not certify anonymity: only use synthetic/public measurements and review reports before sharing.

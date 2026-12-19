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

Output chỉ cho phép ID ca, số lượng, trạng thái và thống kê; không xuất input, kỳ vọng, prompt, tên người dùng hay ghi chú. Mean và nearest-rank p50/p95 tính riêng trên số đo thực sự có; `samples` cho biết mẫu số. `complete` chỉ có nghĩa mọi ca có quan sát, không có nghĩa đã đạt. `allObservedPassed` không thay kiểm tra complete hoặc nghiệm thu store.

Người chạy phải tự kiểm kỳ vọng và ghi trạng thái trung thực. Một test tự động pass không là bằng chứng notification/OAuth/provider thật. Ghi build/hash, thiết bị/API/page-size, điều kiện mạng, thời điểm và vị trí bằng chứng trong báo cáo nghiệm thu riêng đã che thông tin. CLI không tải log hoặc đọc secret.

## English

The manifest contains synthetic scenarios, not executed results. Supply JSON observations or UTF-8 CSV with explicit metric units. Omit unmeasured fields. The CLI validates inputs and aggregates only supplied observations; it never invokes providers or fabricates measurements. An empty template intentionally reports incomplete coverage and null statistics. Keep account credentials, raw private documents and identifying notes out of input and output files.

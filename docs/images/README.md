# Sơ đồ kiến trúc

Mỗi sơ đồ có SVG chỉnh sửa được và PNG cùng tên. Hình vẽ từ source Lens, tham khảo khối stack, logo và cách tách sơ đồ tổng quan/luồng/triển khai của AI-SCAM / Secure Shark.

| Tệp | Nội dung |
| --- | --- |
| `system-architecture` | App Android, bot Zalo, trang quản trị, API, worker, AI, dữ liệu và dịch vụ ngoài, chia theo tầng |
| `document-ai-flow` | OCR, RAG, chat và trích lịch |
| `deployment-cicd` | GitHub Actions, GHCR, VPS, HTTPS edge/Caddy, Docker và private data |
| `sequence-ocr` | Đọc PDF, OCR, SQLite và checkpoint |
| `sequence-auth` | Đăng nhập Google, làm mới phiên và nhánh email |
| `sequence-rag-chat` | Indexing, query embedding, retrieval, LLM và SSE |
| `sequence-calendar-job` | Bản nháp, completion outbox, FCM và xác nhận ghi lịch |
| `sequence-google-calendar` | Cấp quyền, đồng bộ và webhook Google Calendar |
| `sequence-zalo-link` | Kết nối tài khoản Zalo bằng link dùng một lần |
| `sequence-zalo-calendar` | Tạo lịch qua bot Zalo có bước xác nhận |

## Logo

- React, Expo, Vite, Redis, Firebase, Google, Docker và GitHub Actions: tái sử dụng logo nhúng trong `docs/images/kien-truc-tong-quan.svg` của AI-SCAM. Dự án nguồn ghi Devicon (MIT) và Simple Icons (CC0).
- NestJS và MongoDB: SVG từ [Devicon](https://github.com/devicons/devicon), tại `icons/nestjs/nestjs-original.svg` và `icons/mongodb/mongodb-original.svg`, giấy phép MIT.
- Zalo: [Simple Icons](https://simpleicons.org/?q=zalo), giấy phép CC0.
- Logo là thương hiệu của chủ sở hữu tương ứng, dùng để nhận diện stack.

Logo nhúng bằng data URI để SVG không phụ thuộc CDN khi render. Bộ hình thay thế sơ đồ cũ; đường nối được đặt trong khoảng trống giữa các khối. Sequence dùng lifeline riêng và khoảng cách đều giữa các message.

## Đối chiếu source

| Khối / đường đi | Source |
| --- | --- |
| Mobile và native | `apps/mobile/package.json`, `apps/mobile/src/app/`, `apps/mobile/modules/` |
| API | `apps/backend/src/main.ts`, `apps/backend/src/app.module.ts` |
| Worker, handler theo cấu hình | `apps/worker/src/main.mjs`, `apps/worker/src/consumer.mjs` |
| OCR/PDF native | `apps/mobile/modules/documents/android/src/main/java/com/githotlens/documents/LensDocumentsModule.kt` |
| RAG embedding / index / retrieval | `apps/backend/src/features/rag/`, `apps/backend/src/features/ai/ai.module.ts` |
| AI gateway, quota, fallback | `apps/backend/src/features/ai/ai-gateway.service.ts` |
| Bot Zalo | `apps/backend/src/features/zalo-bot/` |
| Google Calendar | `apps/backend/src/features/calendar/` |
| FCM completion outbox | `apps/backend/src/features/notifications/job-ready-push.dispatcher.ts` |
| MongoDB, Redis, container | `compose.yaml`, `deploy/compose.prod.yaml` |
| Verify và deploy | `.github/workflows/verify.yml`, `.github/workflows/deploy.yml` |

Sơ đồ biểu diễn các đường tích hợp có trong source. Provider, feature flag và quyền Android cần cấu hình tương ứng; hình không tự chứng minh trạng thái runtime.

## Devicon license notice

```text
The MIT License (MIT)

Copyright (c) 2015 konpa

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

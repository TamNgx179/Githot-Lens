<div align="center">

# Githot Lens

**Đọc tài liệu, hỏi AI và biến thông tin thành lịch hẹn.**

[![Verify](https://github.com/TamNgx179/Githot-Lens/actions/workflows/verify.yml/badge.svg)](https://github.com/TamNgx179/Githot-Lens/actions/workflows/verify.yml)
[![Deploy](https://github.com/TamNgx179/Githot-Lens/actions/workflows/deploy.yml/badge.svg)](https://github.com/TamNgx179/Githot-Lens/actions/workflows/deploy.yml)
![Android](https://img.shields.io/badge/Android-3DDC84?logo=android&logoColor=white)
![React Native](https://img.shields.io/badge/React_Native-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?logo=nestjs&logoColor=white)

[Tính năng](#tính-năng-chính) | [Kiến trúc](#kiến-trúc) | [Chạy local](#chạy-local) | [Tài liệu](docs/README.md)

</div>

Lens là ứng dụng trợ lý AI dành cho Android. Người dùng đưa ảnh, PDF hoặc văn bản vào app, kiểm tra nội dung đã trích xuất, hỏi đáp theo tài liệu và nhờ AI đề xuất lịch. Trước khi lưu vào Google Calendar hoặc lịch trên máy, người dùng chọn nguồn và xác nhận ngày giờ.

## Tính năng chính

| Tính năng | Trải nghiệm trong app |
| --- | --- |
| **Trò chuyện với AI** | Gửi và nhận tin nhắn, đính kèm tệp, chọn tài liệu có sẵn, quản lý hội thoại và project. |
| **Đọc tài liệu trên máy** | Nhập ảnh/PDF/văn bản, OCR, kiểm tra từng trang và tiếp tục tác vụ bị gián đoạn. |
| **Hỏi đáp theo tài liệu** | Chuẩn bị các trang đã chọn, lập chỉ mục và xem trích dẫn để mở lại trang nguồn. |
| **Tài liệu thành lịch** | AI trích đề xuất từ nội dung; màn review cho kiểm tra, sửa và xác nhận trước khi lưu. |
| **Google Calendar và lịch máy** | Kết nối nguồn, tạo/sửa/xóa, lịch lặp được hỗ trợ, tìm trong ngày và cảnh báo chồng giờ. |
| **Nhắc lịch và thông báo** | Nhắc lịch Android, thông báo hoàn tất tác vụ, chuông đếm chưa đọc và inbox có trạng thái đọc. |
| **Xuất dữ liệu** | Xuất lịch ra CSV UTF-8 để mở bằng Excel hoặc nhập vào Google Sheets. |
| **Tài khoản và tùy chọn** | Email/Google sign-in, hồ sơ, quản lý phiên, xóa tài khoản, tiếng Việt/English, sáng/tối và múi giờ. |

Khi mất mạng hoặc chưa rõ kết quả ghi lịch, Lens giữ định danh yêu cầu để kiểm tra lại. Các bản sao đã lưu thành công không bị tạo lại khi phục hồi một lần lưu vào nhiều lịch. Nội dung trên máy chỉ được gửi lên luồng cloud tương ứng khi người dùng thực hiện bước gửi/xác nhận.

## Kiến trúc

![Kiến trúc Githot Lens: Android và admin, NestJS API và worker, MongoDB/Redis, dữ liệu trên máy và dịch vụ ngoài](docs/images/system-architecture.png)

Sơ đồ nối đầy đủ client, HTTPS edge, API/worker, AI/RAG, model provider, dữ liệu, Google/FCM/SMTP và VPS/CI/CD. [Bảng stack và phạm vi từng phần](docs/architecture.md#stack-và-phạm-vi-từng-phần) đối chiếu với source; các sequence bên dưới đi sâu vào từng luồng.

Backend dùng **NestJS theo module**, với API và worker là hai process riêng. MongoDB giữ dữ liệu server và outbox bền vững; Redis/BullMQ phục vụ hàng đợi, quota và lease. Worker chung xử lý Calendar, tài liệu/RAG, cleanup và gửi thông báo hoàn tất.

Trên Android, SQLite lưu dữ liệu Chat/Tài liệu; OCR/PDF và Calendar Provider chạy qua các module native. Google Calendar đi qua backend/worker; lịch máy đi qua Android. Hai nguồn không tự sao chép qua lại. AI đi qua `AiGateway` ở server để áp dụng hạn mức, timeout và cấu hình provider.

Xem [kiến trúc chi tiết](docs/architecture.md), [bản SVG sửa được](docs/images/system-architecture.svg) và [cách triển khai VPS](deploy/README.md).

### Luồng OCR, tài liệu và AI

![OCR trên Android, lập chỉ mục RAG, chat với AI và duyệt lịch trước khi ghi](docs/images/document-ai-flow.png)

OCR/PDF chạy trên thiết bị, kết quả lưu trong SQLite để xem lại. Các trang được chọn mới đi vào luồng RAG hoặc trích bản nháp lịch. Embedding và sinh câu trả lời là hai bước riêng trên server; màn duyệt lịch vẫn cần xác nhận của người dùng. [Chi tiết và source từng bước](docs/architecture.md#ocr-tài-liệu-và-ai).

### Triển khai và CI/CD

![GitHub Actions build và push GHCR, triển khai API/worker trên VPS, HTTPS edge/Caddy và dữ liệu private](docs/images/deployment-cicd.png)

GitHub Actions kiểm PR/main, build image và push GHCR; VPS kiểm candidate rồi chuyển API/worker. Sơ đồ phân biệt reverse proxy của VPS chia sẻ với chế độ Caddy riêng. Xem thêm [sequence diagrams](docs/architecture.md#sequence-diagrams) cho Auth, OCR, RAG/Chat và Calendar/FCM.

## Công nghệ sử dụng

| Phần | Stack |
| --- | --- |
| Mobile | React Native 0.86, Expo SDK 57, React 19, TypeScript, React Native Paper |
| Dữ liệu và phần cứng Android | Expo SQLite/SecureStore, OCR/PDF native, Calendar Provider, alarm và notification |
| API | NestJS, Node.js 22, Mongoose, JWT, Google native sign-in |
| Tác vụ nền | Worker riêng, BullMQ, Redis, MongoDB outbox và lease |
| AI | Adapter qua `AiGateway`; Codex cho cấu hình demo, Gemini dự phòng và embedding theo cấu hình |
| Dữ liệu server | MongoDB 7 replica set, Redis 7.4 |
| Admin web | React, Vite, TypeScript; MFA, feature flags, audit và usage |
| Dịch vụ ngoài | Google Calendar/OAuth, Firebase Cloud Messaging, SMTP |
| Triển khai và kiểm thử | Docker Compose, GitHub Actions, Jest, React Native Testing Library, Vitest, Kotlin tests |

Phiên bản cụ thể nằm trong [lockfile](package-lock.json) và manifest của từng workspace. Logo trong sơ đồ lấy từ Devicon/Simple Icons, theo cách trình bày của AI-SCAM; xem [nguồn hình](docs/images/README.md).

## Chạy local

Cần **Node.js 22.13+**, npm, Docker Desktop ở chế độ Linux containers, Android Studio, JDK và Android SDK. Dùng máy ảo có Google Play khi kiểm Google sign-in. Các module native cần development build, không chạy bằng Expo Go.

Tại thư mục gốc repo, cài dependencies và tạo cấu hình local nếu chưa có:

```powershell
npm ci
if (!(Test-Path apps/backend/.env)) { Copy-Item apps/backend/.env.example apps/backend/.env }
if (!(Test-Path apps/mobile/.env)) { Copy-Item apps/mobile/.env.example apps/mobile/.env }
```

Tự điền cấu hình trong hai file local, đặc biệt `JWT_ACCESS_SECRET` ở backend. Mẫu mobile dùng `http://10.0.2.2:3000` để máy ảo Android truy cập backend trên máy tính. Không đưa khóa hoặc thông tin đăng nhập vào Git.

```powershell
# API, MongoDB, Redis và worker chung
docker compose --profile calendar up -d --build --wait
npm run stack:status

# Build/cài ứng dụng vào máy ảo đã mở trong Android Studio
npm run mobile:android
```

API local ở `http://127.0.0.1:3000`; readiness ở `/v1/health/readiness`. Giữ Metro chạy khi dùng development build. Dừng stack bằng `npm run stack:down`; dữ liệu volume được giữ.

Google sign-in, Calendar, SMTP, AI và FCM cần cấu hình dịch vụ tương ứng. Xem [hướng dẫn local](docs/development.md) cho OAuth package/SHA-1, Firebase, native prebuild và email; [deploy/README.md](deploy/README.md) cho server. Không dùng `expo prebuild --clean` tùy tiện vì có thể thay khóa debug và làm lệch Google OAuth.

## Kiểm thử và phát hành

```powershell
npm run verify
npm run release:check
```

`verify` chạy kiểm quy tắc, typecheck, kiểm thử mobile/admin/backend và build web/API. Backend tests cần Docker; runner tự tạo Mongo replica set/Redis thử riêng. `release:check` kiểm hồ sơ bằng chứng phát hành. Kiểm thử tự động không thay nghiệm thu quyền Android, thông báo đúng giờ hoặc provider thật.

PR chạy CI và build image kiểm tra. Sau khi merge vào `main` và CI đạt, CD build image, kiểm candidate rồi chuyển backend/worker trên VPS và chạy public smoke test. Pipeline backend không tự phát hành APK/AAB lên Google Play.

Calendar Parts 1–4 đã merge trong [PR #46](https://github.com/TamNgx179/Githot-Lens/pull/46): 999 kiểm thử logic mobile, 476 kiểm thử UI và 12 ca nghiệm thu tích hợp được ghi nhận cho bản QA ngày 13/12/2026. Đây là mốc kiểm thử của revision đó. Bản QA dùng bundle hiện tại với native payload đã kiểm; lỗi build release CMake trên Windows của lượt này còn được ghi trong PR, nên không coi đó là AAB release mới.

## Tổ chức source

```text
apps/mobile/       App Android, UI, SQLite và các module native
apps/backend/      NestJS API, nghiệp vụ, schema và backend tests
apps/worker/       Supervisor và consumer chung
apps/admin/        Web quản trị
packages/          Scaffold dự kiến cho code dùng chung, hiện chưa có runtime
deploy/            Docker, cấu hình mẫu và công cụ triển khai VPS
scripts/           Chạy local, kiểm thử, chất lượng và artifact release
docs/              Đặc tả, kiến trúc, vận hành và hồ sơ nghiệm thu
```

## Tài liệu và đóng góp

- [Mục lục tài liệu](docs/README.md): bắt đầu theo nhu cầu phát triển, vận hành hoặc nghiệm thu.
- [Đặc tả sản phẩm](docs/product-spec.md) và [kiến trúc](docs/architecture.md).
- [Quyền riêng tư](docs/privacy-policy.md), [điều khoản](docs/terms-of-use.md), [dữ liệu](docs/data-inventory.md).
- [Hướng dẫn đóng góp](CONTRIBUTING.md), [quy tắc code/store](docs/store-coding-rules.md) và [mẫu PR](docs/mr-template.md).

Phạm vi hiện tại là Android. Nghiệm thu trên emulator, trạng thái deploy backend và phát hành Google Play là các mốc riêng; hồ sơ phát hành nằm trong [store-release](docs/store-release.md).

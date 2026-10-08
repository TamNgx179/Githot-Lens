# Google Sign-In native — Android

Quyết định 08/10/2026: chỉ làm Android/Google Play, không triển khai iOS/App Store. Dùng react-native-nitro-google-signin 2.3.0 + react-native-nitro-modules 0.37.1, Android Credential Manager. Không Firebase, không mở trình duyệt qua Expo WebBrowser; không xin Calendar/Gmail/Drive hoặc offline access.

## 1. Google Cloud project và consent

Tạo/chọn một Google Cloud project dùng chung cho tất cả OAuth clients. Vào Google Auth Platform, cấu hình Branding (Githot Lens, email hỗ trợ), Audience phù hợp nhóm người dùng và Data Access cho danh tính cơ bản openid/email/profile. Trong giai đoạn Testing, thêm các tài khoản nhóm thử vào Test users khi Console yêu cầu. Không thêm Google Calendar API: lịch Lens vẫn dùng lịch hệ điều hành. Không tạo hoặc cấu hình dịch vụ thay mặt chủ tài khoản.

## 2. Hai OAuth client cần tạo

| Client | Điền trong Console | Dùng ở đâu |
| --- | --- | --- |
| Web application | Name: Githot Lens Android Backend; Authorized JavaScript origins và Authorized redirect URIs để trống cho luồng native này | Web Client ID làm audience; không dùng Client Secret |
| Android | Name: Githot Lens Android Dev; Package name: com.githotlens.app; SHA-1 của đúng certificate ký bản app | Google xác nhận package + signing certificate; không điền Android Client ID vào webClientId |

Hai client cùng Google Cloud project. Web Client ID vẫn cần dù không có website: SDK dùng nó để phát hành ID token cho BE. Android client khác nhau khi dùng các certificate khác nhau; tạo thêm Android client cho từng package/SHA-1 tương ứng.

Không có URI callback Google về BE trong luồng này. githotlens://auth/action chỉ dành cho email verify/reset. Các callback Google cũ không còn được mobile gọi.

## 3. Lấy đúng SHA-1

- Build debug/local: dùng Android Studio → Gradle → signingReport của project Android đã sinh từ Expo; lấy SHA1 đúng variant. Có thể chạy gradlew.bat signingReport trong folder android sau prebuild, nhưng đừng gửi/commit keystore hoặc mật khẩu ký.
- Development build ký bằng EAS: dùng SHA-1 certificate của chính binary development build đó, không mặc định lấy debug key trên máy.
- Bản từ Google Play: Play Console → App integrity → App signing key certificate → SHA-1. Nó có thể khác Upload key certificate; phải đăng ký app-signing SHA-1 để đăng nhập được khi cài từ Play.
- Có APK và Android SDK Build Tools: apksigner verify --print-certs <đường-dẫn-APK> để xem certificate fingerprint; không cần đọc/xuất private key.

Không có APK/khóa ký/build Android thật thì chưa thể chốt SHA-1. Không tự bịa fingerprint. Sai package/SHA-1/Web Client ID thường gây DEVELOPER_ERROR hoặc hủy sau chọn account; kiểm môi trường ký trước khi kết luận người dùng hủy.

Bản debug local đã build ngày 08/10/2026, package `com.githotlens.app`, có SHA-1 từ app variant `debug` trong `signingReport`: `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25`. Đây là chứng chỉ debug của project sinh tự động, khác debug keystore của máy; dùng Android OAuth client tương ứng khi thử APK này. Không áp dụng fingerprint này cho bản Play/EAS hoặc keystore khác.

## 4. Điền cấu hình (chỉ Client ID công khai)

Mobile, theo apps/mobile/.env.example:

```env
EXPO_PUBLIC_API_URL=https://<domain-api-thật>
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<WEB_CLIENT_ID>.apps.googleusercontent.com
```

Backend, nạp vào môi trường runtime theo apps/backend/.env.example:

```env
GOOGLE_CLIENT_IDS=<cùng WEB_CLIENT_ID>.apps.googleusercontent.com
```

Client ID công khai không phải secret. Không cần GOOGLE_OAUTH_CLIENT_SECRET cho native. Để GOOGLE_OAUTH_CLIENT_ID/SECRET trống: code browser cũ chỉ để tương thích và không dùng trong mobile. POST /auth/google không có challenge đã bị khóa mặc định, không mở lại để bỏ qua nonce. Không lưu ID token/provider token trong SQLite/log/URL; access Lens chỉ memory, refresh Lens SecureStore.

Backend hiện không tự đọc file .env; file ví dụ chỉ mô tả biến cần nạp. Mobile dùng Expo EXPO_PUBLIC_ tại build/bundle. Restart Metro/build lại khi thay ID/config. Không paste secret vào chat hoặc commit env thật.

## 5. Development build, không Expo Go

Đã cài package; APK debug local build và cài được vào emulator ngày 08/10/2026 với JDK 21. Chưa xác nhận Google đăng nhập thật hoặc độ ổn định native. Build lại development client sau native dependency change; Metro reload không đủ.

Android-only + Web Client ID tường minh không cần google-services.json/Firebase. Nitro Android autolink từ package; không dùng stock Expo plugin của Nitro 2.3.0 vì nhánh không Firebase yêu cầu iosUrlScheme và chỉ cấu hình iOS. Không tạo scheme iOS giả để cho plugin chạy. Cần kiểm autolinking/Gradle/16 KB trên development build thật trước nghiệm thu. Expo app config chỉ Android và web preview; không có ios bundleIdentifier. Web preview không chạy Google native.

Các lệnh nền từ root repo: npm install, npm run mobile:start, npm run verify. Hướng dẫn build Android dùng Expo development build/EAS; không tự chạy prebuild --clean, cấp quyền cloud, ký hoặc upload từ việc hướng dẫn OAuth này.

## 6. Luồng và ca nghiệm thu

1. App xin BE challengeId + nonce (5 phút), purpose login/link/reauth.
2. SDK configure Web Client ID + nonce, offlineAccess=false, autoSelectOnSignIn=false; kiểm Play Services, presentExplicitSignIn hiện bảng chọn tài khoản.
3. App gửi ID token + challengeId HTTPS. BE atomic consume challenge, kiểm TTL/owner/session/version, xác minh SDK Google chữ ký/issuer/audience/expiry/nonce/verified email/sub.
4. Login nhận phiên Lens; link nhận ok; reauth nhận proof 2 phút một lần. SDK signOut provider cache sau thao tác, không đăng xuất tài khoản Google khỏi điện thoại. SessionManager generation chặn kết quả user cũ.

Thử: đăng nhập lần đầu/lặp lại; hai account; hủy; double tap; app đóng trong picker; thiếu GMS; thiếu/sai ID/SHA-1; token sai nonce/audience/chữ ký; replay/expiry/concurrent requests; email trùng account không tự merge; link khác owner/session; reauth Google khác subject; mất mạng sau token/challenge consume; logout trong picker; storage lỗi. Không tự retry token khi challenge đã consume; bắt đầu attempt mới. Lỗi provider không tự mở browser fallback, dùng email.

Máy không có tài khoản Google có thể hiện bước thêm account/consent do Google quản lý; không cam kết mọi máy chỉ có một popup. App vào tài khoản chỉ sau BE xác minh thành công.

## Nguồn chính thức

- [Expo Google authentication](https://docs.expo.dev/guides/google-authentication/): lựa chọn Credential Manager và development build.
- [Nitro Google Cloud setup](https://react-native-nitro-google-sign-in.github.io/docs/setup/google-cloud): Web/Android client và SHA-1.
- [Nitro usage](https://react-native-nitro-google-sign-in.github.io/docs/guide/usage): explicit picker, nonce, ID token, errors.
- [Google backend authentication](https://developers.google.com/identity/sign-in/android/backend-auth): xác minh ID token phía server.

Đã đối chiếu cả mã package 2.3.0 được cài, không suy plugin Android từ ví dụ iOS/Firebase. Unit/integration test mock Google/native là bằng chứng contract, không phải bằng chứng đăng nhập trên máy thật.

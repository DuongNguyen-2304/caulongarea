# Sports HUD AI — Ứng dụng Mobile Live Broadcast (iOS & Android)

Ứng dụng di động All-in-One phát trực tiếp **1080p 60fps** (TikTok · YouTube · Facebook), tích hợp sẵn **Bảng điểm BWF/Pickleball/Tennis**, **Vùng an toàn TikTok 9:16**, **Đồ họa Intro/Đội hình/Chạy chữ**, **Chiếu lại Slow-Mo 0.6x (Ring Buffer 14s)** và **Giám sát sức khỏe luồng Live**.

## Kiến trúc
- **UI & Lõi tính điểm (Flutter):** `lib/models/match_state.dart`, `lib/widgets/broadcast_hud_overlay.dart`, `lib/screens/studio_screen.dart`
- **Cầu nối Native (Zero-lag Hardware Encoding):**
  - **iOS (`native_bridges/ios/BroadcastPlugin.swift`):** `HaishinKit.swift` (VideoToolbox H.264/HEVC) + `AVAssetWriter` Ring Buffer 14s + Giám sát nhiệt độ máy (`ProcessInfo.thermalState`).
  - **Android (`native_bridges/android/BroadcastPlugin.kt`):** `RootEncoder` (`RtmpCamera2` + `GlInterface`) + `MediaMuxer` Ring Buffer 14s.

## Cách build file cài đặt (.APK & .IPA) KHÔNG cần máy Mac
Hệ thống đã tích hợp sẵn **GitHub Actions Cloud Build** tại `.github/workflows/build-mobile.yml`:
1. Mở tab **Actions** trên GitHub: `https://github.com/DuongNguyen-2304/caulongarea/actions`
2. Chọn workflow **Build Mobile App (Android APK & iOS IPA)** → bấm **Run workflow** (hoặc tự động chạy mỗi khi cập nhật thư mục `mobile_app/`).
3. Sau ~4–6 phút, tải trực tiếp ở mục **Artifacts**:
   - **Android:** `SportsHUDLive-Android-APK` (`app-release.apk`) → cài trực tiếp lên máy Android.
   - **iPhone:** `SportsHUDLive-iOS-IPA` (`SportsHUDLive-iOS-unsigned.ipa`) → cài lên iPhone bằng **Sideloadly / AltStore** (miễn phí) hoặc ký chứng chỉ Apple Developer / TestFlight.

## Chạy thử trên máy tính (nếu đã cài Flutter SDK)
```bash
cd mobile_app
flutter create --platforms=android,ios --org com.caulongarea .
flutter pub get
flutter test
flutter run
```

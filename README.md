# Device Connect

Ứng dụng truyền màn hình điện thoại lên laptop độ trễ thấp (~30–60ms), hỗ trợ **âm thanh hệ thống**, **điều khiển ngược bằng chuột/bàn phím**, **đồng bộ clipboard 2 chiều**, **chụp ảnh & quay video MP4** — hoạt động trên **Windows, macOS, Linux**, **không cần root** và **không cần bật USB Debugging**.

---

## Cài đặt nhanh cho người dùng (Không cần cài Node.js, npm hay FFmpeg)

Toàn bộ runtime (**Node.js, Chromium và FFmpeg**) đã được đóng gói sẵn bên trong file cài đặt:

1. **Tải trực tiếp bộ cài mới nhất tại [GitHub Releases](https://github.com/Vothanhluan2k4/device-connect/releases/latest):**
   * **Windows (Bộ cài có shortcut):** [Device-Connect-Setup.exe](https://github.com/Vothanhluan2k4/device-connect/releases/latest/download/Device-Connect-Setup.exe)
   * **Windows (Chạy ngay không cần cài):** [Device-Connect-Portable.exe](https://github.com/Vothanhluan2k4/device-connect/releases/latest/download/Device-Connect-Portable.exe)
   * **macOS:** [Xem file `.dmg` tại Releases](https://github.com/Vothanhluan2k4/device-connect/releases/latest)
   * **Linux:** [Device-Connect.AppImage](https://github.com/Vothanhluan2k4/device-connect/releases/latest/download/Device-Connect.AppImage) hoặc [Device-Connect.deb](https://github.com/Vothanhluan2k4/device-connect/releases/latest/download/Device-Connect.deb)
   * **Điện thoại Android:** [device-connect.apk](https://github.com/Vothanhluan2k4/device-connect/releases/latest/download/device-connect.apk)
2. **Cài app trên Laptop** (chạy file `.exe` / `.dmg` / `.AppImage`).
   * *Lưu ý Windows SmartScreen:* Vì bản mã nguồn mở chưa mua chứng chỉ ký số thương mại, lần đầu mở Windows có thể hiện cảnh báo bảo vệ — chọn **More info → Run anyway**.
3. **Cài `device-connect.apk`** lên điện thoại Android 1 lần duy nhất *(không cần bật Developer Options / USB Debugging)*.

---

## Tính năng chính

* **Hình ảnh mượt 60 FPS:** Quay màn hình Android bằng `MediaProjection` + nén phần cứng `MediaCodec` (**H.264 / H.265**) → giải mã phần cứng **WebCodecs (`VideoDecoder`)** trên Laptop; tự căn chỉnh vừa khít cả màn hình dọc lẫn ngang.
* **Âm thanh hệ thống (Android 10+):** Thu âm thanh nội bộ (`AudioPlaybackCapture`), nén **Opus 48kHz stereo**, chỉnh âm lượng / tắt tiếng trực tiếp trên Laptop.
* **Điều khiển ngược đầy đủ:** Chạm, kéo thả, cuộn trang bằng con lăn chuột, gõ bàn phím, nút hệ thống (Back, Home, Đa nhiệm, Thông báo, Âm lượng, Khóa màn hình) và đồng bộ Clipboard 2 chiều.
* **Tiện ích thực tế:** Chụp ảnh màn hình (`.png`), quay video `.mp4` (nhúng sẵn FFmpeg `-c:v copy` không tốn CPU), tùy chỉnh độ phân giải (`720p` / `1080p` / `1440p` / `Gốc`), FPS và bitrate trực tiếp.
* **Kết nối không cần USB Debugging:** Hỗ trợ **USB Tethering (Chia sẻ kết nối qua USB)** tự động phát hiện không cần driver Windows, **Wi-Fi / LAN**, **Android Open Accessory (AOA)** và tùy chọn **ADB**.

---

## Hướng dẫn kết nối (3 bước)

1. **Cắm cáp USB** từ điện thoại vào laptop và bật **Chia sẻ kết nối qua USB (USB Tethering)** trong *Cài đặt → Điểm phát sóng di động* *(hoặc để cả 2 thiết bị chung mạng Wi-Fi)*.
2. Mở **Device Connect** trên điện thoại → bấm nút tròn **Bắt đầu** → xác nhận chia sẻ màn hình.
   * *(Tùy chọn điều khiển chuột/phím)*: Bấm ô **Điều khiển** trên điện thoại → bật **Device Connect Điều khiển** trong *Trợ năng (Accessibility)*. Trên Android 13+, nếu bị mờ hãy vào *Thông tin ứng dụng → ⋮ → Cho phép cài đặt bị hạn chế*.
3. Trên **Device Connect Desktop**, chọn thiết bị xuất hiện ở cột trái rồi bấm biểu tượng **Phát (▶)** *(hoặc nhập địa chỉ IP hiển thị trên điện thoại vào ô IP rồi bấm **→**)*.

---

## Điều khiển & phím tắt

| Thao tác trên Laptop | Hành động trên điện thoại |
| :--- | :--- |
| Click / kéo chuột trái | Chạm / nhấn giữ / vuốt |
| Click chuột phải | Quay lại (**Back**) |
| Click chuột giữa | Màn hình chính (**Home**) |
| Cuộn con lăn chuột | Vuốt cuộn trang lên / xuống |
| Gõ bàn phím | Nhập văn bản trực tiếp |
| `Ctrl + V` (hoặc nút **Dán** trên dock) | Dán Clipboard của laptop lên điện thoại |
| Biểu tượng **Camera** | Chụp ảnh PNG lưu tại `Pictures/DeviceConnect` |
| Biểu tượng **Chấm tròn REC** | Quay video MP4 lưu tại `Videos/DeviceConnect` |

---

## Trạng thái hỗ trợ iOS (iPhone / iPad)

* App Desktop tự nhận diện iPhone/iPad cắm cáp USB qua **`usbmuxd`** (trên Windows cần cài *Apple Devices* hoặc *iTunes* từ Microsoft Store).
* Chiếu màn hình & âm thanh iOS không cần cài app trên iPhone; phần giải mã luồng QuickTime USB và điều khiển Bluetooth HID nằm ở lộ trình Phase 5 ([tasks/todo.md](tasks/todo.md)).

---

## Dành cho lập trình viên (Tự build & phát hành)

### Kiến trúc & cấu trúc thư mục
* `android-app/` — App Android viết bằng Kotlin (API 29–35, Gradle 8.14).
* `desktop-app/` — App Laptop đa nền tảng (Electron + TypeScript + React + Vite + `ffmpeg-static`).
* `docs/protocol-v1.md` — Đặc tả giao thức nhị phân Wire Protocol v1.
* `.github/workflows/release.yml` — Workflow tự động build Windows `.exe`, macOS `.dmg`, Linux `.AppImage`/`.deb` và Android `.apk` lên GitHub Releases.

### Yêu cầu môi trường dev
* Node.js `>= 20`, `npm` (cho `desktop-app`).
* JDK `17` hoặc `21` và Android SDK API `35` (cho `android-app`).

### Lệnh phát triển, test & đóng gói bộ cài
```bash
# 1. Android: chạy test & build APK (debug hoặc release rút gọn R8)
cd android-app
./gradlew testDebugUnitTest assembleDebug
./gradlew assembleRelease

# 2. Desktop: chạy typecheck, unit tests & chế độ dev
cd desktop-app
npm install
npm run typecheck
npm test
npm start

# 3. Đóng gói file .exe độc lập cho Windows (ra thư mục desktop-app/release/)
npm run package:win
```

### Phát hành phiên bản mới lên GitHub Releases
Chỉ cần tạo và đẩy tag theo chuẩn `v*.*.*`:
```bash
git tag v1.0.0
git push origin v1.0.0
```
GitHub Actions sẽ tự động build đủ bộ cài cho **Windows, macOS, Linux và Android** rồi đăng lên mục **Releases**.

---

## Xử lý lỗi thường gặp

* **Một số app (ngân hàng, Netflix...) hiện màn hình đen:** Cờ bảo mật `FLAG_SECURE` bắt buộc của Android (không thể vượt qua nếu không root).
* **Không tự hiện điện thoại khi dùng USB Tethering / Wi-Fi:** Windows Firewall có thể chặn gói UDP `27184`. Hãy nhập trực tiếp IP hiện trên màn hình điện thoại vào ô nhập IP ở cột trái rồi bấm **→**.
* **Android 13+ không bật được nút Trợ năng (Điều khiển):** Vào *Thông tin ứng dụng Device Connect → ⋮ góc trên phải → Cho phép cài đặt bị hạn chế (Allow restricted settings)*.

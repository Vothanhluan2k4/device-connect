# Device Connect

Ứng dụng truyền màn hình điện thoại lên laptop độ trễ thấp (~30–60ms), hỗ trợ **âm thanh hệ thống**, **điều khiển ngược bằng chuột/bàn phím**, **đồng bộ clipboard 2 chiều**, **chụp ảnh & quay video MP4** — hoạt động trên **Windows, macOS, Linux**, **không cần root** và **không bắt buộc bật USB Debugging**.

---

## Tính năng chính

* **Hình ảnh mượt 60 FPS:** Quay màn hình Android bằng `MediaProjection` + nén phần cứng `MediaCodec` (**H.264 / H.265**) → giải mã phần cứng **WebCodecs (`VideoDecoder`)** trên Laptop; tự động co giãn vừa khít khung cửa sổ khi xoay dọc/ngang.
* **Âm thanh hệ thống (Android 10+):** Thu âm thanh nội bộ (`AudioPlaybackCapture`), nén **Opus 48kHz stereo** với bộ đệm chống giật độ trễ thấp, chỉnh âm lượng / tắt tiếng trực tiếp trên Laptop.
* **Điều khiển ngược đầy đủ:** Chạm, kéo thả, cuộn trang bằng con lăn chuột, gõ bàn phím, nút hệ thống (Back, Home, Recents, Thông báo, Âm lượng, Khóa máy) và đồng bộ Clipboard 2 chiều.
* **Tiện ích thực tế:** Chụp ảnh màn hình gốc (`.png`), quay video `.mp4` qua FFmpeg (`-c:v copy` không nén lại, gần như không tốn CPU), tùy chỉnh độ phân giải (`720p` / `1080p` / `1440p` / `Native`), FPS và bitrate theo thời gian thực.
* **Kết nối linh hoạt (không cần bật USB Debugging):** Hỗ trợ **USB Tethering (Chia sẻ kết nối qua USB)** tự động phát hiện không cần driver Windows, **Wi-Fi / LAN**, **Android Open Accessory (AOA)** và tùy chọn **ADB** cho lập trình viên.

---

## Kiến trúc hệ thống

```text
Android App (Kotlin - Không Root)            Kết nối USB / LAN              Desktop App (Electron + React + TS)
─────────────────────────────────            ─────────────────              ───────────────────────────────────
MediaProjection -> MediaCodec H.264/H.265 ──┐                          ┌── WebCodecs VideoDecoder -> GPU Canvas
AudioPlaybackCapture -> MediaCodec Opus   ──┼─> Wire Protocol v1     ◄─┼── WebCodecs AudioDecoder -> WebAudio
MirrorAccessibilityService / Clipboard    ◄─┘   (USB Tether / LAN /    └── Auto-Discovery + FFmpeg MP4 Recorder
                                                 AOA / ADB tùy chọn)       (Windows / macOS / Linux)
```

Chi tiết giao thức nhị phân 16-byte Big-Endian xem tại [docs/protocol-v1.md](docs/protocol-v1.md).

---

## Cấu trúc thư mục

```text
device-connect/
├── android-app/          # App Android viết bằng Kotlin (API 29–35, Gradle 8.14)
├── desktop-app/          # App Laptop đa nền tảng (Electron + TypeScript + React + Vite)
├── docs/protocol-v1.md   # Đặc tả giao thức truyền nhị phân Wire Protocol v1
├── tasks/                # Kế hoạch triển khai & danh sách công việc
└── .github/workflows/    # GitHub Actions CI tự động test và build APK + Desktop
```

---

## Yêu cầu môi trường (khi tự build từ mã nguồn)

* **Desktop:** Node.js `>= 20` (khuyến nghị `v22`), `npm`, và **FFmpeg** trong `PATH` (nếu dùng tính năng quay video MP4).
* **Android (nếu tự build APK):** JDK `17` hoặc `21`, Android SDK API `35`.
* **Điện thoại Android:** Android `10` (API 29) trở lên.

---

## Hướng dẫn cài đặt & sử dụng

### Bước 1: Cài app **Device Connect** lên điện thoại Android (chỉ làm 1 lần)

* **Cách nhanh:** Tải file `device-connect-apk` (`device-connect.apk`) từ tab **Actions** trên GitHub (chọn lần chạy CI xanh mới nhất → mục *Artifacts*).
* **Hoặc tự build từ mã nguồn:**
  ```bash
  cd android-app
  ./gradlew testDebugUnitTest assembleDebug
  ```
  File APK sau khi build nằm tại: `android-app/app/build/outputs/apk/debug/device-connect.apk`.
* Chép file `.apk` sang điện thoại (qua cáp USB, Zalo, Drive...) và bấm cài đặt bình thường. **Không cần bật Developer Options hay USB Debugging.**

#### Bật quyền điều khiển chuột/bàn phím (tùy chọn)
1. Mở app **Device Connect** trên điện thoại → bấm **Enable Touch & Keyboard Control**.
2. Tìm và bật **Device Connect Remote Control** trong *Trợ năng (Accessibility)*.
3. *(Lưu ý Android 13+)*: Nếu nút bật bị mờ do cài file APK ngoài, vào *Cài đặt → Ứng dụng → Device Connect → biểu tượng 3 chấm góc trên phải → **Cho phép cài đặt bị hạn chế (Allow restricted settings)*** rồi quay lại bật.

---

### Bước 2: Chạy ứng dụng trên Laptop

```bash
cd desktop-app
npm install
npm run build
npm start
```

---

### Bước 3: Kết nối & chiếu màn hình

#### Cách 1: Qua cáp USB không cần USB Debugging & không cần cài driver *(Khuyên dùng)*
1. Cắm điện thoại vào laptop bằng cáp USB truyền dữ liệu.
2. Trên điện thoại, bật **Chia sẻ kết nối qua USB (USB Tethering)** trong *Cài đặt → Điểm phát sóng di động* *(hoặc đơn giản kết nối điện thoại và laptop vào cùng một mạng Wi-Fi)*.
3. Mở app **Device Connect** trên điện thoại → bấm **Start USB Mirror** → đồng ý quyền quay màn hình (và ghi âm nếu muốn truyền âm thanh).
4. Trên app Laptop, thiết bị sẽ tự hiện ở cột bên trái với nhãn **`USB TETHER (NO DEBUG)`** (hoặc `WI-FI / LAN`) → bấm **`Mirror Now`**.
   * *Nếu Windows Firewall chặn tự động quét:* Nhìn địa chỉ IP hiển thị trên màn hình điện thoại (ví dụ `192.168.42.129`), nhập vào ô **IP điện thoại** ở góc dưới cột trái rồi bấm **Go**.

#### Cách 2: Qua cáp USB trực tiếp kiểu AOA *(không cần USB Debugging)*
* Trên Linux/macOS thường nhận trực tiếp khi bấm **Mirror (AOA)**.
* Trên Windows, nếu hệ thống gán driver MTP/PTP mặc định (`WPD`) chặn truy cập USB thô, bạn cần dùng **Zadig** gán driver **WinUSB** cho giao diện Android Accessory (`VID 0x18D1 / PID 0x2D00`) 1 lần duy nhất.

#### Cách 3: Chế độ ADB *(tùy chọn cho lập trình viên)*
* Nếu điện thoại đã bật **USB Debugging**, mục **`ADB (OPTIONAL)`** sẽ tự xuất hiện ở cột trái. Bạn có thể bấm **Install APK** (cài 1 chạm) → **Launch** → **Mirror (ADB)** và chọn chế độ điều khiển **ADB Hybrid** mà không cần bật Accessibility.

---

## Điều khiển & phím tắt

| Thao tác trên Laptop | Hành động trên điện thoại |
| :--- | :--- |
| Click / kéo chuột trái | Chạm / nhấn giữ / vuốt |
| Click chuột phải | Nút **Back** (Quay lại) |
| Click chuột giữa | Nút **Home** (Màn hình chính) |
| Cuộn con lăn chuột | Vuốt cuộn trang lên / xuống |
| Gõ bàn phím | Nhập văn bản trực tiếp vào ô đang chọn |
| `Ctrl + V` (hoặc nút **Paste**) | Dán nội dung Clipboard của laptop lên điện thoại |
| Nút **Screenshot** | Chụp ảnh PNG lưu tại `Pictures/DeviceConnect` |
| Nút **Record MP4** | Quay video `.mp4` lưu tại `Videos/DeviceConnect` |
| Nút **Quality** | Đổi độ phân giải, FPS, bitrate, H.264/H.265 và bật/tắt âm thanh |

---

## Trạng thái hỗ trợ iOS (iPhone / iPad)

* App Desktop đã tích hợp bộ nhận diện iPhone/iPad cắm cáp USB qua **`usbmuxd`** (trên Windows cần cài *Apple Devices* hoặc *iTunes* từ Microsoft Store).
* Chiếu màn hình + âm thanh trên iOS **không cần cài app lên iPhone** (cơ chế QuickTime USB / AirPlay). Phần giải mã luồng QuickTime USB và điều khiển ngược qua Bluetooth HID (kết hợp *AssistiveTouch*) đang nằm ở lộ trình Phase 5 trong [tasks/todo.md](tasks/todo.md).

---

## Kiểm thử & đóng gói bộ cài

### Chạy unit test & kiểm tra kiểu dữ liệu
```bash
# Kiểm thử phía Android
cd android-app
./gradlew testDebugUnitTest

# Kiểm thử & typecheck phía Desktop
cd desktop-app
npm run typecheck
npm test
```

### Đóng gói bộ cài Desktop (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`)
```bash
cd desktop-app
npm run package
```
Bộ cài xuất ra thư mục `desktop-app/release/`.

---

## Xử lý lỗi thường gặp

* **Một số app (ngân hàng, Netflix...) hiện màn hình đen:** Đây là cờ bảo mật `FLAG_SECURE` bắt buộc của Android để chống quay lén màn hình ứng dụng nhạy cảm (không thể vượt qua nếu không root máy).
* **Không tự thấy điện thoại khi dùng USB Tethering / Wi-Fi:** Windows Firewall có thể chặn gói UDP `27184`. Hãy nhập trực tiếp địa chỉ IP hiển thị trên app điện thoại vào ô IP ở góc dưới cột trái rồi bấm **Go** (và cho phép kết nối mạng Private/Public nếu Windows Firewall hỏi).
* **Lỗi `incompatible driver` khi bấm Mirror (AOA) trên Windows:** Windows đang khóa cổng USB bằng driver MTP (`WPD`). Hãy chuyển sang **Cách 1 (USB Tethering / Wi-Fi)** để kết nối ngay không cần cài driver.
* **Không bấm được nút bật Accessibility trên Android 13+:** Vào *Thông tin ứng dụng Device Connect → dấu 3 chấm góc trên phải → Cho phép cài đặt bị hạn chế (Allow restricted settings)*.

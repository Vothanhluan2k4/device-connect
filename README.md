# Device Connect

Plug-and-play USB screen mirroring, internal system audio streaming, and mouse/keyboard reverse control for **Android** (**no root, no USB Debugging required**) and **iOS** discovery on **Windows, macOS, and Linux**.

## Architecture

```text
Android App (Kotlin)                         USB Cable (No Debugging)      Desktop App (Electron + React + TS)
────────────────────                         ────────────────────────      ───────────────────────────────────
MediaProjection -> MediaCodec H.264/H.265 ──┐                          ┌── WebCodecs VideoDecoder -> GPU Canvas
AudioPlaybackCapture -> MediaCodec Opus   ──┼─> USB Accessory (AOA)  ◄─┼── WebCodecs AudioDecoder -> WebAudio
MirrorAccessibilityService / Clipboard    ◄─┘   Bulk IN/OUT (16 KiB)   └── AOA Host (node-usb) + FFmpeg MP4 Muxer
                                                (Optional ADB fallback)
```

See [docs/protocol-v1.md](docs/protocol-v1.md) for the exact 16-byte big-endian binary Wire Protocol v1 specification.

## Repository Structure

- `android-app/` — Native Kotlin Android companion app (API 29–35):
  - **Plug-and-Play USB Accessory (AOA):** Auto-launches on `USB_ACCESSORY_ATTACHED` when plugged into a laptop via a regular charging/data cable — **no Developer Options or USB Debugging needed**
  - `MediaProjection` + `MirrorForegroundService` (`mediaProjection|microphone`)
  - Hardware `MediaCodec` H.264 & H.265 video encoder with in-place `VirtualDisplay` resize for Android 14+
  - `AudioPlaybackCapture` + Opus 48kHz stereo encoder
  - `UsbAccessoryTransport` (AOA Bulk 16 KiB) + optional `StreamServer` (`127.0.0.1:27183`) TCP fallback
  - `MirrorAccessibilityService` touch/scroll/key control + bidirectional `ClipboardSync`
- `desktop-app/` — Cross-platform Electron + TypeScript + React desktop workstation:
  - Native **Android Open Accessory (AOA)** USB host via `node-usb` with USB hotplug auto-detection
  - Automatic `usbmuxd` iOS USB discovery + optional ADB mode for developers
  - Local binary WebSocket bridge → Chromium WebCodecs `VideoDecoder` + `AudioDecoder`
  - Normalized letterbox/pillarbox mouse, drag, scroll, keyboard & clipboard control
  - Zero-reencode MP4 stream recording via FFmpeg (`-c:v copy`) + PNG screenshot capture
- `docs/protocol-v1.md` — Shared Wire Protocol v1 specification & golden test vector

## Quick Start

### 1. Build & Install Android App (One-time)
```bash
cd android-app
./gradlew testDebugUnitTest assembleDebug
```
Install `android-app/app/build/outputs/apk/debug/app-debug.apk` onto your Android phone once (copy over USB / download / Play Store). **You do NOT need to enable Developer Options or USB Debugging.**

### 2. Run Desktop App
```bash
cd desktop-app
npm install
npm run build
npm start
```

### 3. Plug & Mirror (No USB Debugging, No Windows Driver Needed)
1. **Option 1 (Fastest — Zero Driver on Windows/Mac/Linux):** Plug your phone into the laptop with a USB cable and turn on **USB Tethering** (*Chia sẻ kết nối qua USB*) — or connect both devices to the same Wi-Fi.
2. Open **Device Connect** on the phone and tap **Start USB Mirror** (approve screen sharing).
3. Your phone appears automatically in the Desktop sidebar as **USB TETHER (NO DEBUG)** or **WI-FI / LAN** (you can also enter the IP shown on the phone screen). Click **Mirror Now**!
4. **Option 2 (Pure AOA USB Cable):** If Windows binds WinUSB to the Android interface (`VID 0x18D1 / PID 0x2D00`), click **Mirror (AOA)** to connect directly over raw USB bulk transfers.
5. **Option 3 (Optional ADB):** If USB Debugging is already enabled on the phone, click **Mirror (ADB)** for 1-click APK deploy and ADB Hybrid input.

> **Notes:**
> - For reverse touch/keyboard control without USB Debugging, enable **Device Connect Remote Control** once in Android Accessibility settings (the app provides a direct button).
> - On Windows, raw AOA USB access requires the WinUSB driver bound to the Android Accessory interface (`VID 0x18D1`, `PID 0x2D00`) if the default MTP driver blocks vendor control transfers.
> - Optional **ADB Mode** remains supported automatically whenever a phone has USB Debugging enabled.

## Testing & Verification
- Android unit tests: `cd android-app && ./gradlew testDebugUnitTest`
- Desktop typecheck, tests & build: `cd desktop-app && npm run typecheck && npm test && npm run build`

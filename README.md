# Device Connect

Low-latency USB screen mirroring, internal system audio streaming, and mouse/keyboard reverse control for **Android** (no root) and **iOS** discovery on **Windows, macOS, and Linux**.

## Architecture

```text
Android App (Kotlin)                         USB Tunnel                    Desktop App (Electron + React + TS)
────────────────────                         ──────────                    ───────────────────────────────────
MediaProjection -> MediaCodec H.264/H.265 ──┐                          ┌── WebCodecs VideoDecoder -> GPU Canvas
AudioPlaybackCapture -> MediaCodec Opus   ──┼─> TCP 127.0.0.1:27183 ◄──┼── WebCodecs AudioDecoder -> WebAudio
MirrorAccessibilityService / Clipboard    ◄─┘   (adb forward over USB) └── ADB Input Bridge + MP4 FFmpeg Muxer
```

See [docs/protocol-v1.md](docs/protocol-v1.md) for the exact 16-byte big-endian binary Wire Protocol v1 specification.

## Repository Structure

- `android-app/` — Native Kotlin Android companion app (API 29–35):
  - `MediaProjection` + `MirrorForegroundService` (`mediaProjection|microphone`)
  - Hardware `MediaCodec` H.264 & H.265 video encoder with in-place `VirtualDisplay` resize for Android 14+
  - `AudioPlaybackCapture` + Opus 48kHz stereo encoder
  - Bounded drop-to-keyframe TCP server (`127.0.0.1:27183`)
  - `MirrorAccessibilityService` pure-APK fallback control + bidirectional `ClipboardSync`
- `desktop-app/` — Cross-platform Electron + TypeScript + React desktop workstation:
  - Automatic USB device discovery (`adb devices -l` + `usbmuxd` for iOS)
  - 1-click APK installer, app launcher, dynamic `adb forward` port allocation (multi-device)
  - Local binary WebSocket bridge → Chromium WebCodecs `VideoDecoder` + `AudioDecoder`
  - Normalized letterbox/pillarbox mouse, drag, scroll, keyboard & clipboard control (`ADB Hybrid` or `APK Accessibility`)
  - Zero-reencode MP4 stream recording via FFmpeg (`-c:v copy`) + PNG screenshot capture
- `docs/protocol-v1.md` — Shared Wire Protocol v1 specification & golden test vector

## Quick Start

### 1. Build Android Companion App
```bash
cd android-app
./gradlew testDebugUnitTest assembleDebug
```
Output APK: `android-app/app/build/outputs/apk/debug/app-debug.apk`

### 2. Run Desktop App
```bash
cd desktop-app
npm install
npm run build
npm start
```

### 3. Mirror via USB
1. Enable **USB Debugging** on Android and connect via USB cable.
2. In **Device Connect Desktop**, click **Install APK** (first time) → **Launch**.
3. Tap **Start USB Mirror** on the phone and approve the screen capture prompt.
4. Click **Mirror** in the Desktop sidebar.

## Testing & Verification
- Android unit tests: `cd android-app && ./gradlew testDebugUnitTest`
- Desktop typecheck, tests & build: `cd desktop-app && npm run typecheck && npm test && npm run build`

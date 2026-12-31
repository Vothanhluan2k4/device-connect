# Device Connect — Task Checklist

## Phase 1: Foundation & Android Video Streaming MVP
- [x] Task 1: Monorepo structure, Wire Protocol v1 spec, Android & Electron scaffolds
- [x] Task 2: Android `MediaProjection` + `MirrorForegroundService` + `MediaCodec` H.264/H.265 encoder
- [x] Task 3: Android Wire Protocol codec, **Plug-and-Play USB Accessory (AOA — No USB Debugging)** transport (`UsbAccessoryTransport`), & optional ADB TCP server
- [x] Task 4: Desktop **AOA USB host (`node-usb`)** with hotplug auto-detect + optional ADB manager & TCP/Bulk demuxer
- [x] Task 5: Desktop WebCodecs `VideoDecoder` + GPU `<canvas>` low-latency renderer

### Checkpoint 1
- [x] Android APK builds (`assembleDebug`) & unit tests pass (`testDebugUnitTest`)
- [x] Desktop TypeScript check (`tsc --noEmit`), unit tests (`vitest`), and Electron + Vite bundle build pass

## Phase 2: Audio & Dynamic Video Quality
- [x] Task 6: Android `AudioPlaybackCapture` + Opus `MediaCodec` streaming
- [x] Task 7: Desktop `AudioDecoder` + WebAudio low-latency jitter-buffered playback + volume/mute
- [x] Task 8: Android dynamic orientation handling (`DisplayListener` + in-place `VirtualDisplay.resize`) + Desktop stream settings UI

## Phase 3: Reverse Control & Practical Utilities
- [x] Task 9: Desktop normalized coordinate mapper & mouse/keyboard/scroll capture
- [x] Task 10: Android reverse control (`MirrorAccessibilityService` + Desktop ADB Input Bridge hybrid)
- [x] Task 11: Bidirectional clipboard sync, PNG screenshot capture, and MP4 recording (via FFmpeg copy muxing)

## Phase 4: Practical Polish & Cross-Platform Packaging
- [x] Task 12: Multi-device port allocation & 1-click APK deployment via ADB
- [x] Task 13: `electron-builder` packaging config (Win/macOS/Linux), GitHub Actions CI, & automated troubleshooter UI

## Phase 5: iOS USB Discovery & Control Architecture
- [x] Task 14a: Desktop `usbmuxd` client (USB iOS discovery & plist framing)
- [ ] Task 14b: iOS QuickTime USB H.264/Audio demuxer (requires physical iPhone USB capture validation)
- [x] Task 15a: iOS Bluetooth HID control guidance & architecture hooks
- [ ] Task 15b: OS-native BLE HID Peripheral drivers (WinRT / CoreBluetooth / BlueZ — requires physical iPhone pairing tests)

## Phase 6: Standalone Packaging & GitHub Releases
- [x] Bundle `ffmpeg-static` with `asarUnpack` (zero external FFmpeg/Node/npm required for end users)
- [x] Configure `electron-builder.yml` for Windows `Setup.exe` (NSIS) + `Portable.exe`, macOS `.dmg`, Linux `.AppImage`/`.deb`
- [x] Configure Android Release R8/ProGuard shrinking (`device-connect.apk` ~2.6 MB) + optional GitHub Secrets signing
- [x] Add automated GitHub Actions `.github/workflows/release.yml` publishing all installers on `v*.*.*` tags

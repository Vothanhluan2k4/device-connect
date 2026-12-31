# Implementation Plan: Device Connect (USB Screen Mirroring)

> Adapted to local machine environment (Node.js v22.20, JDK 21, Android SDK 35/36, FFmpeg; Rust not installed):
> - **Desktop App:** Electron + TypeScript + React + Vite (guarantees 100% uniform Chromium WebCodecs hardware H.264/H.265 & Opus decoding across Windows, macOS, and Linux).
> - **Android App:** Kotlin + AndroidX + MediaProjection + MediaCodec (H.264/H.265) + AudioPlaybackCapture (Opus) + Hybrid Reverse Control (ADB Input Bridge + AccessibilityService fallback).
> - **iOS Extension:** Modular `usbmuxd` device discovery & QuickTime USB adapter + Bluetooth HID control hooks.

See full Vietnamese architecture plan in conversation artifact and live checklist in `tasks/todo.md`.

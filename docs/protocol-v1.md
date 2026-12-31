# Device Connect — Wire Protocol v1 Specification

## 1. Transport Layer

- **Android Plug-and-Play (Default — No USB Debugging):** **Android Open Accessory (AOA v1/v2)**. Desktop sends standard AOA control transfers (`51` Get Protocol, `52` Send Strings `DeviceConnect`/`UsbMirror`, `53` Start Accessory Mode). Android re-enumerates (`VID 0x18D1 / PID 0x2D00..0x2D05`), prompts the user *"Open Device Connect?"*, and streams Wire Protocol v1 directly over USB Bulk IN/OUT endpoints (16 KiB aligned).
- **Android ADB Fallback (Optional):** Desktop executes `adb forward tcp:<localPort> tcp:27183`, then opens a persistent TCP connection to `127.0.0.1:<localPort>`.
- **iOS (USB — Phase 5):** Desktop connects via `usbmuxd` (`127.0.0.1:27015` on Windows / `/var/run/usbmuxd` on macOS & Linux).
- **Byte Order:** All multi-byte integers are **Big-Endian (Network Byte Order)**.
- **Latency Policy:** TCP sockets MUST set `TCP_NODELAY = true` to disable Nagle's algorithm.

## 2. Packet Framing

Every message on the wire consists of a fixed **16-byte header** followed by a variable-length **payload**.

```text
 0                   1                   2                   3
 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|          magic (0x554D)       |     type      |     flags     |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                                                               |
+                        pts_us (uint64)                        +
|                                                               |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                        length (uint32)                        |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                    payload (length bytes) ...                 |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
```

| Field | Offset | Size | Type | Description |
| :--- | :--- | :--- | :--- | :--- |
| `magic` | 0 | 2 | `uint16` | Constant `0x554D` (`"UM"` — USB Mirror) |
| `type` | 2 | 1 | `uint8` | Packet type identifier (see §3) |
| `flags` | 3 | 1 | `uint8` | Bitmask flags (see §4) |
| `pts_us` | 4 | 8 | `uint64` | Presentation timestamp in microseconds (`0` for control/meta) |
| `length` | 12 | 4 | `uint32` | Byte length of `payload` (max `4,194,304` = 4 MiB) |
| `payload` | 16 | `length` | `bytes` | Packet body |

## 3. Packet Types

| Hex | Name | Direction | Payload Format |
| :--- | :--- | :--- | :--- |
| `0x01` | `HELLO` | Bidirectional | UTF-8 JSON object (device info / stream negotiation) |
| `0x02` | `VIDEO_CONFIG` | Device → Desktop | Raw codec config bytes (H.264 Annex-B SPS+PPS or H.265 VPS+SPS+PPS) |
| `0x03` | `VIDEO_FRAME` | Device → Desktop | Encoded video access unit (Annex-B NAL units) |
| `0x04` | `AUDIO_CONFIG` | Device → Desktop | UTF-8 JSON `{ "codec": "opus", "sampleRate": 48000, "channels": 2 }` |
| `0x05` | `AUDIO_FRAME` | Device → Desktop | Raw Opus frame bytes (20ms frame) |
| `0x06` | `STREAM_CONFIG` | Desktop → Device | UTF-8 JSON `{ "width", "height", "fps", "bitrate", "codec", "audioEnabled" }` |
| `0x07` | `REQUEST_KEYFRAME` | Desktop → Device | Empty payload (`length = 0`) |
| `0x10` | `CONTROL_TOUCH` | Desktop → Device | 14-byte binary struct (see §5.1) |
| `0x11` | `CONTROL_KEY` | Desktop → Device | 10-byte binary struct (see §5.2) |
| `0x12` | `CONTROL_SCROLL` | Desktop → Device | 16-byte binary struct (see §5.3) |
| `0x13` | `CONTROL_TEXT` | Desktop → Device | UTF-8 string to inject / paste |
| `0x14` | `CONTROL_SYSTEM` | Desktop → Device | 1-byte action code (see §5.4) |
| `0x15` | `CLIPBOARD_SYNC` | Bidirectional | UTF-8 clipboard text |
| `0xFF` | `HEARTBEAT` | Bidirectional | 8-byte `uint64` sender epoch milliseconds (echoed back for RTT measurement) |

## 4. Flags Bitmask

| Bit | Mask | Meaning |
| :--- | :--- | :--- |
| 0 | `0x01` | `FLAG_KEYFRAME` — Video frame is an IDR / sync frame |
| 1 | `0x02` | `FLAG_ORIENTATION_CHANGED` — Video dimensions/rotation changed; re-initialize decoder |
| 2 | `0x04` | `FLAG_CODEC_HEVC` — `0` = H.264 (`avc`), `1` = H.265 (`hevc`) |
| 3 | `0x08` | `FLAG_ACK` — Response/acknowledgement flag (used with `HEARTBEAT` / `HELLO`) |

## 5. Binary Control Payloads

### 5.1 `CONTROL_TOUCH` (`0x10`) — 14 bytes

| Field | Offset | Size | Type | Values |
| :--- | :--- | :--- | :--- | :--- |
| `action` | 0 | 1 | `uint8` | `0`=DOWN, `1`=MOVE, `2`=UP, `3`=CANCEL |
| `pointerId` | 1 | 1 | `uint8` | Pointer index (`0` for primary mouse/touch) |
| `xNorm` | 2 | 4 | `float32` | Normalized X coordinate in `[0.0, 1.0]` |
| `yNorm` | 6 | 4 | `float32` | Normalized Y coordinate in `[0.0, 1.0]` |
| `pressure` | 10 | 4 | `float32` | Normalized pressure in `[0.0, 1.0]` |

### 5.2 `CONTROL_KEY` (`0x11`) — 10 bytes

| Field | Offset | Size | Type | Values |
| :--- | :--- | :--- | :--- | :--- |
| `action` | 0 | 1 | `uint8` | `0`=DOWN, `1`=UP |
| `reserved` | 1 | 1 | `uint8` | `0x00` |
| `keyCode` | 2 | 4 | `uint32` | Android `KeyEvent.KEYCODE_*` |
| `metaState` | 6 | 4 | `uint32` | Android `KeyEvent.META_*` bitmask |

### 5.3 `CONTROL_SCROLL` (`0x12`) — 16 bytes

| Field | Offset | Size | Type | Values |
| :--- | :--- | :--- | :--- | :--- |
| `xNorm` | 0 | 4 | `float32` | Normalized cursor X in `[0.0, 1.0]` |
| `yNorm` | 4 | 4 | `float32` | Normalized cursor Y in `[0.0, 1.0]` |
| `deltaX` | 8 | 4 | `float32` | Horizontal scroll delta |
| `deltaY` | 12 | 4 | `float32` | Vertical scroll delta (positive = scroll down) |

### 5.4 `CONTROL_SYSTEM` (`0x14`) — 1 byte

| Value | Action |
| :--- | :--- |
| `0x01` | Back |
| `0x02` | Home |
| `0x03` | Recents / App Switcher |
| `0x04` | Notifications shade |
| `0x05` | Quick Settings |
| `0x06` | Power / Lock screen toggle |
| `0x07` | Volume Up |
| `0x08` | Volume Down |
| `0x09` | Rotate screen |

## 6. HELLO JSON Schema (`0x01`)

### Device → Desktop (`flags = 0x00`)
```json
{
  "protocolVersion": 1,
  "platform": "android",
  "deviceName": "Pixel 8",
  "osVersion": "15",
  "sdkInt": 35,
  "videoWidth": 1080,
  "videoHeight": 2400,
  "rotation": 0,
  "codec": "h264",
  "audioSupported": true,
  "accessibilityEnabled": true
}
```

### Desktop → Device (`flags = 0x08` / ACK)
```json
{
  "protocolVersion": 1,
  "clientName": "device-connect-desktop",
  "requestedMaxSize": 1080,
  "requestedFps": 60,
  "requestedBitrate": 8000000,
  "requestedCodec": "h264",
  "audioEnabled": true
}
```

## 7. Golden Test Vector

A `HEARTBEAT` packet (`type = 0xFF`, `flags = 0x00`, `pts_us = 0`, payload = `uint64(1700000000000)`):

```text
Header (16 bytes): 55 4D FF 00  00 00 00 00 00 00 00 00  00 00 00 08
Payload (8 bytes): 00 00 01 8B CF E5 68 00
```

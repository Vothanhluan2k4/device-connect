export const PROTOCOL_MAGIC = 0x554d; // "UM"
export const HEADER_SIZE = 16;
export const MAX_PAYLOAD_SIZE = 4 * 1024 * 1024; // 4 MiB
export const DEFAULT_DEVICE_PORT = 27183;

export const PacketType = {
  HELLO: 0x01,
  VIDEO_CONFIG: 0x02,
  VIDEO_FRAME: 0x03,
  AUDIO_CONFIG: 0x04,
  AUDIO_FRAME: 0x05,
  STREAM_CONFIG: 0x06,
  REQUEST_KEYFRAME: 0x07,

  CONTROL_TOUCH: 0x10,
  CONTROL_KEY: 0x11,
  CONTROL_SCROLL: 0x12,
  CONTROL_TEXT: 0x13,
  CONTROL_SYSTEM: 0x14,
  CLIPBOARD_SYNC: 0x15,

  HEARTBEAT: 0xff,
} as const;

export type PacketTypeValue = (typeof PacketType)[keyof typeof PacketType];

export const PacketFlags = {
  NONE: 0x00,
  KEYFRAME: 0x01,
  ORIENTATION_CHANGED: 0x02,
  CODEC_HEVC: 0x04,
  ACK: 0x08,
} as const;

export const TouchAction = {
  DOWN: 0,
  MOVE: 1,
  UP: 2,
  CANCEL: 3,
} as const;

export type TouchActionValue = (typeof TouchAction)[keyof typeof TouchAction];

export const SystemAction = {
  BACK: 0x01,
  HOME: 0x02,
  RECENTS: 0x03,
  NOTIFICATIONS: 0x04,
  QUICK_SETTINGS: 0x05,
  POWER: 0x06,
  VOLUME_UP: 0x07,
  VOLUME_DOWN: 0x08,
  ROTATE: 0x09,
} as const;

export type SystemActionValue = (typeof SystemAction)[keyof typeof SystemAction];

export interface WirePacket {
  type: number;
  flags: number;
  ptsUs: bigint;
  payload: Uint8Array;
}

export interface DeviceHelloPayload {
  protocolVersion: number;
  appVersion?: string;
  platform: 'android' | 'ios';
  deviceName: string;
  osVersion: string;
  sdkInt?: number;
  videoWidth: number;
  videoHeight: number;
  rotation: number;
  codec: 'h264' | 'h265';
  audioSupported: boolean;
  accessibilityEnabled: boolean;
}

export interface StreamSettings {
  requestedMaxSize: number;
  requestedFps: number;
  requestedBitrate: number;
  requestedCodec: 'h264' | 'h265';
  audioEnabled: boolean;
}

export type ControlMode = 'adb-hybrid' | 'apk-accessibility' | 'ios-ble-hid';

export type TransportKind = 'usb-net' | 'lan' | 'aoa-usb' | 'adb-usb' | 'usbmux-usb';

export interface DiscoveredDevice {
  id: string;
  platform: 'android' | 'ios';
  name: string;
  model: string;
  state: 'ready' | 'unauthorized' | 'offline' | 'unpaired';
  transport: TransportKind;
  apkInstalled?: boolean;
  aoaActive?: boolean;
  host?: string;
  port?: number;
}

export interface SessionInfo {
  sessionId: string;
  deviceId: string;
  platform: 'android' | 'ios';
  transport: TransportKind;
  wsUrl: string;
  localPort: number;
  controlMode: ControlMode;
  recordingPath: string | null;
}

export interface EnvironmentDiagnostics {
  appVersion: string;
  protocolVersion: number;
  usbAoaAvailable: boolean;
  adbPath: string | null;
  adbVersion: string | null;
  ffmpegPath: string | null;
  bundledApkPath: string | null;
  usbmuxAvailable: boolean;
  platform: string;
}

export function encodePacket(packet: WirePacket): Uint8Array {
  const length = packet.payload.byteLength;
  if (length > MAX_PAYLOAD_SIZE) {
    throw new Error(`Payload exceeds max size: ${length}`);
  }
  const out = new Uint8Array(HEADER_SIZE + length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(0, PROTOCOL_MAGIC, false);
  view.setUint8(2, packet.type & 0xff);
  view.setUint8(3, packet.flags & 0xff);
  view.setBigUint64(4, packet.ptsUs, false);
  view.setUint32(12, length, false);
  if (length > 0) {
    out.set(packet.payload, HEADER_SIZE);
  }
  return out;
}

export function decodeSinglePacket(bytes: Uint8Array): WirePacket {
  if (bytes.byteLength < HEADER_SIZE) {
    throw new Error(`Buffer shorter than header (${bytes.byteLength} < ${HEADER_SIZE})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint16(0, false);
  if (magic !== PROTOCOL_MAGIC) {
    throw new Error(`Invalid protocol magic: 0x${magic.toString(16)}`);
  }
  const type = view.getUint8(2);
  const flags = view.getUint8(3);
  const ptsUs = view.getBigUint64(4, false);
  const length = view.getUint32(12, false);
  if (length > MAX_PAYLOAD_SIZE) {
    throw new Error(`Invalid payload length: ${length}`);
  }
  if (bytes.byteLength < HEADER_SIZE + length) {
    throw new Error(`Truncated payload (${bytes.byteLength - HEADER_SIZE} < ${length})`);
  }
  const payload = bytes.slice(HEADER_SIZE, HEADER_SIZE + length);
  return { type, flags, ptsUs, payload };
}

/**
 * Incremental TCP stream deframer for Wire Protocol v1.
 */
export class PacketStreamDecoder {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array): WirePacket[] {
    if (chunk.byteLength === 0) return [];
    const merged = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.byteLength);
    this.buffer = merged;

    const packets: WirePacket[] = [];
    let offset = 0;

    while (this.buffer.byteLength - offset >= HEADER_SIZE) {
      const view = new DataView(
        this.buffer.buffer,
        this.buffer.byteOffset + offset,
        this.buffer.byteLength - offset,
      );
      const magic = view.getUint16(0, false);
      if (magic !== PROTOCOL_MAGIC) {
        this.buffer = new Uint8Array(0);
        throw new Error(`Stream desynchronized: bad magic 0x${magic.toString(16)}`);
      }
      const length = view.getUint32(12, false);
      if (length > MAX_PAYLOAD_SIZE) {
        this.buffer = new Uint8Array(0);
        throw new Error(`Stream desynchronized: payload too large (${length})`);
      }
      const frameSize = HEADER_SIZE + length;
      if (this.buffer.byteLength - offset < frameSize) {
        break;
      }

      const type = view.getUint8(2);
      const flags = view.getUint8(3);
      const ptsUs = view.getBigUint64(4, false);
      const payload = this.buffer.slice(offset + HEADER_SIZE, offset + frameSize);
      packets.push({ type, flags, ptsUs, payload });
      offset += frameSize;
    }

    if (offset > 0) {
      this.buffer = this.buffer.slice(offset);
    }
    return packets;
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
  }
}

export function encodeTouchPayload(
  action: TouchActionValue,
  pointerId: number,
  xNorm: number,
  yNorm: number,
  pressure = 1.0,
): Uint8Array {
  const buf = new Uint8Array(14);
  const view = new DataView(buf.buffer);
  view.setUint8(0, action);
  view.setUint8(1, pointerId & 0xff);
  view.setFloat32(2, clamp01(xNorm), false);
  view.setFloat32(6, clamp01(yNorm), false);
  view.setFloat32(10, clamp01(pressure), false);
  return buf;
}

export function decodeTouchPayload(payload: Uint8Array): {
  action: number;
  pointerId: number;
  xNorm: number;
  yNorm: number;
  pressure: number;
} {
  if (payload.byteLength !== 14) {
    throw new Error(`Expected 14-byte touch payload, got ${payload.byteLength}`);
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return {
    action: view.getUint8(0),
    pointerId: view.getUint8(1),
    xNorm: clamp01(view.getFloat32(2, false)),
    yNorm: clamp01(view.getFloat32(6, false)),
    pressure: clamp01(view.getFloat32(10, false)),
  };
}

export function encodeKeyPayload(
  action: 0 | 1,
  keyCode: number,
  metaState = 0,
): Uint8Array {
  const buf = new Uint8Array(10);
  const view = new DataView(buf.buffer);
  view.setUint8(0, action);
  view.setUint8(1, 0);
  view.setUint32(2, keyCode >>> 0, false);
  view.setUint32(6, metaState >>> 0, false);
  return buf;
}

export function decodeKeyPayload(payload: Uint8Array): {
  action: number;
  keyCode: number;
  metaState: number;
} {
  if (payload.byteLength !== 10) {
    throw new Error(`Expected 10-byte key payload, got ${payload.byteLength}`);
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return {
    action: view.getUint8(0),
    keyCode: view.getUint32(2, false),
    metaState: view.getUint32(6, false),
  };
}

export function encodeScrollPayload(
  xNorm: number,
  yNorm: number,
  deltaX: number,
  deltaY: number,
): Uint8Array {
  const buf = new Uint8Array(16);
  const view = new DataView(buf.buffer);
  view.setFloat32(0, clamp01(xNorm), false);
  view.setFloat32(4, clamp01(yNorm), false);
  view.setFloat32(8, deltaX, false);
  view.setFloat32(12, deltaY, false);
  return buf;
}

export function decodeScrollPayload(payload: Uint8Array): {
  xNorm: number;
  yNorm: number;
  deltaX: number;
  deltaY: number;
} {
  if (payload.byteLength !== 16) {
    throw new Error(`Expected 16-byte scroll payload, got ${payload.byteLength}`);
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return {
    xNorm: clamp01(view.getFloat32(0, false)),
    yNorm: clamp01(view.getFloat32(4, false)),
    deltaX: view.getFloat32(8, false),
    deltaY: view.getFloat32(12, false),
  };
}

export function encodeSystemPayload(action: SystemActionValue): Uint8Array {
  return new Uint8Array([action & 0xff]);
}

export function encodeHeartbeatPayload(epochMs: number): Uint8Array {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, BigInt(Math.max(0, Math.trunc(epochMs))), false);
  return buf;
}

export function decodeHeartbeatPayload(payload: Uint8Array): number {
  if (payload.byteLength < 8) return 0;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return Number(view.getBigUint64(0, false));
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

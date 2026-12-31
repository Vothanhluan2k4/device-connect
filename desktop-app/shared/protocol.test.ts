import { describe, expect, it } from 'vitest';
import {
  PacketFlags,
  PacketStreamDecoder,
  PacketType,
  TouchAction,
  decodeHeartbeatPayload,
  decodeKeyPayload,
  decodeScrollPayload,
  decodeSinglePacket,
  decodeTouchPayload,
  encodeHeartbeatPayload,
  encodeKeyPayload,
  encodePacket,
  encodeScrollPayload,
  encodeTouchPayload,
} from './protocol';

describe('Wire Protocol v1', () => {
  it('matches golden heartbeat test vector byte-for-byte with Android Kotlin codec', () => {
    const payload = encodeHeartbeatPayload(1_700_000_000_000);
    const raw = encodePacket({
      type: PacketType.HEARTBEAT,
      flags: PacketFlags.NONE,
      ptsUs: 0n,
      payload,
    });

    const expected = new Uint8Array([
      0x55, 0x4d, 0xff, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x08,
      0x00, 0x00, 0x01, 0x8b, 0xcf, 0xe5, 0x68, 0x00,
    ]);

    expect(Array.from(raw)).toEqual(Array.from(expected));

    const decoded = decodeSinglePacket(raw);
    expect(decoded.type).toBe(PacketType.HEARTBEAT);
    expect(decodeHeartbeatPayload(decoded.payload)).toBe(1_700_000_000_000);
  });

  it('deframes arbitrarily fragmented and coalesced TCP chunks', () => {
    const p1 = encodePacket({
      type: PacketType.VIDEO_CONFIG,
      flags: PacketFlags.NONE,
      ptsUs: 100n,
      payload: new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f]),
    });
    const p2 = encodePacket({
      type: PacketType.VIDEO_FRAME,
      flags: PacketFlags.KEYFRAME,
      ptsUs: 16667n,
      payload: new Uint8Array([0, 0, 0, 1, 0x65, 0x88, 0x99]),
    });

    const stream = new Uint8Array(p1.length + p2.length);
    stream.set(p1, 0);
    stream.set(p2, p1.length);

    const decoder = new PacketStreamDecoder();
    const out = [];
    // Push 3 bytes at a time to stress partial header & payload boundaries
    for (let i = 0; i < stream.length; i += 3) {
      out.push(...decoder.push(stream.slice(i, i + 3)));
    }

    expect(out).toHaveLength(2);
    expect(out[0].type).toBe(PacketType.VIDEO_CONFIG);
    expect(out[0].ptsUs).toBe(100n);
    expect(out[1].type).toBe(PacketType.VIDEO_FRAME);
    expect(out[1].flags).toBe(PacketFlags.KEYFRAME);
    expect(out[1].ptsUs).toBe(16667n);
  });

  it('round-trips touch, key, and scroll binary control payloads', () => {
    const touch = decodeTouchPayload(encodeTouchPayload(TouchAction.MOVE, 0, 0.35, 0.72, 0.8));
    expect(touch.action).toBe(TouchAction.MOVE);
    expect(touch.xNorm).toBeCloseTo(0.35, 4);
    expect(touch.yNorm).toBeCloseTo(0.72, 4);

    const key = decodeKeyPayload(encodeKeyPayload(0, 66, 1));
    expect(key).toEqual({ action: 0, keyCode: 66, metaState: 1 });

    const scroll = decodeScrollPayload(encodeScrollPayload(0.5, 0.5, -0.2, 0.6));
    expect(scroll.xNorm).toBeCloseTo(0.5, 4);
    expect(scroll.deltaX).toBeCloseTo(-0.2, 4);
    expect(scroll.deltaY).toBeCloseTo(0.6, 4);
  });
});

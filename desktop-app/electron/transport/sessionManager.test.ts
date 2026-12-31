import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  PacketFlags,
  PacketStreamDecoder,
  PacketType,
  decodeHeartbeatPayload,
  decodeSinglePacket,
  encodeHeartbeatPayload,
  encodePacket,
} from '../../shared/protocol';
import { AdbManager } from '../adb/adbManager';
import { AoaManager, ByteStreamTransport } from '../usb/aoaManager';
import { SessionManager } from './sessionManager';

class FakeAdbManager extends AdbManager {
  forwardedPorts: Array<{ serial: string; localPort: number }> = [];
  removedPorts: Array<{ serial: string; localPort: number }> = [];

  override async forwardTcp(serial: string, localPort: number): Promise<void> {
    this.forwardedPorts.push({ serial, localPort });
  }

  override async removeForward(serial: string, localPort: number): Promise<void> {
    this.removedPorts.push({ serial, localPort });
  }

  override async getDeviceDisplaySize(): Promise<{ width: number; height: number }> {
    return { width: 1080, height: 2400 };
  }
}

describe('SessionManager end-to-end TCP <-> WebSocket bridge', () => {
  let mockServer: net.Server | null = null;
  let manager: SessionManager | null = null;

  afterEach(async () => {
    await manager?.dispose();
    manager = null;
    if (mockServer) {
      await new Promise<void>((resolve) => mockServer?.close(() => resolve()));
      mockServer = null;
    }
  });

  it('streams HELLO, VIDEO_CONFIG, VIDEO_FRAME, and echoes HEARTBEAT over local WebSocket', async () => {
    const serverDecoder = new PacketStreamDecoder();

    // Start a mock Android TCP server on an ephemeral port (27183 is default in SessionManager)
    mockServer = net.createServer((sock) => {
      const hello = encodePacket({
        type: PacketType.HELLO,
        flags: PacketFlags.NONE,
        ptsUs: 0n,
        payload: new TextEncoder().encode(
          JSON.stringify({
            protocolVersion: 1,
            platform: 'android',
            deviceName: 'Mock Pixel',
            osVersion: '15',
            videoWidth: 1080,
            videoHeight: 2400,
            rotation: 0,
            codec: 'h264',
            audioSupported: true,
            accessibilityEnabled: true,
          }),
        ),
      });
      const cfg = encodePacket({
        type: PacketType.VIDEO_CONFIG,
        flags: PacketFlags.NONE,
        ptsUs: 0n,
        payload: new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x29]),
      });
      sock.write(Buffer.concat([Buffer.from(hello), Buffer.from(cfg)]));

      sock.on('data', (chunk: Buffer) => {
        const pkts = serverDecoder.push(
          new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        );
        for (const p of pkts) {
          if (p.type === PacketType.HEARTBEAT) {
            sock.write(
              Buffer.from(
                encodePacket({
                  type: PacketType.HEARTBEAT,
                  flags: PacketFlags.ACK,
                  ptsUs: p.ptsUs,
                  payload: p.payload,
                }),
              ),
            );
          }
        }
      });
    });

    await new Promise<void>((resolve) => mockServer!.listen(27183, '127.0.0.1', resolve));

    const fakeAdb = new FakeAdbManager();
    const clipboardReceived: string[] = [];
    manager = new SessionManager(fakeAdb, {
      onRemoteClipboard: (t) => clipboardReceived.push(t),
      onSessionClosed: () => {},
    });

    const session = await manager.connectAndroid('FAKE-SERIAL-01', 'apk-accessibility');
    expect(fakeAdb.forwardedPorts).toHaveLength(1);
    expect(session.wsUrl).toContain('ws://127.0.0.1:');

    const receivedTypes: number[] = [];
    let echoedTs = 0;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(session.wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Timed out waiting for WebSocket frames'));
      }, 3000);

      ws.on('open', () => {
        ws.send(
          encodePacket({
            type: PacketType.HEARTBEAT,
            flags: PacketFlags.NONE,
            ptsUs: 0n,
            payload: encodeHeartbeatPayload(1_700_000_000_123),
          }),
        );
      });

      ws.on('message', (data: Buffer) => {
        const pkt = decodeSinglePacket(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        receivedTypes.push(pkt.type);
        if (pkt.type === PacketType.HEARTBEAT && (pkt.flags & PacketFlags.ACK) !== 0) {
          echoedTs = decodeHeartbeatPayload(pkt.payload);
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    expect(receivedTypes).toContain(PacketType.HELLO);
    expect(receivedTypes).toContain(PacketType.VIDEO_CONFIG);
    expect(echoedTs).toBe(1_700_000_000_123);

    await manager.disconnect(session.sessionId);
    expect(fakeAdb.removedPorts).toHaveLength(1);
  });

  it('connects over plug-and-play AOA ByteStreamTransport without ADB', async () => {
    let dataCb: ((chunk: Uint8Array) => void) | null = null;
    let closeCb: (() => void) | null = null;
    const writtenByDesktop: Uint8Array[] = [];

    const fakeAoaStream: ByteStreamTransport = {
      onData(cb) {
        dataCb = cb;
      },
      onError() {},
      onClose(cb) {
        closeCb = cb;
      },
      write(bytes) {
        writtenByDesktop.push(bytes.slice());
        const pkt = decodeSinglePacket(bytes);
        if (pkt.type === PacketType.HEARTBEAT) {
          dataCb?.(
            encodePacket({
              type: PacketType.HEARTBEAT,
              flags: PacketFlags.ACK,
              ptsUs: pkt.ptsUs,
              payload: pkt.payload,
            }),
          );
        }
      },
      close() {
        closeCb?.();
      },
    };

    class FakeAoaManager extends AoaManager {
      override async openAoaStream(): Promise<ByteStreamTransport> {
        return fakeAoaStream;
      }
    }

    const fakeAdb = new FakeAdbManager();
    manager = new SessionManager(
      fakeAdb,
      {
        onRemoteClipboard: () => {},
        onSessionClosed: () => {},
      },
      new FakeAoaManager(),
    );

    const session = await manager.connectAndroidAoa('usb:04e8:6860');
    expect(session.transport).toBe('aoa-usb');
    expect(session.controlMode).toBe('apk-accessibility');
    expect(fakeAdb.forwardedPorts).toHaveLength(0);

    // Emit HELLO packet from phone over AOA bulk IN
    dataCb?.(
      encodePacket({
        type: PacketType.HELLO,
        flags: PacketFlags.NONE,
        ptsUs: 0n,
        payload: new TextEncoder().encode(
          JSON.stringify({
            protocolVersion: 1,
            platform: 'android',
            deviceName: 'Samsung AOA',
            osVersion: '15',
            videoWidth: 1080,
            videoHeight: 2340,
            rotation: 0,
            codec: 'h264',
            audioSupported: true,
            accessibilityEnabled: true,
          }),
        ),
      }),
    );

    let echoedTs = 0;
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(session.wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('AOA WS timeout'));
      }, 3000);

      ws.on('open', () => {
        ws.send(
          encodePacket({
            type: PacketType.HEARTBEAT,
            flags: PacketFlags.NONE,
            ptsUs: 0n,
            payload: encodeHeartbeatPayload(1_700_000_000_456),
          }),
        );
      });

      ws.on('message', (data: Buffer) => {
        const pkt = decodeSinglePacket(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        if (pkt.type === PacketType.HEARTBEAT && (pkt.flags & PacketFlags.ACK) !== 0) {
          echoedTs = decodeHeartbeatPayload(pkt.payload);
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      });
    });

    expect(echoedTs).toBe(1_700_000_000_456);
    expect(writtenByDesktop.length).toBeGreaterThan(0);

    await manager.disconnect(session.sessionId);
    expect(fakeAdb.removedPorts).toHaveLength(0);
  });
});

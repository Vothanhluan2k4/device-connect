import net from 'node:net';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ControlMode,
  DEFAULT_DEVICE_PORT,
  DeviceHelloPayload,
  PacketFlags,
  PacketStreamDecoder,
  PacketType,
  SessionInfo,
  WirePacket,
  decodeSinglePacket,
  encodePacket,
} from '../../shared/protocol';
import { AdbManager } from '../adb/adbManager';
import { AdbInputBridge } from '../adb/adbInputBridge';
import { Mp4Recorder } from '../recorder/mp4Recorder';

interface ActiveSession {
  sessionId: string;
  deviceId: string;
  platform: 'android' | 'ios';
  localPort: number;
  controlMode: ControlMode;
  socket: net.Socket;
  decoder: PacketStreamDecoder;
  inputBridge: AdbInputBridge;
  recorder: Mp4Recorder;
  wsClients: Set<WebSocket>;
  lastHelloRaw: Uint8Array | null;
  lastVideoConfigRaw: Uint8Array | null;
  lastVideoConfigPayload: Uint8Array | null;
  lastAudioConfigRaw: Uint8Array | null;
  codec: 'h264' | 'h265';
  fps: number;
  closed: boolean;
}

export interface SessionCallbacks {
  onRemoteClipboard: (text: string) => void;
  onSessionClosed: (sessionId: string, reason: string) => void;
}

export class SessionManager {
  private readonly sessions = new Map<string, ActiveSession>();
  private wss: WebSocketServer | null = null;
  private wsPort = 0;
  private nextLocalPort = DEFAULT_DEVICE_PORT;

  constructor(
    private readonly adb: AdbManager,
    private readonly callbacks: SessionCallbacks,
  ) {}

  async startHub(): Promise<number> {
    if (this.wss) return this.wsPort;
    return new Promise<number>((resolve, reject) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
      wss.once('error', reject);
      wss.once('listening', () => {
        const addr = wss.address();
        this.wsPort = typeof addr === 'object' && addr ? addr.port : 0;
        this.wss = wss;
        resolve(this.wsPort);
      });

      wss.on('connection', (ws, req) => {
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.wsPort}`);
        const sessionId = url.searchParams.get('sessionId') ?? '';
        const session = this.sessions.get(sessionId);
        if (!session || session.closed) {
          ws.close(1008, 'Unknown session');
          return;
        }

        session.wsClients.add(ws);

        // Immediately hydrate newly attached viewport with HELLO + SPS/PPS + Audio Config
        if (session.lastHelloRaw) ws.send(session.lastHelloRaw);
        if (session.lastVideoConfigRaw) ws.send(session.lastVideoConfigRaw);
        if (session.lastAudioConfigRaw) ws.send(session.lastAudioConfigRaw);

        // Ask Android encoder for an instant IDR keyframe
        this.writeToDevice(session, {
          type: PacketType.REQUEST_KEYFRAME,
          flags: PacketFlags.NONE,
          ptsUs: 0n,
          payload: new Uint8Array(0),
        });

        ws.on('message', (data, isBinary) => {
          if (!isBinary) return;
          const bytes = Buffer.isBuffer(data)
            ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
            : new Uint8Array(data as ArrayBuffer);
          this.handleRendererMessage(session, bytes);
        });

        ws.on('close', () => {
          session.wsClients.delete(ws);
        });
      });
    });
  }

  async connectAndroid(
    serial: string,
    controlMode: ControlMode = 'adb-hybrid',
  ): Promise<SessionInfo> {
    await this.startHub();

    // Reuse existing session if already connected to the same device
    for (const existing of this.sessions.values()) {
      if (existing.deviceId === serial && !existing.closed) {
        return this.toSessionInfo(existing);
      }
    }

    const localPort = this.allocateLocalPort();
    await this.adb.forwardTcp(serial, localPort, DEFAULT_DEVICE_PORT);

    let socket: net.Socket;
    try {
      socket = await this.connectTcpWithRetry('127.0.0.1', localPort, 6, 350);
    } catch (err) {
      await this.adb.removeForward(serial, localPort);
      throw new Error(
        `Could not connect to Device Connect Android app on ${serial} (port ${localPort}). ` +
          `Make sure the app is running and "Start USB Mirror" is active. (${(err as Error).message})`,
      );
    }

    socket.setNoDelay(true);

    const sessionId = crypto.randomUUID();
    const inputBridge = new AdbInputBridge(this.adb, serial);
    const displaySize = await this.adb.getDeviceDisplaySize(serial);
    if (displaySize) {
      inputBridge.updateScreenSize(displaySize.width, displaySize.height);
    }

    const session: ActiveSession = {
      sessionId,
      deviceId: serial,
      platform: 'android',
      localPort,
      controlMode,
      socket,
      decoder: new PacketStreamDecoder(),
      inputBridge,
      recorder: new Mp4Recorder(),
      wsClients: new Set(),
      lastHelloRaw: null,
      lastVideoConfigRaw: null,
      lastVideoConfigPayload: null,
      lastAudioConfigRaw: null,
      codec: 'h264',
      fps: 60,
      closed: false,
    };

    this.sessions.set(sessionId, session);

    socket.on('data', (chunk: Buffer) => {
      try {
        const packets = session.decoder.push(
          new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        );
        for (const pkt of packets) {
          this.handleDevicePacket(session, pkt);
        }
      } catch (err) {
        this.disconnect(sessionId, `Protocol error: ${(err as Error).message}`).catch(() => {});
      }
    });

    socket.on('error', (err) => {
      this.disconnect(sessionId, `USB socket error: ${err.message}`).catch(() => {});
    });

    socket.on('close', () => {
      if (!session.closed) {
        this.disconnect(sessionId, 'Device disconnected').catch(() => {});
      }
    });

    return this.toSessionInfo(session);
  }

  setControlMode(sessionId: string, mode: ControlMode): SessionInfo | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.controlMode = mode;
    return this.toSessionInfo(session);
  }

  startRecording(sessionId: string, outputFilePath: string): string {
    const session = this.sessions.get(sessionId);
    if (!session || session.closed) {
      throw new Error('No active session to record');
    }
    session.recorder.start(
      outputFilePath,
      session.codec,
      session.fps,
      session.lastVideoConfigPayload,
    );
    this.writeToDevice(session, {
      type: PacketType.REQUEST_KEYFRAME,
      flags: PacketFlags.NONE,
      ptsUs: 0n,
      payload: new Uint8Array(0),
    });
    return outputFilePath;
  }

  async stopRecording(sessionId: string): Promise<string | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    return session.recorder.stop();
  }

  async disconnect(sessionId: string, reason = 'Closed by user'): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || session.closed) return;
    session.closed = true;
    this.sessions.delete(sessionId);

    await session.recorder.stop().catch(() => null);
    session.socket.destroy();

    for (const ws of session.wsClients) {
      try {
        ws.close(1000, reason);
      } catch {
        // ignore
      }
    }
    session.wsClients.clear();

    if (session.platform === 'android') {
      await this.adb.removeForward(session.deviceId, session.localPort);
    }
    this.callbacks.onSessionClosed(sessionId, reason);
  }

  async dispose(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.all(ids.map((id) => this.disconnect(id, 'App shutting down')));
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss?.close(() => resolve()));
      this.wss = null;
    }
  }

  private handleDevicePacket(session: ActiveSession, pkt: WirePacket): void {
    const raw = encodePacket(pkt);

    switch (pkt.type) {
      case PacketType.HELLO: {
        session.lastHelloRaw = raw;
        try {
          const hello = JSON.parse(Buffer.from(pkt.payload).toString('utf8')) as DeviceHelloPayload;
          if (hello.videoWidth > 0 && hello.videoHeight > 0) {
            session.inputBridge.updateScreenSize(hello.videoWidth, hello.videoHeight);
          }
          if (hello.codec === 'h265' || hello.codec === 'h264') {
            session.codec = hello.codec;
          }
        } catch {
          // ignore malformed metadata
        }
        break;
      }
      case PacketType.VIDEO_CONFIG: {
        session.lastVideoConfigRaw = raw;
        session.lastVideoConfigPayload = pkt.payload;
        session.codec = (pkt.flags & PacketFlags.CODEC_HEVC) !== 0 ? 'h265' : 'h264';
        break;
      }
      case PacketType.AUDIO_CONFIG: {
        session.lastAudioConfigRaw = raw;
        break;
      }
      case PacketType.VIDEO_FRAME: {
        if (session.recorder.isRecording()) {
          const isKeyframe = (pkt.flags & PacketFlags.KEYFRAME) !== 0;
          session.recorder.writeVideoFrame(pkt.payload, isKeyframe);
        }
        break;
      }
      case PacketType.CLIPBOARD_SYNC: {
        const text = Buffer.from(pkt.payload).toString('utf8');
        if (text) this.callbacks.onRemoteClipboard(text);
        break;
      }
    }

    for (const ws of session.wsClients) {
      if (ws.readyState === WebSocket.OPEN) {
        // Avoid piling up stale video frames if renderer is temporarily paused
        if (pkt.type === PacketType.VIDEO_FRAME && ws.bufferedAmount > 2 * 1024 * 1024) {
          continue;
        }
        ws.send(raw);
      }
    }
  }

  private handleRendererMessage(session: ActiveSession, rawBytes: Uint8Array): void {
    let pkt: WirePacket;
    try {
      pkt = decodeSinglePacket(rawBytes);
    } catch {
      return;
    }

    if (pkt.type === PacketType.STREAM_CONFIG) {
      try {
        const cfg = JSON.parse(Buffer.from(pkt.payload).toString('utf8')) as {
          requestedFps?: number;
        };
        if (cfg.requestedFps) session.fps = cfg.requestedFps;
      } catch {
        // ignore
      }
      this.writeToDevice(session, pkt);
      return;
    }

    const isControl =
      pkt.type === PacketType.CONTROL_TOUCH ||
      pkt.type === PacketType.CONTROL_KEY ||
      pkt.type === PacketType.CONTROL_SCROLL ||
      pkt.type === PacketType.CONTROL_TEXT ||
      pkt.type === PacketType.CONTROL_SYSTEM;

    if (isControl && session.platform === 'android' && session.controlMode === 'adb-hybrid') {
      switch (pkt.type) {
        case PacketType.CONTROL_TOUCH:
          session.inputBridge.handleTouch(pkt.payload);
          return;
        case PacketType.CONTROL_SCROLL:
          session.inputBridge.handleScroll(pkt.payload);
          return;
        case PacketType.CONTROL_KEY:
          session.inputBridge.handleKey(pkt.payload);
          return;
        case PacketType.CONTROL_SYSTEM:
          if (pkt.payload.byteLength > 0) {
            session.inputBridge.handleSystemAction(pkt.payload[0]);
          }
          return;
        case PacketType.CONTROL_TEXT: {
          const text = Buffer.from(pkt.payload).toString('utf8');
          if (/^[\x20-\x7E]+$/.test(text)) {
            session.inputBridge.handleText(text);
          } else {
            // Non-ASCII (e.g., Vietnamese): sync to Android clipboard and send Ctrl+V / paste
            this.writeToDevice(session, {
              type: PacketType.CLIPBOARD_SYNC,
              flags: PacketFlags.NONE,
              ptsUs: 0n,
              payload: pkt.payload,
            });
            session.inputBridge.handleKey(
              new Uint8Array([0, 0, 0, 0, 0, 279, 0, 0, 0, 0]), // KEYCODE_PASTE = 279
            );
          }
          return;
        }
      }
    }

    this.writeToDevice(session, pkt);
  }

  private writeToDevice(session: ActiveSession, pkt: WirePacket): void {
    if (session.closed || session.socket.destroyed) return;
    try {
      session.socket.write(Buffer.from(encodePacket(pkt)));
    } catch {
      // ignore transient write errors; close handler cleans up
    }
  }

  private allocateLocalPort(): number {
    const used = new Set(Array.from(this.sessions.values()).map((s) => s.localPort));
    while (used.has(this.nextLocalPort)) {
      this.nextLocalPort++;
      if (this.nextLocalPort > 28000) this.nextLocalPort = DEFAULT_DEVICE_PORT;
    }
    const chosen = this.nextLocalPort;
    this.nextLocalPort++;
    return chosen;
  }

  private async connectTcpWithRetry(
    host: string,
    port: number,
    attempts: number,
    delayMs: number,
  ): Promise<net.Socket> {
    let lastError: Error = new Error('Connection failed');
    for (let i = 0; i < attempts; i++) {
      try {
        return await new Promise<net.Socket>((resolve, reject) => {
          const sock = net.connect({ host, port });
          const timer = setTimeout(() => {
            sock.destroy();
            reject(new Error('TCP connect timeout'));
          }, 1500);
          sock.once('connect', () => {
            clearTimeout(timer);
            resolve(sock);
          });
          sock.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        });
      } catch (err) {
        lastError = err as Error;
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw lastError;
  }

  private toSessionInfo(session: ActiveSession): SessionInfo {
    return {
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      platform: session.platform,
      wsUrl: `ws://127.0.0.1:${this.wsPort}/?sessionId=${encodeURIComponent(session.sessionId)}`,
      localPort: session.localPort,
      controlMode: session.controlMode,
      recordingPath: session.recorder.getOutputPath(),
    };
  }
}

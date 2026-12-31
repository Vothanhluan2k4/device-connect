import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DeviceHelloPayload,
  PacketFlags,
  PacketType,
  StreamSettings,
  SystemActionValue,
  TouchActionValue,
  decodeHeartbeatPayload,
  decodeSinglePacket,
  encodeHeartbeatPayload,
  encodeKeyPayload,
  encodePacket,
  encodeScrollPayload,
  encodeSystemPayload,
  encodeTouchPayload,
} from '@shared/protocol';
import { VideoDecoderStats, VideoStreamDecoder } from '../decoder/videoDecoder';
import { AudioStreamConfig, OpusAudioPlayer } from '../decoder/audioPlayer';

export interface MirrorTelemetry extends VideoDecoderStats {
  rttMs: number | null;
  connected: boolean;
  audioActive: boolean;
  deviceHello: DeviceHelloPayload | null;
  error: string | null;
}

const INITIAL_TELEMETRY: MirrorTelemetry = {
  fps: 0,
  width: 0,
  height: 0,
  codec: 'H.264',
  droppedFrames: 0,
  rttMs: null,
  connected: false,
  audioActive: false,
  deviceHello: null,
  error: null,
};

export function useMirrorStream(
  wsUrl: string | null,
  canvasRef: React.RefObject<HTMLCanvasElement>,
) {
  const [telemetry, setTelemetry] = useState<MirrorTelemetry>(INITIAL_TELEMETRY);
  const wsRef = useRef<WebSocket | null>(null);
  const videoDecoderRef = useRef<VideoStreamDecoder | null>(null);
  const audioPlayerRef = useRef<OpusAudioPlayer | null>(null);

  const sendRawPacket = useCallback((type: number, payload: Uint8Array, flags = PacketFlags.NONE) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      encodePacket({
        type,
        flags,
        ptsUs: 0n,
        payload,
      }),
    );
  }, []);

  const requestKeyframe = useCallback(() => {
    sendRawPacket(PacketType.REQUEST_KEYFRAME, new Uint8Array(0));
  }, [sendRawPacket]);

  useEffect(() => {
    if (!wsUrl) {
      setTelemetry(INITIAL_TELEMETRY);
      return;
    }

    const audioPlayer = new OpusAudioPlayer();
    audioPlayerRef.current = audioPlayer;

    const videoDecoder = new VideoStreamDecoder(
      (frame: VideoFrame) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
          canvas.width = frame.displayWidth;
          canvas.height = frame.displayHeight;
        }
        const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
        ctx?.drawImage(frame, 0, 0);
      },
      (stats) => {
        setTelemetry((prev) => ({ ...prev, ...stats }));
      },
      () => {
        sendRawPacket(PacketType.REQUEST_KEYFRAME, new Uint8Array(0));
      },
      (errMsg: string | null) => {
        setTelemetry((prev) => (prev.error === errMsg ? prev : { ...prev, error: errMsg }));
      },
    );
    videoDecoderRef.current = videoDecoder;

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    let pingTimer: number | null = null;

    ws.onopen = () => {
      setTelemetry((prev) => ({ ...prev, connected: true, error: null }));
      pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            encodePacket({
              type: PacketType.HEARTBEAT,
              flags: PacketFlags.NONE,
              ptsUs: 0n,
              payload: encodeHeartbeatPayload(Date.now()),
            }),
          );
        }
      }, 1500);
    };

    ws.onmessage = (evt: MessageEvent<ArrayBuffer>) => {
      if (!(evt.data instanceof ArrayBuffer)) return;
      let pkt;
      try {
        pkt = decodeSinglePacket(new Uint8Array(evt.data));
      } catch {
        return;
      }

      switch (pkt.type) {
        case PacketType.HELLO: {
          try {
            const text = new TextDecoder().decode(pkt.payload);
            const hello = JSON.parse(text) as DeviceHelloPayload;
            if ((pkt.flags & PacketFlags.ORIENTATION_CHANGED) !== 0) {
              videoDecoder.resetForOrientationChange();
            }
            setTelemetry((prev) => ({
              ...prev,
              deviceHello: hello,
              width: hello.videoWidth || prev.width,
              height: hello.videoHeight || prev.height,
            }));
          } catch {
            // ignore
          }
          break;
        }
        case PacketType.VIDEO_CONFIG: {
          const isHevc = (pkt.flags & PacketFlags.CODEC_HEVC) !== 0;
          videoDecoder.configure(pkt.payload, isHevc);
          break;
        }
        case PacketType.VIDEO_FRAME: {
          const isKeyframe = (pkt.flags & PacketFlags.KEYFRAME) !== 0;
          videoDecoder.decode(pkt.payload, pkt.ptsUs, isKeyframe);
          break;
        }
        case PacketType.AUDIO_CONFIG: {
          try {
            const cfg = JSON.parse(new TextDecoder().decode(pkt.payload)) as AudioStreamConfig;
            audioPlayer.configure(cfg);
            setTelemetry((prev) => ({ ...prev, audioActive: true }));
          } catch {
            // ignore
          }
          break;
        }
        case PacketType.AUDIO_FRAME: {
          audioPlayer.decode(pkt.payload, pkt.ptsUs);
          break;
        }
        case PacketType.HEARTBEAT: {
          if ((pkt.flags & PacketFlags.ACK) !== 0) {
            const sentMs = decodeHeartbeatPayload(pkt.payload);
            if (sentMs > 0) {
              const rtt = Math.max(0, Date.now() - sentMs);
              setTelemetry((prev) => ({ ...prev, rttMs: rtt }));
            }
          }
          break;
        }
      }
    };

    ws.onerror = () => {
      setTelemetry((prev) => ({ ...prev, error: 'Local stream WebSocket connection failed' }));
    };

    ws.onclose = () => {
      setTelemetry((prev) => ({ ...prev, connected: false, audioActive: false }));
    };

    return () => {
      if (pingTimer !== null) window.clearInterval(pingTimer);
      ws.close();
      wsRef.current = null;
      videoDecoder.destroy();
      videoDecoderRef.current = null;
      audioPlayer.destroy();
      audioPlayerRef.current = null;
    };
  }, [wsUrl, canvasRef, sendRawPacket]);

  const sendTouch = useCallback(
    (action: TouchActionValue, xNorm: number, yNorm: number, pointerId = 0, pressure = 1.0) => {
      sendRawPacket(
        PacketType.CONTROL_TOUCH,
        encodeTouchPayload(action, pointerId, xNorm, yNorm, pressure),
      );
    },
    [sendRawPacket],
  );

  const sendScroll = useCallback(
    (xNorm: number, yNorm: number, deltaX: number, deltaY: number) => {
      sendRawPacket(PacketType.CONTROL_SCROLL, encodeScrollPayload(xNorm, yNorm, deltaX, deltaY));
    },
    [sendRawPacket],
  );

  const sendKey = useCallback(
    (action: 0 | 1, keyCode: number, metaState = 0) => {
      sendRawPacket(PacketType.CONTROL_KEY, encodeKeyPayload(action, keyCode, metaState));
    },
    [sendRawPacket],
  );

  const sendText = useCallback(
    (text: string) => {
      sendRawPacket(PacketType.CONTROL_TEXT, new TextEncoder().encode(text));
    },
    [sendRawPacket],
  );

  const sendSystemAction = useCallback(
    (action: SystemActionValue) => {
      sendRawPacket(PacketType.CONTROL_SYSTEM, encodeSystemPayload(action));
    },
    [sendRawPacket],
  );

  const sendClipboard = useCallback(
    (text: string) => {
      sendRawPacket(PacketType.CLIPBOARD_SYNC, new TextEncoder().encode(text));
    },
    [sendRawPacket],
  );

  const sendStreamConfig = useCallback(
    (settings: StreamSettings) => {
      sendRawPacket(
        PacketType.STREAM_CONFIG,
        new TextEncoder().encode(JSON.stringify(settings)),
      );
    },
    [sendRawPacket],
  );

  const setAudioVolume = useCallback((volume: number) => {
    audioPlayerRef.current?.setVolume(volume);
  }, []);

  const setAudioMuted = useCallback((muted: boolean) => {
    audioPlayerRef.current?.setMuted(muted);
  }, []);

  return {
    telemetry,
    requestKeyframe,
    sendTouch,
    sendScroll,
    sendKey,
    sendText,
    sendSystemAction,
    sendClipboard,
    sendStreamConfig,
    setAudioVolume,
    setAudioMuted,
  };
}

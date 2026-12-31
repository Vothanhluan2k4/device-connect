import { concatBytes, extractVideoCodecString } from './annexB';

export interface VideoDecoderStats {
  fps: number;
  width: number;
  height: number;
  codec: string;
  droppedFrames: number;
}

export class VideoStreamDecoder {
  private decoder: VideoDecoder | null = null;
  private codecConfig: Uint8Array | null = null;
  private isHevc = false;
  private waitingForKeyframe = true;
  private codecString = 'avc1.42e029';

  private frameCountWindow = 0;
  private lastFpsTick = performance.now();
  private currentFps = 0;
  private droppedFrames = 0;
  private lastWidth = 0;
  private lastHeight = 0;

  constructor(
    private readonly onFrame: (frame: VideoFrame) => void,
    private readonly onStats: (stats: VideoDecoderStats) => void,
    private readonly onRequestKeyframe: () => void,
    private readonly onError: (message: string) => void,
  ) {}

  configure(configBytes: Uint8Array, isHevc: boolean): void {
    this.codecConfig = configBytes.slice();
    this.isHevc = isHevc;
    this.codecString = extractVideoCodecString(configBytes, isHevc);
    this.waitingForKeyframe = true;

    this.disposeDecoderOnly();

    if (typeof VideoDecoder === 'undefined') {
      this.onError('WebCodecs VideoDecoder is unavailable in this browser runtime.');
      return;
    }

    const decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        const dimsChanged =
          frame.displayWidth !== this.lastWidth || frame.displayHeight !== this.lastHeight;
        this.lastWidth = frame.displayWidth;
        this.lastHeight = frame.displayHeight;
        this.frameCountWindow++;

        const now = performance.now();
        if (dimsChanged || now - this.lastFpsTick >= 500) {
          if (now - this.lastFpsTick >= 500) {
            this.currentFps = Math.round((this.frameCountWindow * 1000) / (now - this.lastFpsTick));
            this.frameCountWindow = 0;
            this.lastFpsTick = now;
          }
          this.emitStats();
        }

        try {
          this.onFrame(frame);
        } finally {
          frame.close();
        }
      },
      error: (err: DOMException) => {
        this.waitingForKeyframe = true;
        this.onError(`VideoDecoder error: ${err.message}`);
        this.onRequestKeyframe();
      },
    });

    // Omit `description` so Chromium operates in Annex-B mode (matching MediaCodec directly)
    decoder.configure({
      codec: this.codecString,
      optimizeForLatency: true,
      hardwareAcceleration: 'prefer-hardware',
    });

    this.decoder = decoder;
    this.emitStats();
  }

  decode(frameBytes: Uint8Array, ptsUs: bigint, isKeyframe: boolean): void {
    const decoder = this.decoder;
    if (!decoder || decoder.state !== 'configured') return;

    if (this.waitingForKeyframe) {
      if (!isKeyframe) return;
      this.waitingForKeyframe = false;
    }

    // Drop stale delta frames if decode queue backs up to keep latency low
    if (decoder.decodeQueueSize > 3 && !isKeyframe) {
      this.droppedFrames++;
      this.waitingForKeyframe = true;
      this.onRequestKeyframe();
      this.emitStats();
      return;
    }

    const chunkBytes = isKeyframe ? concatBytes(this.codecConfig, frameBytes) : frameBytes;

    try {
      const chunk = new EncodedVideoChunk({
        type: isKeyframe ? 'key' : 'delta',
        timestamp: Number(ptsUs),
        data: chunkBytes,
      });
      decoder.decode(chunk);
    } catch (err) {
      this.waitingForKeyframe = true;
      this.onError(`Decode failed: ${(err as Error).message}`);
      this.onRequestKeyframe();
    }
  }

  resetForOrientationChange(): void {
    this.waitingForKeyframe = true;
    this.disposeDecoderOnly();
  }

  destroy(): void {
    this.disposeDecoderOnly();
    this.codecConfig = null;
  }

  private disposeDecoderOnly(): void {
    if (this.decoder) {
      try {
        if (this.decoder.state !== 'closed') {
          this.decoder.close();
        }
      } catch {
        // ignore
      }
      this.decoder = null;
    }
  }

  private emitStats(): void {
    this.onStats({
      fps: this.currentFps,
      width: this.lastWidth,
      height: this.lastHeight,
      codec: this.isHevc ? 'H.265' : 'H.264',
      droppedFrames: this.droppedFrames,
    });
  }
}

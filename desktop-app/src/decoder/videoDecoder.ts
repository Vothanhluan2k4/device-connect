import { concatBytes, containsParameterSets, extractVideoCodecString } from './annexB';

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
  private accelMode: HardwareAcceleration = 'no-preference';
  private consecutiveErrors = 0;
  private lastKeyframeReqMs = 0;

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
    private readonly onError: (message: string | null) => void,
  ) {}

  configure(configBytes: Uint8Array, isHevc: boolean): void {
    this.codecConfig = configBytes.slice();
    this.isHevc = isHevc;
    this.codecString = extractVideoCodecString(configBytes, isHevc);
    this.waitingForKeyframe = true;
    this.consecutiveErrors = 0;
    this.accelMode = 'no-preference';

    this.onError(null);
    this.createAndConfigureDecoder();
  }

  decode(frameBytes: Uint8Array, ptsUs: bigint, isKeyframe: boolean): void {
    if (!this.decoder || this.decoder.state !== 'configured') {
      if (this.codecConfig && isKeyframe) {
        this.createAndConfigureDecoder();
      } else {
        return;
      }
    }

    const decoder = this.decoder;
    if (!decoder || decoder.state !== 'configured') return;

    if (this.waitingForKeyframe) {
      if (!isKeyframe) return;
      this.waitingForKeyframe = false;
    }

    // Drop stale delta frames if decode queue backs up to keep latency low
    if (decoder.decodeQueueSize > 8 && !isKeyframe) {
      this.droppedFrames++;
      this.waitingForKeyframe = true;
      this.requestKeyframeThrottled();
      this.emitStats();
      return;
    }

    const chunkBytes =
      isKeyframe && this.codecConfig && !containsParameterSets(frameBytes, this.isHevc)
        ? concatBytes(this.codecConfig, frameBytes)
        : frameBytes;

    try {
      const chunk = new EncodedVideoChunk({
        type: isKeyframe ? 'key' : 'delta',
        timestamp: Number(ptsUs),
        data: chunkBytes,
      });
      decoder.decode(chunk);
    } catch (err) {
      this.handleDecodeFailure((err as Error).message);
    }
  }

  resetForOrientationChange(): void {
    this.waitingForKeyframe = true;
    this.consecutiveErrors = 0;
    this.onError(null);
    this.disposeDecoderOnly();
  }

  destroy(): void {
    this.disposeDecoderOnly();
    this.codecConfig = null;
  }

  private createAndConfigureDecoder(): void {
    this.disposeDecoderOnly();

    if (typeof VideoDecoder === 'undefined') {
      this.onError('Trình giải mã WebCodecs không khả dụng trên hệ thống này.');
      return;
    }

    const decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        if (this.decoder !== decoder) {
          frame.close();
          return;
        }
        if (this.consecutiveErrors > 0) {
          this.consecutiveErrors = 0;
          this.onError(null);
        }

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
        if (this.decoder !== decoder) return;
        this.handleDecodeFailure(err.message || 'Decoding error');
      },
    });

    try {
      // Omit `description` so Chromium operates in Annex-B mode (matching Android MediaCodec)
      decoder.configure({
        codec: this.codecString,
        optimizeForLatency: true,
        hardwareAcceleration: this.accelMode,
      });
      this.decoder = decoder;
      this.waitingForKeyframe = true;
      this.emitStats();
    } catch (err) {
      try {
        decoder.close();
      } catch {
        // ignore
      }
      if (this.accelMode !== 'prefer-software') {
        this.accelMode = 'prefer-software';
        this.createAndConfigureDecoder();
      } else {
        this.onError(`Không thể khởi tạo bộ giải mã video: ${(err as Error).message}`);
      }
    }
  }

  private handleDecodeFailure(reason: string): void {
    this.waitingForKeyframe = true;
    this.consecutiveErrors++;

    // WebCodecs VideoDecoder transitions permanently to 'closed' on error — always recreate it.
    // On high portrait resolutions (e.g. >2048px height like 976x2160), Windows DXVA H.264
    // hardware decoders can fail; fall back automatically to software decoding.
    if (this.accelMode !== 'prefer-software') {
      this.accelMode = 'prefer-software';
    }

    if (this.codecConfig) {
      this.createAndConfigureDecoder();
    } else {
      this.disposeDecoderOnly();
    }

    this.requestKeyframeThrottled();

    // Only show a user-facing banner if recovery fails repeatedly (ignore transient 1-frame switches)
    if (this.consecutiveErrors >= 3) {
      this.onError(`Đang khôi phục luồng hình ảnh (${reason})…`);
    }
  }

  private requestKeyframeThrottled(): void {
    const now = performance.now();
    if (now - this.lastKeyframeReqMs >= 250) {
      this.lastKeyframeReqMs = now;
      this.onRequestKeyframe();
    }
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

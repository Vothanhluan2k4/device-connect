export interface AudioStreamConfig {
  codec: string;
  sampleRate: number;
  channels: number;
}

/**
 * Low-latency Opus audio decoder and WebAudio jitter-controlled player.
 * Keeps scheduled playback lead tightly bounded (40ms target, 140ms hard ceiling)
 * so audio stays lip-synced with video over long sessions.
 */
export class OpusAudioPlayer {
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private decoder: AudioDecoder | null = null;
  private nextPlaybackTime = 0;
  private volume = 0.85;
  private muted = false;
  private sampleRate = 48_000;
  private channels = 2;

  configure(config: AudioStreamConfig): void {
    this.sampleRate = config.sampleRate || 48_000;
    this.channels = config.channels || 2;
    this.disposeDecoderOnly();

    if (typeof AudioDecoder === 'undefined') return;

    if (!this.audioCtx) {
      this.audioCtx = new AudioContext({
        sampleRate: this.sampleRate,
        latencyHint: 'interactive',
      });
      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.gainNode.connect(this.audioCtx.destination);
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const decoder = new AudioDecoder({
      output: (audioData: AudioData) => {
        try {
          this.scheduleAudioData(audioData);
        } finally {
          audioData.close();
        }
      },
      error: () => {
        // Recover quietly on corrupted packet
      },
    });

    decoder.configure({
      codec: 'opus',
      sampleRate: this.sampleRate,
      numberOfChannels: this.channels,
    });

    this.decoder = decoder;
    this.nextPlaybackTime = 0;
  }

  decode(opusBytes: Uint8Array, ptsUs: bigint): void {
    if (!this.decoder || this.decoder.state !== 'configured') return;
    if (this.audioCtx?.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    try {
      const chunk = new EncodedAudioChunk({
        type: 'key',
        timestamp: Number(ptsUs),
        data: opusBytes,
      });
      this.decoder.decode(chunk);
    } catch {
      // Ignore single bad Opus packet
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  destroy(): void {
    this.disposeDecoderOnly();
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.gainNode = null;
    }
  }

  private scheduleAudioData(audioData: AudioData): void {
    const ctx = this.audioCtx;
    const gain = this.gainNode;
    if (!ctx || !gain) return;

    const frames = audioData.numberOfFrames;
    const numCh = audioData.numberOfChannels;
    const buffer = ctx.createBuffer(numCh, frames, audioData.sampleRate);

    for (let ch = 0; ch < numCh; ch++) {
      const channelArr = new Float32Array(frames);
      audioData.copyTo(channelArr, { planeIndex: ch, format: 'f32-planar' });
      buffer.copyToChannel(channelArr, ch);
    }

    const now = ctx.currentTime;
    const targetLead = 0.04; // 40ms jitter buffer
    const maxLead = 0.14; // 140ms ceiling to prevent A/V drift

    if (this.nextPlaybackTime < now || this.nextPlaybackTime - now > maxLead) {
      this.nextPlaybackTime = now + targetLead;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(this.nextPlaybackTime);
    this.nextPlaybackTime += buffer.duration;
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
}

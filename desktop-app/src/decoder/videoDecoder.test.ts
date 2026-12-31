import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoStreamDecoder } from './videoDecoder';

class MockVideoDecoder {
  static instances: MockVideoDecoder[] = [];
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  decodeQueueSize = 0;
  configuredWith: VideoDecoderConfig | null = null;
  readonly init: VideoDecoderInit;

  constructor(init: VideoDecoderInit) {
    this.init = init;
    MockVideoDecoder.instances.push(this);
  }

  configure(config: VideoDecoderConfig): void {
    this.configuredWith = config;
    this.state = 'configured';
  }

  decode(_chunk: EncodedVideoChunk): void {
    // no-op
  }

  close(): void {
    this.state = 'closed';
  }
}

class MockEncodedVideoChunk {
  constructor(public readonly init: EncodedVideoChunkInit) {}
}

describe('VideoStreamDecoder resilience & auto-recovery', () => {
  const origDecoder = globalThis.VideoDecoder;
  const origChunk = globalThis.EncodedVideoChunk;

  afterEach(() => {
    MockVideoDecoder.instances = [];
    globalThis.VideoDecoder = origDecoder;
    globalThis.EncodedVideoChunk = origChunk;
  });

  it('recreates VideoDecoder with software fallback on error and clears error on recovered frame', () => {
    globalThis.VideoDecoder = MockVideoDecoder as unknown as typeof VideoDecoder;
    globalThis.EncodedVideoChunk = MockEncodedVideoChunk as unknown as typeof EncodedVideoChunk;

    const errors: Array<string | null> = [];
    const keyframeReqs = vi.fn();
    const onFrame = vi.fn();

    const vdec = new VideoStreamDecoder(
      onFrame,
      () => {},
      keyframeReqs,
      (msg) => errors.push(msg),
    );

    const sps = new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, 0x2a, 0xac]);
    vdec.configure(sps, false);

    expect(MockVideoDecoder.instances).toHaveLength(1);
    expect(MockVideoDecoder.instances[0].configuredWith?.hardwareAcceleration).toBe('no-preference');

    // Simulate a WebCodecs Decoding error (closes decoder #1)
    MockVideoDecoder.instances[0].state = 'closed';
    MockVideoDecoder.instances[0].init.error(new DOMException('Decoding error.'));

    // Decoder #2 should be automatically created with 'prefer-software' fallback and no error toast yet
    expect(MockVideoDecoder.instances).toHaveLength(2);
    expect(MockVideoDecoder.instances[1].state).toBe('configured');
    expect(MockVideoDecoder.instances[1].configuredWith?.hardwareAcceleration).toBe(
      'prefer-software',
    );
    expect(keyframeReqs).toHaveBeenCalledTimes(1);
    expect(errors.filter((e) => e !== null)).toHaveLength(0);

    // Emit a recovered frame -> error state resets cleanly
    const fakeFrame = {
      displayWidth: 976,
      displayHeight: 2160,
      close: vi.fn(),
    } as unknown as VideoFrame;
    MockVideoDecoder.instances[1].init.output(fakeFrame);

    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(fakeFrame.close).toHaveBeenCalledTimes(1);
    expect(errors[errors.length - 1]).toBeNull();
  });

  it('ignores stale error and output callbacks from a previously replaced VideoDecoder', () => {
    globalThis.VideoDecoder = MockVideoDecoder as unknown as typeof VideoDecoder;
    globalThis.EncodedVideoChunk = MockEncodedVideoChunk as unknown as typeof EncodedVideoChunk;

    const onFrame = vi.fn();
    const keyframeReqs = vi.fn();
    const vdec = new VideoStreamDecoder(onFrame, () => {}, keyframeReqs, () => {});

    const sps = new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, 0x2a, 0xac]);
    vdec.configure(sps, false);
    const oldDecoder = MockVideoDecoder.instances[0];

    // Reconfigure (e.g. resolution or orientation change) -> creates decoder #2
    vdec.configure(sps, false);
    expect(MockVideoDecoder.instances).toHaveLength(2);

    // Late error & output from disposed decoder #1 must NOT affect decoder #2
    oldDecoder.init.error(new DOMException('Stale decoding error'));
    const staleFrame = { displayWidth: 480, displayHeight: 1080, close: vi.fn() } as unknown as VideoFrame;
    oldDecoder.init.output(staleFrame);

    expect(MockVideoDecoder.instances).toHaveLength(2);
    expect(MockVideoDecoder.instances[1].state).toBe('configured');
    expect(keyframeReqs).not.toHaveBeenCalled();
    expect(onFrame).not.toHaveBeenCalled();
    expect(staleFrame.close).toHaveBeenCalledTimes(1);
  });
});

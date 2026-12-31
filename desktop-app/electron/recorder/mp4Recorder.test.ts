import { describe, expect, it } from 'vitest';
import { resolveFfmpegPath, toAsarUnpackedPath } from './mp4Recorder';

describe('mp4Recorder path resolution', () => {
  it('rewrites Electron app.asar paths to app.asar.unpacked on Windows and POSIX', () => {
    expect(
      toAsarUnpackedPath(
        'C:\\Program Files\\Device Connect\\resources\\app.asar\\node_modules\\ffmpeg-static\\ffmpeg.exe',
      ),
    ).toBe(
      'C:\\Program Files\\Device Connect\\resources\\app.asar.unpacked\\node_modules\\ffmpeg-static\\ffmpeg.exe',
    );

    expect(
      toAsarUnpackedPath('/opt/DeviceConnect/resources/app.asar/node_modules/ffmpeg-static/ffmpeg'),
    ).toBe('/opt/DeviceConnect/resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg');
  });

  it('resolves bundled ffmpeg-static binary automatically without requiring system PATH', () => {
    const resolved = resolveFfmpegPath();
    expect(resolved).toBeTruthy();
  });
});

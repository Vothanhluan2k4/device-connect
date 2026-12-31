import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function resolveFfmpegPath(): string | null {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const pathEnv = process.env.PATH ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Zero-reencode MP4 muxer that pipes raw Annex-B H.264/H.265 NAL units directly
 * into FFmpeg (`-c:v copy`) for negligible CPU overhead while recording.
 */
export class Mp4Recorder {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private outputPath: string | null = null;
  private startedWithKeyframe = false;

  isRecording(): boolean {
    return this.proc !== null;
  }

  getOutputPath(): string | null {
    return this.outputPath;
  }

  start(
    outputFilePath: string,
    codec: 'h264' | 'h265',
    fps: number,
    codecConfigBytes: Uint8Array | null,
  ): void {
    if (this.proc) {
      throw new Error('Recording already in progress');
    }
    const ffmpeg = resolveFfmpegPath();
    if (!ffmpeg) {
      throw new Error('FFmpeg not found in PATH. Install FFmpeg to enable MP4 recording.');
    }

    fs.mkdirSync(path.dirname(outputFilePath), { recursive: true });

    const inputFormat = codec === 'h265' ? 'hevc' : 'h264';
    const proc = spawn(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        inputFormat,
        '-framerate',
        String(Math.max(15, Math.min(120, fps))),
        '-i',
        'pipe:0',
        '-c:v',
        'copy',
        '-movflags',
        '+faststart',
        outputFilePath,
      ],
      { windowsHide: true },
    );

    proc.stdin.on('error', () => {
      // Ignore EPIPE when stopping
    });

    this.proc = proc;
    this.outputPath = outputFilePath;
    this.startedWithKeyframe = false;

    if (codecConfigBytes && codecConfigBytes.byteLength > 0) {
      proc.stdin.write(Buffer.from(codecConfigBytes));
    }
  }

  writeVideoFrame(frameBytes: Uint8Array, isKeyframe: boolean): void {
    if (!this.proc || this.proc.stdin.destroyed) return;
    if (!this.startedWithKeyframe) {
      if (!isKeyframe) return;
      this.startedWithKeyframe = true;
    }
    this.proc.stdin.write(Buffer.from(frameBytes));
  }

  async stop(): Promise<string | null> {
    const proc = this.proc;
    const savedPath = this.outputPath;
    this.proc = null;
    this.outputPath = null;
    this.startedWithKeyframe = false;

    if (!proc) return null;

    return new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve(savedPath);
      }, 4000);

      proc.once('close', () => {
        clearTimeout(timer);
        resolve(savedPath);
      });

      try {
        proc.stdin.end();
      } catch {
        clearTimeout(timer);
        resolve(savedPath);
      }
    });
  }
}

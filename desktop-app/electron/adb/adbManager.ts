import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { DEFAULT_DEVICE_PORT, DiscoveredDevice } from '../../shared/protocol';

const execFileAsync = promisify(execFile);

export const ANDROID_PACKAGE_ID = 'com.deviceconnect.mirror';
export const ANDROID_MAIN_ACTIVITY = 'com.deviceconnect.mirror/.ui.MainActivity';

export function parseAdbDevicesOutput(raw: string): DiscoveredDevice[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('List of devices') && !line.startsWith('*'));

  const devices: DiscoveredDevice[] = [];
  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const rawState = parts[1];

    const kv: Record<string, string> = {};
    for (let i = 2; i < parts.length; i++) {
      const idx = parts[i].indexOf(':');
      if (idx > 0) {
        kv[parts[i].slice(0, idx)] = parts[i].slice(idx + 1);
      }
    }

    const model = (kv.model ?? kv.device ?? serial).replace(/_/g, ' ');
    let state: DiscoveredDevice['state'] = 'offline';
    if (rawState === 'device') state = 'ready';
    else if (rawState === 'unauthorized') state = 'unauthorized';
    else state = 'offline';

    devices.push({
      id: serial,
      platform: 'android',
      name: model,
      model,
      state,
      transport: 'adb-usb',
    });
  }
  return devices;
}

export class AdbManager {
  private adbPathCache: string | null = null;

  resolveAdbPath(): string | null {
    if (this.adbPathCache && fs.existsSync(this.adbPathCache)) {
      return this.adbPathCache;
    }

    const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
    const platformDir =
      process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';

    const candidates: string[] = [
      // Bundled inside packaged Electron app resources
      path.join(process.resourcesPath ?? '', 'resources', 'adb', platformDir, exe),
      path.join(process.cwd(), 'resources', 'adb', platformDir, exe),
    ];

    if (process.env.ANDROID_HOME) {
      candidates.push(path.join(process.env.ANDROID_HOME, 'platform-tools', exe));
    }
    if (process.env.ANDROID_SDK_ROOT) {
      candidates.push(path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', exe));
    }

    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', exe),
      );
    } else if (process.platform === 'darwin') {
      candidates.push(path.join(os.homedir(), 'Library', 'Android', 'sdk', 'platform-tools', exe));
    } else {
      candidates.push(path.join(os.homedir(), 'Android', 'Sdk', 'platform-tools', exe));
    }

    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) {
        this.adbPathCache = candidate;
        return candidate;
      }
    }

    // Fallback to PATH lookup
    const pathEnv = process.env.PATH ?? '';
    for (const dir of pathEnv.split(path.delimiter)) {
      const candidate = path.join(dir, exe);
      if (fs.existsSync(candidate)) {
        this.adbPathCache = candidate;
        return candidate;
      }
    }

    return null;
  }

  resolveBundledApkPath(): string | null {
    const candidates = [
      path.join(process.resourcesPath ?? '', 'resources', 'apk', 'device-connect.apk'),
      path.join(process.cwd(), 'resources', 'apk', 'device-connect.apk'),
      path.resolve(
        process.cwd(),
        '..',
        'android-app',
        'app',
        'build',
        'outputs',
        'apk',
        'debug',
        'device-connect.apk',
      ),
      path.resolve(
        process.cwd(),
        '..',
        'android-app',
        'app',
        'build',
        'outputs',
        'apk',
        'debug',
        'app-debug.apk',
      ),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  async runAdb(args: string[], timeoutMs = 10_000): Promise<string> {
    const adb = this.resolveAdbPath();
    if (!adb) {
      throw new Error('ADB executable not found. Install Android Platform-Tools or bundle adb.');
    }
    const { stdout } = await execFileAsync(adb, args, {
      timeout: timeoutMs,
      windowsHide: true,
    });
    return stdout;
  }

  async getVersion(): Promise<string | null> {
    try {
      const out = await this.runAdb(['version'], 5000);
      return out.split(/\r?\n/)[0]?.trim() ?? null;
    } catch {
      return null;
    }
  }

  async listDevices(): Promise<DiscoveredDevice[]> {
    const adb = this.resolveAdbPath();
    if (!adb) return [];
    try {
      const out = await this.runAdb(['devices', '-l'], 5000);
      const devices = parseAdbDevicesOutput(out);
      await Promise.all(
        devices.map(async (dev) => {
          if (dev.state === 'ready') {
            dev.apkInstalled = await this.isApkInstalled(dev.id);
          }
        }),
      );
      return devices;
    } catch {
      return [];
    }
  }

  async isApkInstalled(serial: string): Promise<boolean> {
    try {
      const out = await this.runAdb(['-s', serial, 'shell', 'pm', 'path', ANDROID_PACKAGE_ID], 4000);
      return out.includes('package:');
    } catch {
      return false;
    }
  }

  async installApk(serial: string, apkPath?: string): Promise<string> {
    const targetApk = apkPath ?? this.resolveBundledApkPath();
    if (!targetApk || !fs.existsSync(targetApk)) {
      throw new Error('Android APK not found. Build android-app debug APK first.');
    }
    return this.runAdb(['-s', serial, 'install', '-r', targetApk], 60_000);
  }

  async launchMirrorApp(serial: string): Promise<void> {
    await this.runAdb(['-s', serial, 'shell', 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY], 8000);
  }

  async forwardTcp(
    serial: string,
    localPort: number,
    remotePort = DEFAULT_DEVICE_PORT,
  ): Promise<void> {
    await this.runAdb(
      ['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`],
      8000,
    );
  }

  async removeForward(serial: string, localPort: number): Promise<void> {
    try {
      await this.runAdb(['-s', serial, 'forward', '--remove', `tcp:${localPort}`], 4000);
    } catch {
      // Ignore cleanup errors if device already unplugged
    }
  }

  async getDeviceDisplaySize(serial: string): Promise<{ width: number; height: number } | null> {
    try {
      const out = await this.runAdb(['-s', serial, 'shell', 'wm', 'size'], 4000);
      const overrideMatch = out.match(/Override size:\s*(\d+)x(\d+)/);
      const physMatch = out.match(/Physical size:\s*(\d+)x(\d+)/);
      const m = overrideMatch ?? physMatch;
      if (!m) return null;
      return { width: Number(m[1]), height: Number(m[2]) };
    } catch {
      return null;
    }
  }
}

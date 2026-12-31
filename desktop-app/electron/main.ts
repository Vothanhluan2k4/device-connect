import { app, BrowserWindow, clipboard, ipcMain } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ControlMode, DEFAULT_DEVICE_PORT, DiscoveredDevice, EnvironmentDiagnostics, TransportKind } from '../shared/protocol';
import { AdbManager } from './adb/adbManager';
import { UsbmuxClient, getIosControlGuidance } from './ios/usbmuxClient';
import { NetDiscoveryManager } from './network/netDiscovery';
import { resolveFfmpegPath } from './recorder/mp4Recorder';
import { SessionManager } from './transport/sessionManager';
import { AoaManager } from './usb/aoaManager';

let mainWindow: BrowserWindow | null = null;
const adbManager = new AdbManager();
const aoaManager = new AoaManager();
const netDiscovery = new NetDiscoveryManager();
const usbmuxClient = new UsbmuxClient();

let lastRemoteClipboardText: string | null = null;

const sessionManager = new SessionManager(
  adbManager,
  {
    onRemoteClipboard: (text: string) => {
      lastRemoteClipboardText = text;
      clipboard.writeText(text);
      mainWindow?.webContents.send('clipboard:remote', text);
    },
    onSessionClosed: (sessionId: string, reason: string) => {
      mainWindow?.webContents.send('session:closed', { sessionId, reason });
    },
  },
  aoaManager,
);

function resolveAppIconPath(): string | undefined {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = [
    path.join(process.resourcesPath ?? '', iconFile),
    path.join(__dirname, '..', '..', 'build', iconFile),
    path.join(__dirname, '..', '..', 'dist', 'icon.png'),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 920,
    minHeight: 640,
    backgroundColor: '#0b0d10',
    title: 'Device Connect',
    icon: resolveAppIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl).catch(() => {});
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html')).catch(() => {});
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  aoaManager.watchHotplug(() => {
    mainWindow?.webContents.send('devices:changed');
  });
  netDiscovery.start(() => {
    mainWindow?.webContents.send('devices:changed');
  });

  ipcMain.handle('diagnostics:get', async (): Promise<EnvironmentDiagnostics> => {
    const [usbAoaAvailable, adbVersion, usbmuxAvailable] = await Promise.all([
      aoaManager.isAvailable(),
      adbManager.getVersion(),
      usbmuxClient.isAvailable(),
    ]);
    return {
      appVersion: app.getVersion(),
      protocolVersion: 1,
      usbAoaAvailable,
      adbPath: adbManager.resolveAdbPath(),
      adbVersion,
      ffmpegPath: resolveFfmpegPath(),
      bundledApkPath: adbManager.resolveBundledApkPath(),
      usbmuxAvailable,
      platform: process.platform,
    };
  });

  ipcMain.handle('devices:list', async (): Promise<DiscoveredDevice[]> => {
    netDiscovery.sendProbe();
    const [netDevices, aoaDevices, adbDevices, iosDevices] = await Promise.all([
      Promise.resolve(netDiscovery.listDevices()),
      aoaManager.listDevices(),
      adbManager.listDevices(),
      usbmuxClient.listDevices(),
    ]);
    // Zero-driver USB Tethering / LAN first, then AOA USB, iOS, and optional ADB
    return [...netDevices, ...aoaDevices, ...iosDevices, ...adbDevices];
  });

  ipcMain.handle('android:installApk', async (_evt, serial: string) => {
    const output = await adbManager.installApk(serial);
    return { ok: true, output };
  });

  ipcMain.handle('android:launchApp', async (_evt, serial: string) => {
    await adbManager.launchMirrorApp(serial);
    return { ok: true };
  });

  ipcMain.handle(
    'session:connect',
    async (
      _evt,
      deviceId: string,
      transport: TransportKind,
      controlMode: ControlMode,
    ) => {
      if (transport === 'usb-net' || transport === 'lan') {
        const [host, portStr] = deviceId.split(':');
        const port = Number(portStr) || DEFAULT_DEVICE_PORT;
        return sessionManager.connectNetwork(host, port, transport);
      }
      if (transport === 'aoa-usb') {
        return sessionManager.connectAndroidAoa(deviceId);
      }
      return sessionManager.connectAndroid(deviceId, controlMode);
    },
  );

  ipcMain.handle('session:connectDirectIp', async (_evt, rawAddress: string) => {
    const trimmed = rawAddress.trim();
    const [host, portStr] = trimmed.split(':');
    const port = Number(portStr) || DEFAULT_DEVICE_PORT;
    return sessionManager.connectNetwork(host, port, 'usb-net');
  });

  ipcMain.handle('session:disconnect', async (_evt, sessionId: string) => {
    await sessionManager.disconnect(sessionId);
    return { ok: true };
  });

  ipcMain.handle(
    'session:setControlMode',
    async (_evt, sessionId: string, mode: ControlMode) => {
      return sessionManager.setControlMode(sessionId, mode);
    },
  );

  ipcMain.handle('recording:start', async (_evt, sessionId: string) => {
    const videosDir = path.join(os.homedir(), 'Videos', 'DeviceConnect');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = path.join(videosDir, `mirror-${stamp}.mp4`);
    const saved = sessionManager.startRecording(sessionId, outPath);
    return { path: saved };
  });

  ipcMain.handle('recording:stop', async (_evt, sessionId: string) => {
    const saved = await sessionManager.stopRecording(sessionId);
    return { path: saved };
  });

  ipcMain.handle('screenshot:save', async (_evt, pngBase64: string) => {
    const picsDir = path.join(os.homedir(), 'Pictures', 'DeviceConnect');
    fs.mkdirSync(picsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filePath = path.join(picsDir, `screenshot-${stamp}.png`);
    const clean = pngBase64.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(filePath, Buffer.from(clean, 'base64'));
    return { path: filePath };
  });

  ipcMain.handle('clipboard:read', () => {
    const text = clipboard.readText();
    if (text === lastRemoteClipboardText) return null;
    return text;
  });

  ipcMain.handle('clipboard:write', (_evt, text: string) => {
    lastRemoteClipboardText = text;
    clipboard.writeText(text);
    return { ok: true };
  });

  ipcMain.handle('ios:guidance', () => getIosControlGuidance());
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  netDiscovery.stop();
  sessionManager.dispose().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

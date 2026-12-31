import { contextBridge, ipcRenderer } from 'electron';
import { ControlMode, DiscoveredDevice, EnvironmentDiagnostics, SessionInfo } from '../shared/protocol';

export interface DeviceConnectBridge {
  getDiagnostics(): Promise<EnvironmentDiagnostics>;
  listDevices(): Promise<DiscoveredDevice[]>;
  installAndroidApk(serial: string): Promise<{ ok: boolean; output: string }>;
  launchAndroidApp(serial: string): Promise<{ ok: boolean }>;
  connectSession(deviceId: string, controlMode: ControlMode): Promise<SessionInfo>;
  disconnectSession(sessionId: string): Promise<{ ok: boolean }>;
  setControlMode(sessionId: string, mode: ControlMode): Promise<SessionInfo | null>;
  startRecording(sessionId: string): Promise<{ path: string }>;
  stopRecording(sessionId: string): Promise<{ path: string | null }>;
  saveScreenshot(pngDataUrl: string): Promise<{ path: string }>;
  readClipboard(): Promise<string | null>;
  writeClipboard(text: string): Promise<{ ok: boolean }>;
  getIosGuidance(): Promise<{
    platformSupported: boolean;
    requiresAssistiveTouch: boolean;
    instructions: string[];
  }>;
  onSessionClosed(cb: (payload: { sessionId: string; reason: string }) => void): () => void;
  onRemoteClipboard(cb: (text: string) => void): () => void;
}

const api: DeviceConnectBridge = {
  getDiagnostics: () => ipcRenderer.invoke('diagnostics:get'),
  listDevices: () => ipcRenderer.invoke('devices:list'),
  installAndroidApk: (serial) => ipcRenderer.invoke('android:installApk', serial),
  launchAndroidApp: (serial) => ipcRenderer.invoke('android:launchApp', serial),
  connectSession: (deviceId, controlMode) =>
    ipcRenderer.invoke('session:connect', deviceId, controlMode),
  disconnectSession: (sessionId) => ipcRenderer.invoke('session:disconnect', sessionId),
  setControlMode: (sessionId, mode) => ipcRenderer.invoke('session:setControlMode', sessionId, mode),
  startRecording: (sessionId) => ipcRenderer.invoke('recording:start', sessionId),
  stopRecording: (sessionId) => ipcRenderer.invoke('recording:stop', sessionId),
  saveScreenshot: (pngDataUrl) => ipcRenderer.invoke('screenshot:save', pngDataUrl),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:write', text),
  getIosGuidance: () => ipcRenderer.invoke('ios:guidance'),
  onSessionClosed: (cb) => {
    const listener = (_evt: Electron.IpcRendererEvent, payload: { sessionId: string; reason: string }) =>
      cb(payload);
    ipcRenderer.on('session:closed', listener);
    return () => ipcRenderer.removeListener('session:closed', listener);
  },
  onRemoteClipboard: (cb) => {
    const listener = (_evt: Electron.IpcRendererEvent, text: string) => cb(text);
    ipcRenderer.on('clipboard:remote', listener);
    return () => ipcRenderer.removeListener('clipboard:remote', listener);
  },
};

contextBridge.exposeInMainWorld('deviceConnect', api);

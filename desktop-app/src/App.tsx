import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Camera,
  Circle,
  ClipboardPaste,
  Home,
  LayoutGrid,
  Lock,
  Settings,
  Square,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ControlMode,
  DiscoveredDevice,
  EnvironmentDiagnostics,
  SessionInfo,
  StreamSettings,
  SystemAction,
} from '@shared/protocol';
import { DeviceSidebar } from './components/DeviceSidebar';
import { ScreenViewport } from './components/ScreenViewport';
import { StreamSettingsModal } from './components/StreamSettingsModal';
import { TroubleshooterModal } from './components/TroubleshooterModal';
import { useMirrorStream } from './hooks/useMirrorStream';

const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  requestedMaxSize: 1080,
  requestedFps: 60,
  requestedBitrate: 8_000_000,
  requestedCodec: 'h264',
  audioEnabled: true,
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [diagnostics, setDiagnostics] = useState<EnvironmentDiagnostics | null>(null);
  const [iosInstructions, setIosInstructions] = useState<string[]>([]);
  const [activeSession, setActiveSession] = useState<SessionInfo | null>(null);
  const [controlMode, setControlMode] = useState<ControlMode>('apk-accessibility');
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(DEFAULT_STREAM_SETTINGS);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [showSettings, setShowSettings] = useState(false);
  const [showTroubleshooter, setShowTroubleshooter] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const notify = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const {
    telemetry,
    sendTouch,
    sendScroll,
    sendKey,
    sendText,
    sendSystemAction,
    sendClipboard,
    sendStreamConfig,
    setAudioVolume,
    setAudioMuted,
  } = useMirrorStream(activeSession?.wsUrl ?? null, canvasRef);

  const refreshDevices = useCallback(async () => {
    if (!window.deviceConnect) return;
    try {
      const list = await window.deviceConnect.listDevices();
      setDevices(list);
    } catch {
      // ignore poll failure
    }
  }, []);

  useEffect(() => {
    if (!window.deviceConnect) return;
    window.deviceConnect.getDiagnostics().then(setDiagnostics).catch(() => {});
    window.deviceConnect
      .getIosGuidance()
      .then((g) => setIosInstructions(g.instructions))
      .catch(() => {});
    refreshDevices();

    const timer = window.setInterval(refreshDevices, 2500);
    const unsubHotplug = window.deviceConnect.onDevicesChanged(() => {
      refreshDevices();
    });
    const unsubClosed = window.deviceConnect.onSessionClosed(({ sessionId, reason }) => {
      setActiveSession((prev) => {
        if (prev?.sessionId === sessionId) {
          setIsRecording(false);
          notify(`Session ended: ${reason}`, false);
          return null;
        }
        return prev;
      });
    });

    const unsubClip = window.deviceConnect.onRemoteClipboard(() => {
      notify('Synced clipboard from mobile device');
    });

    return () => {
      window.clearInterval(timer);
      unsubHotplug();
      unsubClosed();
      unsubClip();
    };
  }, [refreshDevices, notify]);

  const handleConnect = async (device: DiscoveredDevice) => {
    setBusyDeviceId(device.id);
    try {
      const effectiveControlMode: ControlMode =
        device.transport === 'adb-usb' ? controlMode : 'apk-accessibility';
      const session = await window.deviceConnect.connectSession(
        device.id,
        device.transport,
        effectiveControlMode,
      );
      setActiveSession(session);
      setControlMode(session.controlMode);
      notify(`Connected to ${device.name} (${session.transport})`);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleConnectDirectIp = async (address: string) => {
    setBusyDeviceId('direct-ip');
    try {
      const session = await window.deviceConnect.connectDirectIp(address);
      setActiveSession(session);
      setControlMode(session.controlMode);
      notify(`Connected directly to ${address}`);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleDisconnect = async () => {
    if (!activeSession) return;
    const id = activeSession.sessionId;
    setActiveSession(null);
    setIsRecording(false);
    await window.deviceConnect.disconnectSession(id);
  };

  const handleInstallApk = async (serial: string) => {
    setBusyDeviceId(serial);
    try {
      await window.deviceConnect.installAndroidApk(serial);
      notify('Installed Device Connect APK on Android');
      await refreshDevices();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleLaunchApp = async (serial: string) => {
    setBusyDeviceId(serial);
    try {
      await window.deviceConnect.launchAndroidApp(serial);
      notify('Launched Android app — tap "Start USB Mirror" on phone');
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleControlModeChange = async (next: ControlMode) => {
    setControlMode(next);
    if (activeSession) {
      await window.deviceConnect.setControlMode(activeSession.sessionId, next);
      notify(`Control mode switched to ${next}`);
    }
  };

  const handleToggleRecording = async () => {
    if (!activeSession) return;
    try {
      if (isRecording) {
        const res = await window.deviceConnect.stopRecording(activeSession.sessionId);
        setIsRecording(false);
        if (res.path) notify(`Saved recording: ${res.path}`);
      } else {
        await window.deviceConnect.startRecording(activeSession.sessionId);
        setIsRecording(true);
        notify('MP4 recording started (zero-reencode stream copy)');
      }
    } catch (err) {
      setIsRecording(false);
      notify((err as Error).message, true);
    }
  };

  const handleScreenshot = async () => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.width === 0) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const res = await window.deviceConnect.saveScreenshot(dataUrl);
      notify(`Screenshot saved: ${res.path}`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const handlePasteClipboard = async () => {
    const text = await window.deviceConnect.readClipboard();
    if (!text) return;
    sendClipboard(text);
    sendText(text);
    notify('Pasted laptop clipboard to device');
  };

  const handleSaveSettings = (next: StreamSettings) => {
    setStreamSettings(next);
    if (activeSession) {
      sendStreamConfig(next);
      notify('Applied new stream settings');
    }
  };

  return (
    <div className="app-shell">
      <DeviceSidebar
        devices={devices}
        activeSession={activeSession}
        diagnostics={diagnostics}
        busyDeviceId={busyDeviceId}
        onRefresh={refreshDevices}
        onConnect={handleConnect}
        onConnectDirectIp={handleConnectDirectIp}
        onDisconnect={handleDisconnect}
        onInstallApk={handleInstallApk}
        onLaunchApp={handleLaunchApp}
        onOpenTroubleshooter={() => setShowTroubleshooter(true)}
      />

      <main className="stage-column">
        <header className="topbar">
          <div className="telemetry-strip">
            <span className="telemetry-chip">
              {telemetry.connected ? 'LIVE USB' : 'STANDBY'}
            </span>
            {telemetry.connected && (
              <>
                <span>
                  {telemetry.width}×{telemetry.height}
                </span>
                <span>{telemetry.fps} FPS</span>
                <span>{telemetry.codec}</span>
                <span>{telemetry.rttMs !== null ? `${telemetry.rttMs} ms` : '— ms'}</span>
              </>
            )}
          </div>

          <div className="topbar-controls">
            <select
              aria-label="Reverse control mode"
              className="select-input"
              value={controlMode}
              disabled={activeSession?.transport === 'aoa-usb'}
              onChange={(e) => handleControlModeChange(e.target.value as ControlMode)}
            >
              <option value="apk-accessibility">Control: USB App (No Debugging)</option>
              <option value="adb-hybrid">Control: ADB Hybrid (Optional)</option>
            </select>

            <div className="audio-control">
              <button
                type="button"
                className="btn btn-icon"
                style={{ border: 'none', background: 'transparent', padding: 2 }}
                aria-label={muted ? 'Unmute device audio' : 'Mute device audio'}
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  setAudioMuted(next);
                }}
              >
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <input
                type="range"
                aria-label="Device audio volume"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setAudioVolume(v);
                }}
              />
            </div>

            <button
              type="button"
              className="btn"
              onClick={() => setShowSettings(true)}
              aria-label="Stream settings"
            >
              <Settings size={14} />
              Quality
            </button>
          </div>
        </header>

        <section className="viewport-stage">
          {activeSession ? (
            <ScreenViewport
              canvasRef={canvasRef}
              videoWidth={telemetry.width}
              videoHeight={telemetry.height}
              connected={telemetry.connected}
              onTouch={sendTouch}
              onScroll={sendScroll}
              onKey={sendKey}
              onText={sendText}
              onSystemAction={sendSystemAction}
              onPasteClipboard={handlePasteClipboard}
            />
          ) : (
            <div className="empty-stage">
              <h2>Connect Without USB Debugging</h2>
              <p>
                Hardware H.264/H.265 screen mirroring, Opus system audio, and mouse &amp; keyboard
                control — zero root, zero USB Debugging, zero Windows driver hacks.
              </p>
              <ol className="step-list">
                <li>
                  <span className="step-num">1</span>
                  <div>
                    <strong>Plug in your USB cable</strong> and turn on{' '}
                    <em>USB Tethering (Chia sẻ kết nối qua USB)</em> on your phone — or simply
                    connect both devices to the same Wi-Fi.
                  </div>
                </li>
                <li>
                  <span className="step-num">2</span>
                  <div>
                    Open <strong>Device Connect</strong> on your phone and tap{' '}
                    <strong>Start USB Mirror</strong> (approve screen sharing).
                  </div>
                </li>
                <li>
                  <span className="step-num">3</span>
                  <div>
                    Your phone appears automatically in the left sidebar as{' '}
                    <strong>USB TETHER / WI-FI</strong> — click <strong>Mirror Now</strong> (or
                    type the IP shown on the phone screen).
                  </div>
                </li>
              </ol>
            </div>
          )}

          {(toast || telemetry.error) && (
            <div
              role="status"
              className={`toast-banner ${toast?.isError || telemetry.error ? 'error' : ''}`}
            >
              {toast?.text ?? telemetry.error}
            </div>
          )}
        </section>

        <footer className="dock" aria-label="Device navigation and capture actions">
          <div className="dock-group">
            <button
              type="button"
              className="btn"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.BACK)}
              title="Back (or right-click canvas)"
            >
              <ArrowLeft size={14} />
              Back
            </button>
            <button
              type="button"
              className="btn"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.HOME)}
              title="Home (or middle-click canvas)"
            >
              <Home size={14} />
              Home
            </button>
            <button
              type="button"
              className="btn"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.RECENTS)}
            >
              <LayoutGrid size={14} />
              Recents
            </button>
            <button
              type="button"
              className="btn btn-icon"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.NOTIFICATIONS)}
              aria-label="Open notifications shade"
              title="Notifications"
            >
              <Bell size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.VOLUME_DOWN)}
              aria-label="Volume down"
              title="Volume Down"
            >
              <Volume1 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.VOLUME_UP)}
              aria-label="Volume up"
              title="Volume Up"
            >
              <Volume2 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              disabled={!telemetry.connected}
              onClick={() => sendSystemAction(SystemAction.POWER)}
              aria-label="Lock screen"
              title="Power / Lock"
            >
              <Lock size={14} />
            </button>
          </div>

          <div className="dock-group">
            <button
              type="button"
              className="btn"
              disabled={!telemetry.connected}
              onClick={handlePasteClipboard}
              title="Send laptop clipboard to device (Ctrl+V)"
            >
              <ClipboardPaste size={14} />
              Paste
            </button>
            <button
              type="button"
              className="btn"
              disabled={!telemetry.connected}
              onClick={handleScreenshot}
            >
              <Camera size={14} />
              Screenshot
            </button>
            <button
              type="button"
              className={`btn ${isRecording ? 'btn-danger' : ''}`}
              disabled={!telemetry.connected}
              onClick={handleToggleRecording}
            >
              {isRecording ? <Square size={13} /> : <Circle size={13} />}
              {isRecording ? 'Stop Rec' : 'Record MP4'}
            </button>
          </div>
        </footer>
      </main>

      {showSettings && (
        <StreamSettingsModal
          settings={streamSettings}
          onSave={handleSaveSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showTroubleshooter && (
        <TroubleshooterModal
          diagnostics={diagnostics}
          iosInstructions={iosInstructions}
          onClose={() => setShowTroubleshooter(false)}
        />
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Camera,
  ChevronLeft,
  Circle,
  ClipboardPaste,
  Lock,
  Maximize2,
  Minimize2,
  PanelLeft,
  Power,
  SlidersHorizontal,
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
import { SettingsModal } from './components/SettingsModal';
import { useMirrorStream } from './hooks/useMirrorStream';

const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  requestedMaxSize: 1080,
  requestedFps: 60,
  requestedBitrate: 8_000_000,
  requestedCodec: 'h264',
  audioEnabled: true,
};

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60).toString().padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLElement>(null);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [diagnostics, setDiagnostics] = useState<EnvironmentDiagnostics | null>(null);
  const [iosInstructions, setIosInstructions] = useState<string[]>([]);
  const [activeSession, setActiveSession] = useState<SessionInfo | null>(null);
  const [activeDeviceName, setActiveDeviceName] = useState<string>('');
  const [controlMode, setControlMode] = useState<ControlMode>('apk-accessibility');
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(DEFAULT_STREAM_SETTINGS);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [settingsTab, setSettingsTab] = useState<'quality' | 'system' | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const notify = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const timer = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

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
      // ignore poll errors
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
    const unsubHotplug = window.deviceConnect.onDevicesChanged(() => refreshDevices());
    const unsubClosed = window.deviceConnect.onSessionClosed(({ sessionId }) => {
      setActiveSession((prev) => {
        if (prev?.sessionId === sessionId) {
          setIsRecording(false);
          notify('Đã ngắt kết nối thiết bị');
          return null;
        }
        return prev;
      });
    });

    const unsubClip = window.deviceConnect.onRemoteClipboard(() => {
      notify('Đã đồng bộ Clipboard từ điện thoại');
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
      setActiveDeviceName(device.name);
      setControlMode(session.controlMode);
      notify(`Đã kết nối ${device.name}`);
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
      setActiveDeviceName(address);
      setControlMode(session.controlMode);
      notify(`Đã kết nối ${address}`);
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
      notify('Đã cài Device Connect lên điện thoại');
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
      notify('Đã mở app — hãy bấm Bắt đầu trên điện thoại');
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleToggleRecording = async () => {
    if (!activeSession) return;
    try {
      if (isRecording) {
        const res = await window.deviceConnect.stopRecording(activeSession.sessionId);
        setIsRecording(false);
        if (res.path) notify(`Đã lưu video: ${res.path}`);
      } else {
        await window.deviceConnect.startRecording(activeSession.sessionId);
        setIsRecording(true);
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
      notify(`Đã lưu ảnh: ${res.path}`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const handlePasteClipboard = async () => {
    const text = await window.deviceConnect.readClipboard();
    if (!text) return;
    sendClipboard(text);
    sendText(text);
    notify('Đã dán Clipboard sang điện thoại');
  };

  const handleToggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else if (stageRef.current) {
      await stageRef.current.requestFullscreen().catch(() => {});
    }
  };

  const handleSaveSettings = async (next: StreamSettings, nextControl: ControlMode) => {
    setStreamSettings(next);
    setControlMode(nextControl);
    if (activeSession) {
      sendStreamConfig(next);
      await window.deviceConnect.setControlMode(activeSession.sessionId, nextControl);
      notify('Đã áp dụng cài đặt mới');
    }
  };

  const displayName = telemetry.deviceHello?.deviceName || activeDeviceName || 'Điện thoại';

  return (
    <div className="app-shell">
      <DeviceSidebar
        collapsed={sidebarCollapsed}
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
        onOpenSettings={(tab) => setSettingsTab(tab)}
      />

      <main ref={stageRef} className="stage-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn ghost tip tip-bottom tip-right"
              data-tip={sidebarCollapsed ? 'Hiện danh sách' : 'Thu gọn danh sách'}
              aria-label="Ẩn hoặc hiện danh sách thiết bị"
              onClick={() => setSidebarCollapsed((c) => !c)}
            >
              <PanelLeft size={16} />
            </button>

            {telemetry.connected ? (
              <div className="live-identity">
                <span className="status-dot" />
                <span className="live-device-name">{displayName}</span>
                {telemetry.width > 0 && (
                  <span className="telemetry-pill">
                    <span>
                      {telemetry.width}×{telemetry.height}
                    </span>
                    <span className="telemetry-sep">·</span>
                    <span>{telemetry.fps} fps</span>
                    <span className="telemetry-sep">·</span>
                    <span>{telemetry.rttMs !== null ? `${telemetry.rttMs} ms` : '— ms'}</span>
                    <span className="telemetry-sep">·</span>
                    <span>{telemetry.codec}</span>
                  </span>
                )}
              </div>
            ) : (
              <span className="standby-label">Chưa kết nối</span>
            )}
          </div>

          {activeSession && (
            <div className="topbar-right">
              <div className="audio-pill">
                <button
                  type="button"
                  className="icon-btn ghost tip tip-bottom"
                  style={{ width: 22, height: 22 }}
                  data-tip={muted ? 'Bật tiếng' : 'Tắt tiếng'}
                  aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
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
                  aria-label="Âm lượng"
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
                className={`rec-btn tip tip-bottom ${isRecording ? 'recording' : ''}`}
                data-tip={isRecording ? 'Dừng quay' : 'Quay video MP4'}
                aria-label={isRecording ? 'Dừng quay video' : 'Quay video MP4'}
                onClick={handleToggleRecording}
              >
                <span className="rec-dot" />
                {isRecording && <span className="rec-timer">{formatDuration(recordingSec)}</span>}
              </button>

              <button
                type="button"
                className="icon-btn tip tip-bottom"
                data-tip="Chụp màn hình"
                aria-label="Chụp ảnh màn hình"
                onClick={handleScreenshot}
              >
                <Camera size={14} />
              </button>

              <button
                type="button"
                className="icon-btn tip tip-bottom"
                data-tip="Chất lượng"
                aria-label="Cài đặt chất lượng"
                onClick={() => setSettingsTab('quality')}
              >
                <SlidersHorizontal size={14} />
              </button>

              <button
                type="button"
                className="icon-btn tip tip-bottom"
                data-tip={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                aria-label="Toàn màn hình"
                onClick={handleToggleFullscreen}
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>

              <button
                type="button"
                className="icon-btn danger tip tip-bottom tip-left"
                data-tip="Ngắt kết nối"
                aria-label="Ngắt kết nối"
                onClick={handleDisconnect}
              >
                <Power size={14} />
              </button>
            </div>
          )}
        </header>

        <section className="viewport-stage">
          {activeSession ? (
            <>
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

              <div className="floating-dock" role="toolbar" aria-label="Điều khiển điện thoại">
                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Quay lại (Chuột phải)"
                  aria-label="Quay lại"
                  onClick={() => sendSystemAction(SystemAction.BACK)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Màn hình chính (Chuột giữa)"
                  aria-label="Màn hình chính"
                  onClick={() => sendSystemAction(SystemAction.HOME)}
                >
                  <Circle size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Đa nhiệm"
                  aria-label="Ứng dụng gần đây"
                  onClick={() => sendSystemAction(SystemAction.RECENTS)}
                >
                  <Square size={12} />
                </button>

                <span className="dock-divider" />

                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Thông báo"
                  aria-label="Mở thanh thông báo"
                  onClick={() => sendSystemAction(SystemAction.NOTIFICATIONS)}
                >
                  <Bell size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Giảm âm lượng"
                  aria-label="Giảm âm lượng"
                  onClick={() => sendSystemAction(SystemAction.VOLUME_DOWN)}
                >
                  <Volume1 size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Tăng âm lượng"
                  aria-label="Tăng âm lượng"
                  onClick={() => sendSystemAction(SystemAction.VOLUME_UP)}
                >
                  <Volume2 size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Khóa màn hình"
                  aria-label="Khóa màn hình"
                  onClick={() => sendSystemAction(SystemAction.POWER)}
                >
                  <Lock size={14} />
                </button>

                <span className="dock-divider" />

                <button
                  type="button"
                  className="icon-btn round tip"
                  data-tip="Dán Clipboard (Ctrl+V)"
                  aria-label="Dán Clipboard"
                  onClick={handlePasteClipboard}
                >
                  <ClipboardPaste size={14} />
                </button>
              </div>
            </>
          ) : (
            <div className="empty-stage">
              <img
                src="./icon.svg"
                alt="Device Connect"
                width={56}
                height={56}
                style={{ borderRadius: 14, boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)' }}
              />
              <h2>Kết nối điện thoại để bắt đầu</h2>
              <div className="quick-steps">
                <div className="quick-step-card">
                  <span className="quick-step-num">01</span>
                  <div className="quick-step-title">Cắm USB / Wi-Fi</div>
                  <div className="quick-step-desc">Bật USB Tethering hoặc dùng chung Wi-Fi</div>
                </div>
                <div className="quick-step-card">
                  <span className="quick-step-num">02</span>
                  <div className="quick-step-title">Mở app điện thoại</div>
                  <div className="quick-step-desc">Bấm Bắt đầu và xác nhận chia sẻ màn hình</div>
                </div>
                <div className="quick-step-card">
                  <span className="quick-step-num">03</span>
                  <div className="quick-step-title">Chọn thiết bị</div>
                  <div className="quick-step-desc">Bấm biểu tượng phát bên trái hoặc nhập IP</div>
                </div>
              </div>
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
      </main>

      {settingsTab && (
        <SettingsModal
          initialTab={settingsTab}
          settings={streamSettings}
          controlMode={controlMode}
          canUseAdbControl={!activeSession || activeSession.transport === 'adb-usb'}
          diagnostics={diagnostics}
          iosInstructions={iosInstructions}
          onSaveSettings={handleSaveSettings}
          onClose={() => setSettingsTab(null)}
        />
      )}
    </div>
  );
}

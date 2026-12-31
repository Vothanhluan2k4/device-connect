import { Download, Play, Plug, RefreshCw, Smartphone, Unplug, Wrench } from 'lucide-react';
import { DiscoveredDevice, EnvironmentDiagnostics, SessionInfo } from '@shared/protocol';

interface DeviceSidebarProps {
  devices: DiscoveredDevice[];
  activeSession: SessionInfo | null;
  diagnostics: EnvironmentDiagnostics | null;
  busyDeviceId: string | null;
  onRefresh: () => void;
  onConnect: (device: DiscoveredDevice) => void;
  onDisconnect: () => void;
  onInstallApk: (serial: string) => void;
  onLaunchApp: (serial: string) => void;
  onOpenTroubleshooter: () => void;
}

export function DeviceSidebar({
  devices,
  activeSession,
  diagnostics,
  busyDeviceId,
  onRefresh,
  onConnect,
  onDisconnect,
  onInstallApk,
  onLaunchApp,
  onOpenTroubleshooter,
}: DeviceSidebarProps) {
  return (
    <aside className="sidebar" aria-label="USB Device Manager">
      <div className="sidebar-header">
        <div className="brand-mark">
          <span className="brand-eyebrow">PLUG &amp; MIRROR</span>
          <h1 className="brand-title">Device Connect</h1>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={onRefresh}
          aria-label="Refresh connected USB devices"
          title="Refresh USB devices"
        >
          <RefreshCw size={14} />
        </button>
      </div>

      <div className="sidebar-section-label">
        <span>USB Devices</span>
        <span>{devices.length}</span>
      </div>

      <div className="device-list" role="list">
        {devices.length === 0 ? (
          <div className="device-card" role="status">
            <div className="device-name">No USB devices detected</div>
            <div className="device-meta">
              Just plug in your Android or iPhone USB charging/data cable — no USB Debugging needed.
            </div>
          </div>
        ) : (
          devices.map((dev) => {
            const isConnected = activeSession?.deviceId === dev.id;
            const isBusy = busyDeviceId === dev.id;
            const pillClass =
              dev.platform === 'ios'
                ? 'ios'
                : dev.state === 'ready'
                  ? 'ready'
                  : dev.state === 'unauthorized'
                    ? 'warn'
                    : 'offline';

            const transportBadge =
              dev.transport === 'aoa-usb'
                ? 'USB CABLE (NO DEBUG)'
                : dev.transport === 'adb-usb'
                  ? 'ADB (OPTIONAL)'
                  : 'iOS USB';

            return (
              <div
                key={`${dev.transport}-${dev.id}`}
                role="listitem"
                className={`device-card ${isConnected ? 'active' : ''}`}
              >
                <div className="device-card-top">
                  <div>
                    <div className="device-name">
                      <Smartphone size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                      {dev.name}
                    </div>
                    <div className="device-meta">
                      {transportBadge} • {dev.model}
                    </div>
                  </div>
                  <span className={`status-pill ${pillClass}`}>{dev.state}</span>
                </div>

                <div className="device-actions">
                  {dev.transport === 'aoa-usb' && (
                    <>
                      {isConnected ? (
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={isBusy}
                          onClick={onDisconnect}
                        >
                          <Unplug size={12} />
                          Disconnect
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={isBusy}
                          onClick={() => onConnect(dev)}
                        >
                          <Plug size={12} />
                          {isBusy ? 'Prompting phone…' : 'Mirror via USB'}
                        </button>
                      )}
                    </>
                  )}

                  {dev.transport === 'adb-usb' && dev.state === 'ready' && (
                    <>
                      {dev.apkInstalled === false && (
                        <button
                          type="button"
                          className="btn"
                          disabled={isBusy}
                          onClick={() => onInstallApk(dev.id)}
                        >
                          <Download size={12} />
                          Install APK
                        </button>
                      )}
                      {dev.apkInstalled !== false && !isConnected && (
                        <button
                          type="button"
                          className="btn"
                          disabled={isBusy}
                          onClick={() => onLaunchApp(dev.id)}
                          title="Launch Android companion app"
                        >
                          <Play size={12} />
                          Launch
                        </button>
                      )}
                      {isConnected ? (
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={isBusy}
                          onClick={onDisconnect}
                        >
                          <Unplug size={12} />
                          Disconnect
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn"
                          disabled={isBusy}
                          onClick={() => onConnect(dev)}
                        >
                          <Plug size={12} />
                          {isBusy ? 'Connecting…' : 'Mirror (ADB)'}
                        </button>
                      )}
                    </>
                  )}

                  {dev.transport === 'adb-usb' && dev.state === 'unauthorized' && (
                    <div className="device-meta">
                      Use the &quot;USB CABLE (NO DEBUG)&quot; entry above, or tap Allow USB debugging.
                    </div>
                  )}

                  {dev.platform === 'ios' && (
                    <button
                      type="button"
                      className="btn"
                      onClick={onOpenTroubleshooter}
                    >
                      iOS USB &amp; BLE Setup
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <div className="diag-grid">
          <div className="diag-item">
            <span className={`dot ${diagnostics?.usbAoaAvailable ? 'ok' : 'missing'}`} />
            <span>USB AOA</span>
          </div>
          <div className="diag-item">
            <span className={`dot ${diagnostics?.ffmpegPath ? 'ok' : 'missing'}`} />
            <span>FFmpeg</span>
          </div>
          <div className="diag-item">
            <span className={`dot ${diagnostics?.adbPath ? 'ok' : 'missing'}`} />
            <span>ADB Opt.</span>
          </div>
          <div className="diag-item">
            <span className={`dot ${diagnostics?.usbmuxAvailable ? 'ok' : 'missing'}`} />
            <span>usbmuxd</span>
          </div>
        </div>
        <button type="button" className="btn" onClick={onOpenTroubleshooter}>
          <Wrench size={12} />
          Diagnostics &amp; Setup Guide
        </button>
      </div>
    </aside>
  );
}

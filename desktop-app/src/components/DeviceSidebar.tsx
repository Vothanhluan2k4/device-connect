import { useState } from 'react';
import { Download, Play, Plug, RefreshCw, Smartphone, Unplug, Wifi, Wrench } from 'lucide-react';
import { DiscoveredDevice, EnvironmentDiagnostics, SessionInfo } from '@shared/protocol';

interface DeviceSidebarProps {
  devices: DiscoveredDevice[];
  activeSession: SessionInfo | null;
  diagnostics: EnvironmentDiagnostics | null;
  busyDeviceId: string | null;
  onRefresh: () => void;
  onConnect: (device: DiscoveredDevice) => void;
  onConnectDirectIp: (address: string) => void;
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
  onConnectDirectIp,
  onDisconnect,
  onInstallApk,
  onLaunchApp,
  onOpenTroubleshooter,
}: DeviceSidebarProps) {
  const [directIp, setDirectIp] = useState('');

  const handleDirectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!directIp.trim()) return;
    onConnectDirectIp(directIp.trim());
  };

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
          title="Refresh devices"
        >
          <RefreshCw size={14} />
        </button>
      </div>

      <div className="sidebar-section-label">
        <span>Connected Devices</span>
        <span>{devices.length}</span>
      </div>

      <div className="device-list" role="list">
        {devices.length === 0 ? (
          <div className="device-card" role="status">
            <div className="device-name">No devices detected</div>
            <div className="device-meta">
              Plug in USB cable (enable USB Tethering or start Device Connect on phone) — no USB
              Debugging required.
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
              dev.transport === 'usb-net'
                ? 'USB TETHER (NO DEBUG)'
                : dev.transport === 'lan'
                  ? 'WI-FI / LAN (NO DEBUG)'
                  : dev.transport === 'aoa-usb'
                    ? 'USB AOA (WINUSB)'
                    : dev.transport === 'adb-usb'
                      ? 'ADB (OPTIONAL)'
                      : 'iOS USB';

            const isNetOrAoa =
              dev.transport === 'usb-net' || dev.transport === 'lan' || dev.transport === 'aoa-usb';

            return (
              <div
                key={`${dev.transport}-${dev.id}`}
                role="listitem"
                className={`device-card ${isConnected ? 'active' : ''}`}
              >
                <div className="device-card-top">
                  <div>
                    <div className="device-name">
                      {dev.transport === 'lan' ? (
                        <Wifi size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                      ) : (
                        <Smartphone size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                      )}
                      {dev.name}
                    </div>
                    <div className="device-meta">
                      {transportBadge} • {dev.model}
                    </div>
                  </div>
                  <span className={`status-pill ${pillClass}`}>{dev.state}</span>
                </div>

                <div className="device-actions">
                  {isNetOrAoa && (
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
                          className={dev.transport === 'aoa-usb' ? 'btn' : 'btn btn-primary'}
                          disabled={isBusy}
                          onClick={() => onConnect(dev)}
                        >
                          <Plug size={12} />
                          {isBusy
                            ? 'Connecting…'
                            : dev.transport === 'aoa-usb'
                              ? 'Mirror (AOA)'
                              : 'Mirror Now'}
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
                          className="btn btn-primary"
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
                      Use USB Tethering / LAN (no debugging) or tap Allow USB debugging.
                    </div>
                  )}

                  {dev.platform === 'ios' && (
                    <button type="button" className="btn" onClick={onOpenTroubleshooter}>
                      iOS USB &amp; BLE Setup
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleDirectSubmit}
        style={{
          padding: '10px 12px',
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          gap: 6,
        }}
      >
        <input
          type="text"
          aria-label="Phone USB Tether or Wi-Fi IP address"
          placeholder="IP điện thoại (vd: 192.168.42.129)"
          value={directIp}
          onChange={(e) => setDirectIp(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
            padding: '5px 8px',
            fontSize: 11,
            fontFamily: 'var(--font-mono)',
          }}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!directIp.trim() || busyDeviceId === 'direct-ip'}
          style={{ padding: '5px 9px' }}
        >
          Go
        </button>
      </form>

      <div className="sidebar-footer">
        <div className="diag-grid">
          <div className="diag-item">
            <span className={`dot ${diagnostics?.usbAoaAvailable ? 'ok' : 'missing'}`} />
            <span>USB / Net</span>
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

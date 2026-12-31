import { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Download,
  Info,
  Play,
  RefreshCw,
  Settings,
  Smartphone,
  Square,
  Wifi,
} from 'lucide-react';
import { DiscoveredDevice, EnvironmentDiagnostics, SessionInfo } from '@shared/protocol';

interface DeviceSidebarProps {
  collapsed: boolean;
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
  onOpenSettings: (tab: 'quality' | 'system') => void;
}

function formatDeviceSubtitle(dev: DiscoveredDevice): string {
  if (dev.transport === 'usb-net') return `USB · ${dev.host ?? dev.model}`;
  if (dev.transport === 'lan') return `Wi-Fi · ${dev.host ?? dev.model}`;
  if (dev.transport === 'aoa-usb') return 'USB · AOA';
  if (dev.transport === 'adb-usb') {
    return dev.state === 'unauthorized' ? 'ADB · Chờ xác nhận' : 'ADB · USB';
  }
  return 'iOS · USB';
}

export function DeviceSidebar({
  collapsed,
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
  onOpenSettings,
}: DeviceSidebarProps) {
  const [directIp, setDirectIp] = useState('');

  const handleDirectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!directIp.trim()) return;
    onConnectDirectIp(directIp.trim());
  };

  return (
    <aside
      className={`sidebar ${collapsed ? 'collapsed' : ''}`}
      aria-label="Danh sách thiết bị"
      aria-hidden={collapsed}
    >
      <div className="sidebar-header">
        <div className="sidebar-title-group">
          <img
            src="./icon.svg"
            alt=""
            width={20}
            height={20}
            style={{ borderRadius: 5, display: 'block', flexShrink: 0 }}
          />
          <span className="sidebar-title">Thiết bị</span>
          <span className="count-pill">{devices.length}</span>
        </div>
        <button
          type="button"
          className="icon-btn ghost tip tip-bottom tip-left"
          data-tip="Làm mới"
          aria-label="Làm mới danh sách thiết bị"
          onClick={onRefresh}
        >
          <RefreshCw size={14} />
        </button>
      </div>

      <div className="device-list" role="list">
        {devices.length === 0 ? (
          <div className="device-empty" role="status">
            <div className="device-name">Chưa tìm thấy thiết bị</div>
            <div className="device-sub">Cắm cáp USB hoặc mở app cùng Wi-Fi</div>
          </div>
        ) : (
          devices.map((dev) => {
            const isConnected = activeSession?.deviceId === dev.id;
            const isBusy = busyDeviceId === dev.id;
            const dotClass =
              dev.platform === 'ios'
                ? 'ios'
                : dev.state === 'ready'
                  ? ''
                  : dev.state === 'unauthorized'
                    ? 'warn'
                    : 'offline';

            return (
              <div
                key={`${dev.transport}-${dev.id}`}
                role="listitem"
                className={`device-card ${isConnected ? 'active' : ''}`}
              >
                <div className="device-row">
                  <div className="device-ident">
                    <div className="device-avatar">
                      {dev.transport === 'lan' ? <Wifi size={15} /> : <Smartphone size={15} />}
                      <span className={`device-avatar-dot ${dotClass}`} />
                    </div>
                    <div className="device-text">
                      <div className="device-name" title={dev.name}>
                        {dev.name}
                      </div>
                      <div className="device-sub" title={formatDeviceSubtitle(dev)}>
                        {formatDeviceSubtitle(dev)}
                      </div>
                    </div>
                  </div>

                  <div className="device-icon-actions">
                    {dev.transport === 'adb-usb' && dev.state === 'ready' && dev.apkInstalled === false && (
                      <button
                        type="button"
                        className="icon-btn tip tip-bottom tip-left"
                        data-tip="Cài app Android"
                        aria-label="Cài app Android"
                        disabled={isBusy}
                        onClick={() => onInstallApk(dev.id)}
                      >
                        <Download size={14} />
                      </button>
                    )}

                    {dev.transport === 'adb-usb' && dev.state === 'ready' && dev.apkInstalled !== false && !isConnected && (
                      <button
                        type="button"
                        className="icon-btn tip tip-bottom tip-left"
                        data-tip="Mở app điện thoại"
                        aria-label="Mở app trên điện thoại"
                        disabled={isBusy}
                        onClick={() => onLaunchApp(dev.id)}
                      >
                        <Smartphone size={14} />
                      </button>
                    )}

                    {dev.platform === 'android' && dev.state === 'ready' && (
                      isConnected ? (
                        <button
                          type="button"
                          className="icon-btn danger tip tip-bottom tip-left"
                          data-tip="Ngắt kết nối"
                          aria-label="Ngắt kết nối"
                          disabled={isBusy}
                          onClick={onDisconnect}
                        >
                          <Square size={12} fill="currentColor" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`icon-btn ${dev.transport === 'aoa-usb' ? '' : 'primary'} tip tip-bottom tip-left`}
                          data-tip={dev.transport === 'aoa-usb' ? 'Kết nối USB AOA' : 'Kết nối'}
                          aria-label={`Kết nối ${dev.name}`}
                          disabled={isBusy}
                          onClick={() => onConnect(dev)}
                        >
                          <Play size={13} fill="currentColor" />
                        </button>
                      )
                    )}

                    {dev.platform === 'ios' && (
                      <button
                        type="button"
                        className="icon-btn info tip tip-bottom tip-left"
                        data-tip="Hướng dẫn iOS"
                        aria-label="Xem hướng dẫn kết nối iOS"
                        onClick={() => onOpenSettings('system')}
                      >
                        <Info size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <form className="ip-form" onSubmit={handleDirectSubmit}>
        <input
          type="text"
          className="ip-input"
          aria-label="Nhập địa chỉ IP điện thoại"
          placeholder="Nhập IP (vd: 192.168.42.129)"
          value={directIp}
          onChange={(e) => setDirectIp(e.target.value)}
        />
        <button
          type="submit"
          className="icon-btn primary tip tip-left"
          data-tip="Kết nối tới IP"
          aria-label="Kết nối tới địa chỉ IP"
          disabled={!directIp.trim() || busyDeviceId === 'direct-ip'}
        >
          <ArrowRight size={14} />
        </button>
      </form>

      <div className="sidebar-footer">
        <div className="footer-status">
          <span className={`status-dot ${diagnostics?.usbAoaAvailable ? '' : 'warn'}`} />
          <span>
            {activeSession ? 'Đang kết nối' : 'Sẵn sàng'}
            {diagnostics?.appVersion ? ` · v${diagnostics.appVersion}` : ''}
          </span>
        </div>
        <div className="footer-icons">
          <button
            type="button"
            className="icon-btn ghost tip tip-left"
            data-tip="Trạng thái hệ thống"
            aria-label="Trạng thái hệ thống"
            onClick={() => onOpenSettings('system')}
          >
            <Activity size={14} />
          </button>
          <button
            type="button"
            className="icon-btn ghost tip tip-left"
            data-tip="Cài đặt"
            aria-label="Cài đặt chất lượng"
            onClick={() => onOpenSettings('quality')}
          >
            <Settings size={14} />
          </button>
        </div>
      </div>
    </aside>
  );
}

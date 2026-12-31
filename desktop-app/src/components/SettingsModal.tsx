import { useState } from 'react';
import { X } from 'lucide-react';
import { ControlMode, EnvironmentDiagnostics, StreamSettings } from '@shared/protocol';

interface SettingsModalProps {
  initialTab: 'quality' | 'system';
  settings: StreamSettings;
  controlMode: ControlMode;
  canUseAdbControl: boolean;
  diagnostics: EnvironmentDiagnostics | null;
  iosInstructions: string[];
  onSaveSettings: (next: StreamSettings, nextControl: ControlMode) => void;
  onClose: () => void;
}

export function SettingsModal({
  initialTab,
  settings,
  controlMode,
  canUseAdbControl,
  diagnostics,
  iosInstructions,
  onSaveSettings,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'quality' | 'system'>(initialTab);
  const [draft, setDraft] = useState<StreamSettings>(settings);
  const [draftControl, setDraftControl] = useState<ControlMode>(controlMode);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt và hệ thống"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div className="tab-strip" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'quality'}
              className={`tab-btn ${tab === 'quality' ? 'active' : ''}`}
              onClick={() => setTab('quality')}
            >
              Chất lượng
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'system'}
              className={`tab-btn ${tab === 'system' ? 'active' : ''}`}
              onClick={() => setTab('system')}
            >
              Hệ thống
            </button>
          </div>

          <button
            type="button"
            className="icon-btn ghost"
            aria-label="Đóng"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        {tab === 'quality' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="max-size">Độ phân giải</label>
                <select
                  id="max-size"
                  className="select-input"
                  value={draft.requestedMaxSize}
                  onChange={(e) =>
                    setDraft({ ...draft, requestedMaxSize: Number(e.target.value) })
                  }
                >
                  <option value={720}>720p (Siêu mượt)</option>
                  <option value={1080}>1080p (Cân bằng)</option>
                  <option value={1440}>1440p (Sắc nét)</option>
                  <option value={2160}>Gốc (Tối đa)</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="fps">Tốc độ khung</label>
                <select
                  id="fps"
                  className="select-input"
                  value={draft.requestedFps}
                  onChange={(e) => setDraft({ ...draft, requestedFps: Number(e.target.value) })}
                >
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                  <option value={90}>90 FPS</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="bitrate">Bitrate</label>
                <select
                  id="bitrate"
                  className="select-input"
                  value={draft.requestedBitrate}
                  onChange={(e) =>
                    setDraft({ ...draft, requestedBitrate: Number(e.target.value) })
                  }
                >
                  <option value={4_000_000}>4 Mbps</option>
                  <option value={8_000_000}>8 Mbps</option>
                  <option value={12_000_000}>12 Mbps</option>
                  <option value={16_000_000}>16 Mbps</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="codec">Bộ mã hóa</label>
                <select
                  id="codec"
                  className="select-input"
                  value={draft.requestedCodec}
                  onChange={(e) =>
                    setDraft({ ...draft, requestedCodec: e.target.value as 'h264' | 'h265' })
                  }
                >
                  <option value="h264">H.264</option>
                  <option value="h265">H.265 (HEVC)</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="control-mode">Chế độ điều khiển</label>
              <select
                id="control-mode"
                className="select-input"
                value={draftControl}
                disabled={!canUseAdbControl}
                onChange={(e) => setDraftControl(e.target.value as ControlMode)}
              >
                <option value="apk-accessibility">App trên điện thoại (Không cần USB Debugging)</option>
                <option value="adb-hybrid">ADB USB (khi bật USB Debugging)</option>
              </select>
            </div>

            <label className="toggle-row">
              <span>Truyền âm thanh hệ thống</span>
              <input
                type="checkbox"
                checked={draft.audioEnabled}
                onChange={(e) => setDraft({ ...draft, audioEnabled: e.target.checked })}
              />
            </label>

            <button
              type="button"
              className="btn-primary-full"
              onClick={() => {
                onSaveSettings(draft, draftControl);
                onClose();
              }}
            >
              Áp dụng
            </button>
          </>
        ) : (
          <>
            <div className="diag-list">
              <div className="diag-row">
                <span>Phiên bản Desktop</span>
                <span className="diag-ok">
                  v{diagnostics?.appVersion ?? '1.0.0'} · Protocol v{diagnostics?.protocolVersion ?? 1}
                </span>
              </div>
              <div className="diag-row">
                <span>USB / Mạng nội bộ</span>
                <span className={diagnostics?.usbAoaAvailable ? 'diag-ok' : 'diag-warn'}>
                  {diagnostics?.usbAoaAvailable ? 'Sẵn sàng' : 'Chưa khả dụng'}
                </span>
              </div>
              <div className="diag-row">
                <span>FFmpeg (Quay MP4)</span>
                <span className={diagnostics?.ffmpegPath ? 'diag-ok' : 'diag-warn'}>
                  {diagnostics?.ffmpegPath ? 'Đã cài' : 'Chưa có'}
                </span>
              </div>
              <div className="diag-row">
                <span>ADB (Tùy chọn)</span>
                <span className={diagnostics?.adbPath ? 'diag-ok' : 'diag-warn'}>
                  {diagnostics?.adbVersion ? 'Sẵn sàng' : 'Chưa cài'}
                </span>
              </div>
              <div className="diag-row">
                <span>APK Android</span>
                <span className={diagnostics?.bundledApkPath ? 'diag-ok' : 'diag-warn'}>
                  {diagnostics?.bundledApkPath ? 'device-connect.apk' : 'Chưa build'}
                </span>
              </div>
              <div className="diag-row">
                <span>iOS usbmuxd</span>
                <span className={diagnostics?.usbmuxAvailable ? 'diag-ok' : 'diag-warn'}>
                  {diagnostics?.usbmuxAvailable ? 'Đã kết nối' : 'Chưa chạy'}
                </span>
              </div>
            </div>

            <div className="hint-box">
              <strong>Mẹo kết nối nhanh:</strong>
              <span>• Android: Bật Chia sẻ kết nối qua USB (USB Tethering) hoặc dùng chung Wi-Fi, mở app → Bắt đầu.</span>
              {iosInstructions[0] && <span>• iOS: Cắm cáp USB &amp; chọn Tin cậy (cần Apple Devices/iTunes trên Windows).</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

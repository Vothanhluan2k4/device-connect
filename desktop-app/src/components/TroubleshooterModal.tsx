import { X } from 'lucide-react';
import { EnvironmentDiagnostics } from '@shared/protocol';

interface TroubleshooterModalProps {
  diagnostics: EnvironmentDiagnostics | null;
  iosInstructions: string[];
  onClose: () => void;
}

export function TroubleshooterModal({
  diagnostics,
  iosInstructions,
  onClose,
}: TroubleshooterModalProps) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="diag-title">
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="diag-title">System Diagnostics &amp; Plug-and-Play USB Setup</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close diagnostics">
            <X size={14} />
          </button>
        </div>

        <div className="diag-table">
          <div className="diag-row">
            <span>USB Plug &amp; Play (AOA)</span>
            <span>{diagnostics?.usbAoaAvailable ? 'Ready (No USB Debugging needed)' : 'Unavailable'}</span>
          </div>
          <div className="diag-row">
            <span>FFmpeg (MP4 Muxer)</span>
            <span>{diagnostics?.ffmpegPath ?? 'Not found in PATH'}</span>
          </div>
          <div className="diag-row">
            <span>Android APK</span>
            <span>{diagnostics?.bundledApkPath ?? 'Run gradlew assembleDebug'}</span>
          </div>
          <div className="diag-row">
            <span>ADB (Optional Fallback)</span>
            <span>{diagnostics?.adbVersion ?? 'Not required for AOA mode'}</span>
          </div>
          <div className="diag-row">
            <span>iOS usbmuxd</span>
            <span>{diagnostics?.usbmuxAvailable ? 'Connected' : 'Not running'}</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontSize: 12 }}>Android Plug-and-Play (No USB Debugging)</strong>
          <p style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
            1. Install the Device Connect app once on Android (no Developer Options or USB Debugging
            required). 2. Plug in a USB data/charging cable and click &quot;Mirror via USB&quot;.
            3. Tap &quot;OK&quot; on the Android &quot;Open Device Connect?&quot; popup and approve
            screen sharing. 4. On Windows, if raw USB access is blocked by the default MTP driver,
            bind WinUSB to the Android Accessory interface (VID 0x18D1 / PID 0x2D00) once using
            Zadig or the Windows USB driver installer.
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontSize: 12 }}>iOS (iPhone / iPad) Notes</strong>
          {iosInstructions.map((line, i) => (
            <p key={i} style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
              • {line}
            </p>
          ))}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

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
          <h2 id="diag-title">System Diagnostics &amp; USB Setup</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close diagnostics">
            <X size={14} />
          </button>
        </div>

        <div className="diag-table">
          <div className="diag-row">
            <span>ADB Binary</span>
            <span>{diagnostics?.adbPath ?? 'Not found (install Platform-Tools)'}</span>
          </div>
          <div className="diag-row">
            <span>ADB Version</span>
            <span>{diagnostics?.adbVersion ?? 'Unavailable'}</span>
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
            <span>iOS usbmuxd</span>
            <span>{diagnostics?.usbmuxAvailable ? 'Connected' : 'Not running'}</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontSize: 12 }}>Android Checklist</strong>
          <p style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
            1. Enable Developer Options &amp; USB Debugging on Android. 2. Tap &quot;Always allow&quot;
            on the RSA prompt. 3. Open Device Connect on phone and tap &quot;Start USB Mirror&quot;.
            4. If using pure APK Accessibility mode on Android 13+, open App Info → Menu → Allow
            restricted settings.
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

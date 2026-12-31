import { useState } from 'react';
import { X } from 'lucide-react';
import { StreamSettings } from '@shared/protocol';

interface StreamSettingsModalProps {
  settings: StreamSettings;
  onSave: (next: StreamSettings) => void;
  onClose: () => void;
}

export function StreamSettingsModal({ settings, onSave, onClose }: StreamSettingsModalProps) {
  const [draft, setDraft] = useState<StreamSettings>(settings);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="settings-title">Stream Quality Settings</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close settings">
            <X size={14} />
          </button>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="max-size">Max Resolution</label>
            <select
              id="max-size"
              className="select-input"
              value={draft.requestedMaxSize}
              onChange={(e) => setDraft({ ...draft, requestedMaxSize: Number(e.target.value) })}
            >
              <option value={720}>720p (Ultra Fast)</option>
              <option value={1080}>1080p (Balanced)</option>
              <option value={1440}>1440p (Sharp)</option>
              <option value={2160}>Native (Max)</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="fps">Target FPS</label>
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
            <label htmlFor="bitrate">Video Bitrate</label>
            <select
              id="bitrate"
              className="select-input"
              value={draft.requestedBitrate}
              onChange={(e) => setDraft({ ...draft, requestedBitrate: Number(e.target.value) })}
            >
              <option value={4_000_000}>4 Mbps</option>
              <option value={8_000_000}>8 Mbps (Recommended)</option>
              <option value={12_000_000}>12 Mbps</option>
              <option value={16_000_000}>16 Mbps</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="codec">Hardware Codec</label>
            <select
              id="codec"
              className="select-input"
              value={draft.requestedCodec}
              onChange={(e) =>
                setDraft({ ...draft, requestedCodec: e.target.value as 'h264' | 'h265' })
              }
            >
              <option value="h264">H.264 (AVC — Fastest)</option>
              <option value="h265">H.265 (HEVC — Higher Efficiency)</option>
            </select>
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={draft.audioEnabled}
            onChange={(e) => setDraft({ ...draft, audioEnabled: e.target.checked })}
          />
          <span>Stream internal system audio (Opus 48kHz — Android 10+)</span>
        </label>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Apply to Stream
          </button>
        </div>
      </div>
    </div>
  );
}

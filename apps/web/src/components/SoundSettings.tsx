import { SWITCH_LABELS, SWITCH_TYPES } from "../audio/keySounds";
import type { Settings } from "../storage";

interface Props {
  settings: Settings;
  onUpdate: (patch: Partial<Settings>) => void;
  /** いまの設定で試し打ちの音を鳴らす */
  onPreview: () => void;
}

/** 効果音の入切・大きさ・キーの音の種類。変えるとその場で試し打ちが鳴る(D-151) */
export function SoundSettings({ settings, onUpdate, onPreview }: Props): JSX.Element {
  // 設定が反映されてから鳴らす
  const previewSoon = (): void => {
    window.setTimeout(onPreview, 30);
  };
  return (
    <div className="sound-settings">
      <label className="fl-check">
        <input
          type="checkbox"
          checked={settings.soundOn}
          onChange={(event) => {
            onUpdate({ soundOn: event.target.checked });
            if (event.target.checked) previewSoon();
          }}
        />
        効果音
      </label>
      <label className="sound-settings-volume">
        <span>大きさ</span>
        <input
          type="range"
          min={10}
          max={100}
          step={10}
          value={Math.round(settings.volume * 100)}
          disabled={!settings.soundOn}
          onChange={(event) => onUpdate({ volume: Number(event.target.value) / 100 })}
          onPointerUp={previewSoon}
          onKeyUp={previewSoon}
        />
      </label>
      <div className="sound-settings-switch" role="group" aria-label="キーの音">
        {SWITCH_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={settings.switchType === type}
            disabled={!settings.soundOn}
            onClick={() => {
              onUpdate({ switchType: type });
              previewSoon();
            }}
          >
            <b>{SWITCH_LABELS[type].name}</b>
            <span>{SWITCH_LABELS[type].note}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

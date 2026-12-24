import { useEffect, useState } from "react";
import type { CpuDifficulty, SurvivalDifficulty } from "@type-burst/game-core";
import { AttractBoard } from "../components/AttractBoard";
import { RomajiTicker } from "../components/RomajiTicker";
import { SoundSettings } from "../components/SoundSettings";
import { TypeToStart } from "../components/TypeToStart";
import type { GameMode } from "../game/GameController";
import { FEED_RENDERER_OPTIONS } from "../render/BoardRenderer";
import type { DuelRecord, FontScale, Settings } from "../storage";
import "../screens/LandingScreen.css";
import "./portal.css";

const SURVIVAL_TIERS: ReadonlyArray<{ id: SurvivalDifficulty; label: string; hint: string }> = [
  { id: "easy", label: "初級", hint: "単語だけ。はじめての人へ" },
  { id: "normal", label: "中級", hint: "短文中心。標準の手応え" },
  { id: "hard", label: "上級", hint: "標準文中心。慣れた人へ" },
  { id: "god", label: "神級", hint: "長文のみ。容赦なし" },
];
const CPU_LEVELS: ReadonlyArray<{ id: CpuDifficulty; label: string }> = [
  { id: "easy", label: "弱い" },
  { id: "normal", label: "ふつう" },
  { id: "hard", label: "強い" },
];
const FONT_SCALES: ReadonlyArray<{ value: FontScale; label: string }> = [
  { value: 1, label: "標準" },
  { value: 1.15, label: "大" },
  { value: 1.3, label: "特大" },
];
const TOGGLES = [
  { key: "reducedMotion", label: "演出を控えめにする" },
  { key: "highContrast", label: "くっきり表示(ハイコントラスト)" },
  { key: "showFurigana", label: "漢字に読みがなを表示" },
] as const;

interface Props {
  settings: Settings;
  firstRun: boolean;
  survivalDifficulty: SurvivalDifficulty;
  cpuDifficulty: CpuDifficulty;
  best: number;
  duelRecord: DuelRecord;
  onUpdateSettings: (patch: Partial<Settings>) => void;
  onKeySound: () => void;
  onPreviewSound: () => void;
  onSelectSurvival: (difficulty: SurvivalDifficulty) => void;
  onSelectCpu: (difficulty: CpuDifficulty) => void;
  onStart: (mode: GameMode) => void;
  onShowGrowth: () => void;
}

export function PortalHome({
  settings,
  firstRun,
  survivalDifficulty,
  cpuDifficulty,
  best,
  duelRecord,
  onUpdateSettings,
  onKeySound,
  onPreviewSound,
  onSelectSurvival,
  onSelectCpu,
  onStart,
  onShowGrowth,
}: Props): JSX.Element {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const tier = SURVIVAL_TIERS.find((item) => item.id === survivalDifficulty) ?? SURVIVAL_TIERS[0]!;
  const startMain = (): void =>
    onStart(firstRun ? { type: "tutorial" } : { type: "survival", difficulty: survivalDifficulty });

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key !== "Enter" || event.repeat || event.defaultPrevented) return;
      // ボタンや設定にフォーカスがあるときは、その操作を優先する
      if (event.target instanceof HTMLElement && event.target.closest("button, input, a[href]")) return;
      event.preventDefault();
      startMain();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  return (
    <div className="screen landing fl pt">
      <header className="fl-head">
        <span className="fl-brand">
          <img src="/icon-512.png" alt="" width={36} height={36} />
          <span className="fl-wordmark">TYPE BURST</span>
        </span>
        <span className="fl-spacer" />
        <button type="button" className="f-btn" onClick={onShowGrowth}>
          成長記録
        </button>
        <button
          type="button"
          className={`f-btn fl-gear${settingsOpen ? " fl-gear-on" : ""}`}
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          設定
        </button>
      </header>

      {settingsOpen && (
        <section className="fl-settings f-card" aria-label="設定">
          <div className="fl-settings-group">
            <span className="f-lab">音</span>
            <SoundSettings settings={settings} onUpdate={onUpdateSettings} onPreview={onPreviewSound} />
          </div>
          <div className="fl-settings-group">
            <span className="f-lab">表示</span>
            {TOGGLES.map(({ key, label }) => (
              <label key={key} className="fl-check">
                <input
                  type="checkbox"
                  checked={settings[key]}
                  onChange={(event) => onUpdateSettings({ [key]: event.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
          <div className="fl-settings-group">
            <span className="f-lab">文字サイズ</span>
            <div className="f-seg fl-font-seg" role="group" aria-label="文字サイズ">
              {FONT_SCALES.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={settings.fontScale === value}
                  onClick={() => onUpdateSettings({ fontScale: value })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="fl-hero">
        <div className="fl-pitch">
          <h1 className="fl-h1">
            <span className="fl-h1-brand">TYPE BURST（タイプバースト）</span>
            <span className="fl-h1-copy">
              打って消す。
              <br />
              つなげて競う。
            </span>
          </h1>
          <p className="fl-lede">
            日本語をローマ字で打ってブロックを消すタイピングゲーム。同じ色がつながればまとめて消えて連鎖。
            <strong>速さだけでなく「どこを消すか」</strong>で盤面が変わります。遊ぶにはキーボードが必要です。
          </p>

          <button type="button" className="f-btn-primary fl-play" onClick={startMain}>
            <span>{firstRun ? "30秒の練習から始める" : `${tier.label}で始める`}</span>
            <span className="f-key">ENTER</span>
          </button>
          <TypeToStart onKey={onKeySound} onComplete={startMain} />

          <div className="fl-tiers">
            <div className="f-seg" role="group" aria-label="サバイバルの難易度">
              {SURVIVAL_TIERS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === survivalDifficulty}
                  onClick={() => onSelectSurvival(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="fl-tier-hint">
              <span>{tier.hint}</span>
              {best > 0 && (
                <span>
                  自己ベスト <b className="f-num">{best.toLocaleString("en-US")}</b>
                </span>
              )}
            </p>
          </div>

          <button
            type="button"
            className="f-link fl-tutorial-link"
            onClick={() =>
              onStart(firstRun ? { type: "survival", difficulty: survivalDifficulty } : { type: "tutorial" })
            }
          >
            {firstRun ? `説明を飛ばして${tier.label}へ` : "30秒の練習をもう一度"}
          </button>

          <section className="pt-duel f-card" aria-labelledby="pt-duel-title">
            <div className="pt-duel-head">
              <h2 id="pt-duel-title">CPUと対戦</h2>
              <span className="f-lab">
                {duelRecord[cpuDifficulty].wins}勝 {duelRecord[cpuDifficulty].losses}敗
              </span>
            </div>
            <div className="f-seg" role="group" aria-label="CPUの強さ">
              {CPU_LEVELS.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={id === cpuDifficulty} onClick={() => onSelectCpu(id)}>
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="f-btn"
              onClick={() => onStart({ type: "duel", difficulty: cpuDifficulty })}
            >
              対戦する
            </button>
          </section>
        </div>

        <section className="fl-feed" aria-label="実際のゲーム画面">
          <div className="fl-feed-frame">
            <AttractBoard reducedMotion={settings.reducedMotion} options={FEED_RENDERER_OPTIONS} />
          </div>
          <RomajiTicker reducedMotion={settings.reducedMotion} />
        </section>
      </section>

      <p className="pt-note">
        公式サイト(type-burst.com)では、世界ランキング、毎日の共通盤面、友だちとの勝負リンクも遊べます。
      </p>
    </div>
  );
}

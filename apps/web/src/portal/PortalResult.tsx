import { useEffect } from "react";
import type { GameResult } from "../game/GameController";
import { useFitToViewport } from "../hooks/useFitToViewport";
import type { DuelRecord } from "../storage";
import "../screens/ResultScreen.css";

const SURVIVAL_LABELS = { easy: "初級", normal: "中級", hard: "上級", god: "神級" } as const;
const CPU_LABELS = { easy: "弱い", normal: "ふつう", hard: "強い" } as const;

interface Props {
  result: Exclude<GameResult, { mode: "daily" }>;
  previousBest: number;
  duelRecord: DuelRecord;
  reducedMotion: boolean;
  onRetry: () => void;
  onBackToTitle: () => void;
  onShowAnalysis: () => void;
}

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }): JSX.Element {
  return (
    <div className="fr-stat">
      <dt className="f-lab">{label}</dt>
      <dd>
        <span className="f-num fr-stat-num">{value}</span>
        {unit && <span className="f-lab fr-unit">{unit}</span>}
      </dd>
    </div>
  );
}

/** ランキング送信と共有を持たない結果画面。見た目は本体の結果画面の部品を使う。 */
export function PortalResult({
  result,
  previousBest,
  duelRecord,
  reducedMotion,
  onRetry,
  onBackToTitle,
  onShowAnalysis,
}: Props): JSX.Element {
  const { ref, style } = useFitToViewport<HTMLDivElement>();
  const survival = result.mode === "survival" ? result.summary : null;
  const duel = result.mode === "duel" ? result.summary : null;
  const player = survival ?? duel!.player;
  const isBest = survival !== null && survival.score > previousBest;
  const retryLabel = survival ? "もう一戦" : "再戦";

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const onControl =
        event.target instanceof HTMLElement && event.target.closest("button, a[href]") !== null;
      if (event.defaultPrevented || event.repeat) return;
      if (event.key === "Enter" && !onControl) {
        event.preventDefault();
        onRetry();
      } else if (event.key === "Escape") {
        onBackToTitle();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onBackToTitle, onRetry]);

  return (
    <div className={`screen result fr pt-result${reducedMotion ? " result-motion-reduced" : ""}`}>
      <div ref={ref} style={style} className="fr-frame">
        <header className="fr-head">
          <img src="/icon-512.png" alt="TYPE BURST" width={36} height={36} className="fr-logo" />
          <span className="fr-diff">
            {survival ? SURVIVAL_LABELS[survival.difficulty] : `CPU ${CPU_LABELS[duel!.difficulty]}`}
          </span>
          <span className="fr-mode">{survival ? "サバイバル 終了" : "CPU対戦 終了"}</span>
          <span className="fr-spacer" />
          <span className="fr-keyhint" aria-hidden="true">
            <span>{retryLabel}</span>
            <kbd>Enter</kbd>
            <span>タイトルへ</span>
            <kbd>Esc</kbd>
          </span>
        </header>

        <section className="fr-main" aria-label="今回の結果">
          {duel && (
            <h2 className={`fr-verdict ${duel.won ? "fr-win" : "fr-lose"}`}>{duel.won ? "勝ち!" : "負け…"}</h2>
          )}
          <div className="fr-score-head">
            <span className="f-lab">スコア</span>
            {isBest && <span className="f-chip f-chip-lime fr-best">自己ベスト更新</span>}
          </div>
          <p className="f-num fr-score">{player.score.toLocaleString("en-US")}</p>
          <p className="fr-delta">
            {survival
              ? previousBest > 0
                ? `これまでの自己ベスト ${previousBest.toLocaleString("en-US")}`
                : "この難易度で はじめての記録"
              : `CPUのスコア ${duel!.cpu.score.toLocaleString("en-US")} ／ 通算 ${duelRecord[duel!.difficulty].wins}勝 ${duelRecord[duel!.difficulty].losses}敗`}
          </p>
          <dl className="fr-stats fr-stats-4">
            <Stat label="最大れんさ" value={String(player.maxChain)} />
            <Stat label="打つ速さ" value={String(player.kpm)} unit="打/分" />
            <Stat label="正確さ" value={(player.accuracy * 100).toFixed(1)} unit="%" />
            <Stat label="遊んだ時間" value={formatTime(survival ? survival.survivedMs : duel!.durationMs)} />
          </dl>
          <div className="fr-actions">
            <button type="button" className="f-btn-primary fr-again" onClick={onRetry} autoFocus>
              {retryLabel} <span className="f-key">ENTER</span>
            </button>
            <button type="button" className="f-btn" onClick={onShowAnalysis}>
              タイピング分析
            </button>
            <button type="button" className="f-btn" onClick={onBackToTitle}>
              タイトルへ
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

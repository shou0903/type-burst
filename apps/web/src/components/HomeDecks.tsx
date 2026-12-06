import { useEffect, useRef, useState } from "react";
import type { SurvivalDifficulty } from "@type-burst/game-core";
import type { LifetimeProgress } from "@type-burst/progression";
import { fetchRanking, type RankingResponse } from "../ranking";
import type { StoredResult } from "../storage";

/**
 * ホーム画面の副次導線タイル(D-086、D-120で新デザインへ)。
 *
 * 以前はアイコンと見出しだけで枠に対して中身が乏しく、間延びして見えていた。
 * 既に手元にある/取得できるデータ(世界ランキングの上位・生涯累計・直近の
 * スコア推移)を実際に載せ、押す前から価値が分かるようにする。
 */

const DIFFICULTY_LABELS: Record<SurvivalDifficulty, string> = {
  easy: "初級",
  normal: "中級",
  hard: "上級",
  god: "神級",
};

/** 直近スコアの推移と自己記録。押すと成長記録へ */
export function GrowthDeck({
  progress,
  results,
  difficulty,
  onOpen,
}: {
  progress: LifetimeProgress;
  results: StoredResult[];
  difficulty: SurvivalDifficulty;
  onOpen: () => void;
}): JSX.Element {
  // 同じ難易度だけを比較する。初級と神級を一本の線に混ぜると、
  // 難易度差を「上達・停滞」と誤認させてしまう。
  const comparableResults = results.filter(
    (entry) => (entry.difficulty ?? "normal") === difficulty,
  );
  // 直近12件を古い→新しい順に。1件しかない場合は線を描かない
  const points = comparableResults
    .slice(0, 12)
    .map((r) => r.score)
    .reverse();
  const comparableGames = comparableResults.length;
  // グラフは2点以上で初めて「推移」として読める。1戦だけの線を成長と
  // 誤解させず、必要な追加プレイ数も実際の残数に合わせて案内する。
  const hasComparableHistory = comparableGames >= 2;

  return (
    <button type="button" className="fl-mode fl-mode-growth" onClick={onOpen}>
      <span className="fl-mode-head">
        <b className="fl-mode-title">成長記録</b>
        <span className="f-lab">
          {DIFFICULTY_LABELS[difficulty]}
          {progress.totalGames > 0 && `・累計${progress.totalGames}戦`}
        </span>
      </span>

      {hasComparableHistory ? (
        <>
          <span className="fl-spark-wrap">
            <Sparkline values={points} />
          </span>
          <span className="fl-micro">
            <span>
              <b className="f-num">{Math.round(progress.bestKpm)}</b>
              <i>最高の打つ速さ</i>
            </span>
            <span>
              <b className="f-num">{progress.maxChainEver}</b>
              <i>最大れんさ</i>
            </span>
          </span>
        </>
      ) : (
        <span className="fl-mode-empty">
          {progress.totalGames > 0
            ? `${DIFFICULTY_LABELS[difficulty]}の比較記録は${comparableGames}件。あと${Math.max(1, 2 - comparableGames)}回で推移が表示されます`
            : "プレイすると、打つ速さと正確さの伸びがここに記録されます"}
        </span>
      )}

      <span className="fl-mode-foot">推移をくわしく見る</span>
    </button>
  );
}

/** 何を学べるかを先に見せる。押すとチュートリアルへ */
export function TutorialDeck({ onOpen }: { onOpen: () => void }): JSX.Element {
  return (
    <button type="button" className="fl-mode fl-mode-tutorial" onClick={onOpen}>
      <span className="fl-mode-head">
        <b className="fl-mode-title">チュートリアル</b>
        <span className="f-lab">7ステップ</span>
      </span>

      <span className="fl-learn">
        <span>
          <i className="fl-glyph fl-glyph-fire" aria-hidden="true">▲</i>打って消す
        </span>
        <span>
          <i className="fl-glyph fl-glyph-water" aria-hidden="true">●</i>3個で消える
        </span>
        <span>
          <i className="fl-glyph fl-glyph-wind" aria-hidden="true">◆</i>落ちてれんさ
        </span>
        <span>
          <i className="fl-glyph fl-glyph-light" aria-hidden="true">★</i>TYPE BURST
        </span>
      </span>

      <span className="fl-mode-foot">遊びながら覚える</span>
    </button>
  );
}

const SPARK_W = 220;
const SPARK_H = 44;

/** 外部ライブラリを使わない素のSVG折れ線(既存のGrowthChartと同じ方針) */
function Sparkline({ values }: { values: number[] }): JSX.Element {
  if (values.length < 2) {
    return <span className="fl-mode-empty">記録が増えると推移が出ます</span>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = (SPARK_W * i) / (values.length - 1);
    const y = SPARK_H - 3 - (SPARK_H - 6) * ((v - min) / span);
    return { x, y };
  });
  const line = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `0,${SPARK_H} ${line} ${SPARK_W},${SPARK_H}`;
  const last = pts[pts.length - 1]!;

  return (
    <svg
      className="fl-spark"
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`直近${values.length}戦のスコア推移`}
    >
      <polygon points={area} className="fl-spark-area" />
      <polyline points={line} className="fl-spark-line" />
      <circle cx={last.x} cy={last.y} r="3" className="fl-spark-dot" />
    </svg>
  );
}

/**
 * ホーム右列のランキング(D-120)。上位8件と、記録があれば本人の順位を実データで出す。
 * 順位・名前・スコアはAPIの値だけを表示し、見本の値は使わない。playerIdは表示しない。
 */
export function RankingTower({
  difficulty,
  onChangeDifficulty,
  onOpen,
}: {
  difficulty: SurvivalDifficulty;
  onChangeDifficulty: (difficulty: SurvivalDifficulty) => void;
  onOpen: () => void;
}): JSX.Element {
  const [state, setState] = useState<
    { s: "loading" } | { s: "error" } | { s: "ok"; data: RankingResponse }
  >({ s: "loading" });
  const [retryNonce, setRetryNonce] = useState(0);
  const lastRequestAtRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    lastRequestAtRef.current = Date.now();
    setState({ s: "loading" });
    fetchRanking(difficulty, 8)
      .then((data) => {
        if (!cancelled) setState({ s: "ok", data });
      })
      .catch(() => {
        if (!cancelled) setState({ s: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [difficulty, retryNonce]);

  useEffect(() => {
    const refreshIfStale = (): void => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRequestAtRef.current < 15_000) return;
      setRetryNonce((value) => value + 1);
    };
    window.addEventListener("focus", refreshIfStale);
    document.addEventListener("visibilitychange", refreshIfStale);
    const timer = window.setInterval(refreshIfStale, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshIfStale);
      document.removeEventListener("visibilitychange", refreshIfStale);
    };
  }, []);

  const entries = state.s === "ok" ? state.data.entries.slice(0, 8) : [];
  const viewer = state.s === "ok" ? state.data.viewer : null;
  const top = entries[0]?.score ?? null;
  const viewerListed = viewer !== null && viewer.rank <= entries.length;

  return (
    <aside className="fl-tower" aria-label="ランキング">
      <div className="f-band">
        <span>ランキング</span>
        <span className="fl-tower-sub">首位との差</span>
      </div>
      <div className="f-seg fl-tower-tabs" role="group" aria-label="ランキングの難易度">
        {(Object.keys(DIFFICULTY_LABELS) as SurvivalDifficulty[]).map((d) => (
          <button key={d} type="button" aria-pressed={d === difficulty} onClick={() => onChangeDifficulty(d)}>
            {DIFFICULTY_LABELS[d]}
          </button>
        ))}
      </div>

      {state.s === "loading" && (
        <p className="fl-tower-empty" role="status" aria-live="polite">
          ランキングを読み込み中…
        </p>
      )}
      {state.s === "error" && (
        <div className="fl-tower-empty" role="alert">
          <p>いまはランキングを取得できません。</p>
          <button type="button" className="f-btn" onClick={() => setRetryNonce((value) => value + 1)}>
            再読み込み
          </button>
        </div>
      )}
      {state.s === "ok" && entries.length === 0 && (
        <p className="fl-tower-empty">{DIFFICULTY_LABELS[difficulty]}の記録はまだありません。最初のランカーになろう。</p>
      )}
      {entries.length > 0 && (
        <ol className="fl-tower-list">
          {entries.map((entry, i) => {
            const rank = entry.rank ?? i + 1;
            const mine = viewer !== null && viewer.rank === rank && viewer.score === entry.score;
            return (
              <li key={entry.id} className={`fl-row${mine ? " fl-row-mine" : ""}`}>
                <span className={`fl-rank f-num${rank === 1 ? " fl-rank-top" : ""}`}>{rank}</span>
                <span className="fl-name">{entry.nickname}</span>
                <span className="fl-score f-num">{entry.score.toLocaleString("en-US")}</span>
                <span className="fl-gap f-num">
                  {top === null || rank === 1 ? "首位" : `−${(top - entry.score).toLocaleString("en-US")}`}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {viewer && !viewerListed && (
        <div className="fl-row fl-row-mine fl-row-viewer">
          <span className="fl-rank f-num fl-rank-me">{viewer.rank}</span>
          <span className="fl-name">あなた</span>
          <span className="fl-score f-num">{viewer.score.toLocaleString("en-US")}</span>
          <span className="fl-gap f-num">{top === null ? "" : `−${(top - viewer.score).toLocaleString("en-US")}`}</span>
        </div>
      )}
      <button type="button" className="f-link fl-tower-more" onClick={onOpen}>
        すべての順位を見る
      </button>
    </aside>
  );
}

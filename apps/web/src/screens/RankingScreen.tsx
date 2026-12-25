import { useEffect, useRef, useState } from "react";
import type { SurvivalDifficulty } from "@type-burst/game-core";
import { fetchRanking, type RankingEntry, type RankingViewer } from "../ranking";
import { trackBehaviorEvent } from "../behaviorTelemetry";
import "./RankingScreen.css";

const SURVIVAL_DIFFICULTY_LABELS: Record<SurvivalDifficulty, string> = {
  easy: "初級",
  normal: "中級",
  hard: "上級",
  god: "神級",
};

const DIFFICULTY_ORDER: readonly SurvivalDifficulty[] = ["easy", "normal", "hard", "god"];

interface Props {
  onBack: (difficulty?: SurvivalDifficulty) => void;
  initialDifficulty?: SurvivalDifficulty;
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; entries: RankingEntry[]; viewer: RankingViewer | null; total?: number };

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * ランキング画面(D-120: 新デザインF案)。
 * 中継番組の「順位の塔」を横に開いた形。1位はライムの札、自分の行はコバルトの枠。
 * 右の列に自分のベストと順位、ランキングのきまりを置く。
 * 取得・自動更新・計測の仕組みは D-086 以降のまま変えていない。
 */
export function RankingScreen({ onBack, initialDifficulty = "normal" }: Props): JSX.Element {
  const [difficulty, setDifficulty] = useState<SurvivalDifficulty>(initialDifficulty);
  const [view, setView] = useState<"players" | "legacy">("players");
  const [retryNonce, setRetryNonce] = useState(0);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const pendingLoadActionRef = useRef<
    "open" | "difficulty_easy" | "difficulty_normal" | "difficulty_hard" | "difficulty_god" | "retry"
  >("open");
  const lastRequestKeyRef = useRef<string | null>(null);
  const activeLoadActionRef = useRef<
    "open" | "difficulty_easy" | "difficulty_normal" | "difficulty_hard" | "difficulty_god" | "retry"
  >("open");
  const lastRequestAtRef = useRef(0);

  useEffect(() => {
    const refreshIfStale = (): void => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRequestAtRef.current < 15_000) return;
      pendingLoadActionRef.current = "retry";
      setRefreshNonce((value) => value + 1);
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

  useEffect(() => {
    let cancelled = false;
    const requestKey = `${difficulty}:${view}:${retryNonce}:${refreshNonce}`;
    const isNewRequest = lastRequestKeyRef.current !== requestKey;
    const action = isNewRequest ? pendingLoadActionRef.current : activeLoadActionRef.current;
    if (isNewRequest) {
      trackBehaviorEvent("ranking_action", {
        surface: "world",
        action,
        difficulty,
        status: "started",
      });
      lastRequestKeyRef.current = requestKey;
      activeLoadActionRef.current = action;
      pendingLoadActionRef.current = "open";
      lastRequestAtRef.current = Date.now();
    }
    setState({ status: "loading" });
    fetchRanking(difficulty, 100, view)
      .then((response) => {
        if (!cancelled) {
          setState({ status: "loaded", entries: response.entries, viewer: response.viewer, total: response.total });
          setLastUpdated(Date.now());
          trackBehaviorEvent("ranking_action", {
            surface: "world",
            action,
            difficulty,
            status: "success",
          });
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({ status: "error", message: e instanceof Error ? e.message : "不明なエラー" });
          trackBehaviorEvent("ranking_action", {
            surface: "world",
            action,
            difficulty,
            status: "error",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [difficulty, view, refreshNonce, retryNonce]);

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onBack(difficulty);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [difficulty, onBack]);

  const entries =
    state.status === "loaded"
      ? state.entries.map((entry, index) => ({ ...entry, rank: entry.rank ?? index + 1 }))
      : [];
  const viewer = state.status === "loaded" ? state.viewer : null;
  const leaderScore = entries[0]?.score ?? null;
  const difficultyLabel = SURVIVAL_DIFFICULTY_LABELS[difficulty];
  // 自分の行: プレイヤーベストの表で、順位と点数が自分の記録と一致する行
  const isViewerRow = (entry: RankingEntry & { rank: number }): boolean =>
    view === "players" && viewer !== null && entry.rank === viewer.rank && entry.score === viewer.score;

  return (
    <div className="screen fk">
      <div className="fk-frame">
        <header className="fk-head">
          <span className="fk-brand">
            <img src="/icon-512.png" alt="" width={36} height={36} />
            <span className="fk-wordmark">TYPE BURST</span>
          </span>
          <span className="fk-spacer" />
          <button className="f-btn fk-back" onClick={() => onBack(difficulty)} autoFocus>
            タイトルへ <kbd>Esc</kbd>
          </button>
        </header>

        <div className="fk-layout">
          <section className="fk-tower" aria-labelledby="fk-title">
            <h1 id="fk-title" className="fk-title">ランキング</h1>
            <p className="fk-lede">
              {view === "players"
                ? "難易度ごとに、ひとりの最高記録を1件だけ並べます。再挑戦でベストを更新しよう。"
                : "プレイヤー識別を入れる前の記録です。同じ人の記録が複数含まれる場合があります。"}
            </p>

            <div className="fk-controls">
              <div className="f-seg fk-tabs" role="group" aria-label="難易度">
                {DIFFICULTY_ORDER.map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={d === difficulty}
                    onClick={() => {
                      if (d === difficulty) return;
                      pendingLoadActionRef.current = `difficulty_${d}` as
                        | "difficulty_easy"
                        | "difficulty_normal"
                        | "difficulty_hard"
                        | "difficulty_god";
                      setDifficulty(d);
                    }}
                  >
                    {SURVIVAL_DIFFICULTY_LABELS[d]}
                  </button>
                ))}
              </div>
              <div className="fk-views" role="group" aria-label="記録の種類">
                <button type="button" aria-pressed={view === "players"} onClick={() => setView("players")}>
                  プレイヤーベスト
                </button>
                <button type="button" aria-pressed={view === "legacy"} onClick={() => setView("legacy")}>
                  以前の記録
                </button>
              </div>
            </div>

            <div className="fk-meta">
              <span className="f-lab">
                {state.status === "loaded" && state.total !== undefined
                  ? `${view === "players" ? `参加 ${state.total.toLocaleString()}人` : `保存記録 ${state.total.toLocaleString()}件`} ・ 上位${Math.min(100, state.total)}件を表示`
                  : "上位100件まで表示"}
              </span>
              <span className="fk-spacer" />
              {lastUpdated !== null && (
                <span className="f-lab" role="status" aria-live="polite">
                  最終更新 {new Intl.DateTimeFormat("ja-JP", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  }).format(lastUpdated)}
                </span>
              )}
              <button
                type="button"
                className="f-btn fk-refresh"
                disabled={state.status === "loading"}
                onClick={() => {
                  pendingLoadActionRef.current = "retry";
                  setRefreshNonce((value) => value + 1);
                }}
              >
                {state.status === "loading" ? "更新中…" : "最新の順位に更新"}
              </button>
            </div>

            <div className="fk-row fk-row-head" aria-hidden="true">
              <span>順位</span>
              <span>名前</span>
              <span className="fk-r">スコア</span>
              <span className="fk-r">最大れんさ</span>
              <span className="fk-r">生き残った時間</span>
              <span className="fk-r">首位との差</span>
            </div>

            {state.status === "loading" && (
              <p className="fk-status" role="status" aria-live="polite">
                ランキングを読み込み中…
              </p>
            )}
            {state.status === "error" && (
              <div className="fk-status fk-status-error" role="alert" aria-live="polite">
                <p>ランキングを取得できませんでした。時間をおいて再度お試しください。</p>
                <button
                  type="button"
                  className="f-btn"
                  onClick={() => {
                    pendingLoadActionRef.current = "retry";
                    setRetryNonce((value) => value + 1);
                  }}
                >
                  もう一度読み込む
                </button>
              </div>
            )}
            {state.status === "loaded" && entries.length === 0 && (
              <p className="fk-status" role="status">
                {difficultyLabel}の記録はまだありません。最初のランカーになろう！
              </p>
            )}

            {entries.length > 0 && (
              <ol className="fk-list" aria-label={`${difficultyLabel}の順位`}>
                {entries.map((e) => {
                  const mine = isViewerRow(e);
                  return (
                    <li
                      key={e.id}
                      className={`fk-row${e.rank === 1 ? " fk-row-leader" : ""}${mine ? " fk-row-mine" : ""}`}
                      aria-current={mine ? "true" : undefined}
                    >
                      <span className="fk-rank f-num" aria-label={`${e.rank}位`}>
                        {e.rank}
                      </span>
                      <span className="fk-name">
                        {e.nickname}
                        {mine && <span className="fk-you">あなた</span>}
                      </span>
                      <span className="fk-r f-num fk-score">{e.score.toLocaleString("en-US")}</span>
                      <span className="fk-r f-num fk-sub">{e.maxChain}</span>
                      <span className="fk-r f-num fk-sub">{formatTime(e.survivedMs)}</span>
                      <span className="fk-r f-num fk-gap">
                        {e.rank === 1 || leaderScore === null
                          ? "首位"
                          : `−${Math.max(0, leaderScore - e.score).toLocaleString("en-US")}`}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <aside className="fk-side" aria-label="あなたの記録">
            <div className="fk-mine">
              <span className="fk-mine-label">あなたの{difficultyLabel}ベスト</span>
              {viewer ? (
                <>
                  <div className="fk-mine-main">
                    <span className="f-num fk-mine-score">{viewer.score.toLocaleString("en-US")}</span>
                    <span className="fk-mine-rank">
                      <span className="f-num">{viewer.rank}</span>
                      <span>位</span>
                    </span>
                  </div>
                  <span className="fk-mine-sub">
                    全{viewer.total.toLocaleString()}人中 ・ 上位 {viewer.percentile.toFixed(1)}%
                  </span>
                  <span className="fk-mine-next">
                    {viewer.scoreToNext === null
                      ? "いま1位です"
                      : `次の順位まで あと ${viewer.scoreToNext.toLocaleString("en-US")}`}
                  </span>
                </>
              ) : (
                <p className="fk-mine-empty">
                  {state.status === "loading"
                    ? "読み込み中…"
                    : view === "legacy"
                      ? "以前の記録では、あなたの順位は出ません。「プレイヤーベスト」で確認できます。"
                      : "この難易度で遊んで記録を送ると、ここに順位が出ます。"}
                </p>
              )}
            </div>

            <section className="fk-rules" aria-labelledby="fk-rules-title">
              <h2 id="fk-rules-title">ランキングのきまり</h2>
              <ul>
                {view === "legacy" ? (
                  <>
                    <li>プレイヤー識別を入れる前の記録です。いま遊んだ記録は入りません</li>
                    <li>同じ人の記録が複数並ぶことがあります</li>
                    <li>表は上位100件までです</li>
                  </>
                ) : (
                  <>
                    <li>難易度ごとに、ひとりの最高得点だけを掲載します</li>
                    <li>表は上位100件まで。100位より下の自己ベストも保存して順位を数えています</li>
                    <li>順位は、ほかの人の記録更新に合わせて自動で更新されます</li>
                    <li>別の端末で同じ記録を使うには、設定の「データの引き継ぎ」を使ってください</li>
                    <li>同じ名前でも、別のプレイヤーの場合があります</li>
                  </>
                )}
              </ul>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}

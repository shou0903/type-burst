import { WordCollectionSection } from "../components/WordCollection";
import { useEffect, useRef, useState } from "react";
import type { FingerStat, KeyStat, SurvivalDifficulty, TypingAnalysis } from "@type-burst/game-core";
import { titleProgressForScore, type LifetimeProgress } from "@type-burst/progression";
import type { StoredResult } from "../storage";
import {
  buildWeeklyGrowth,
  type WeeklyAggregate,
  type WeeklyGrowthSummary,
} from "../weeklyGrowth";
import { trackBehaviorEvent } from "../behaviorTelemetry";
import { fingerForKey } from "../game/fingerGuide";
import "./AnalysisScreen.css";

interface Props {
  /**
   * null = 直前のプレイ結果を経由せずに開いた場合(例: タイトル画面の「成長記録」から)。
   * このとき、その場のキー分析・ペース比較などプレイ単位のセクションは表示せず、
   * 長期的な成長グラフと生涯累計成績のみを表示する。
   */
  analysis: TypingAnalysis | null;
  /** 直近の記録(新しい順、現在のプレイを含む場合がある)。DUELでは空配列 */
  recentHistory: StoredResult[];
  progress: LifetimeProgress;
  onBack: () => void;
  /** 空の成長記録から、選択中の難易度でそのまま始めるための導線(任意)。 */
  onStart?: () => void;
  /** ホームの成長記録から開いた場合に、選択中の難易度を維持する。 */
  initialDifficulty?: SurvivalDifficulty;
}

/** 成長グラフに表示する最大プレイ数(古すぎる記録まで詰め込むと見づらいため) */
const MAX_GROWTH_POINTS = 30;

/** JISキーボード配列に近い並び(段ごとに少しずつ右へずらす) */
const KEYBOARD_ROWS: readonly (readonly string[])[] = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m"],
];


const MIN_FINGER_ATTEMPTS = 3;
const MIN_SEGMENT_KEYSTROKES = 10;
const SURVIVAL_DIFFICULTY_LABELS: Record<SurvivalDifficulty, string> = {
  easy: "初級",
  normal: "中級",
  hard: "上級",
  god: "神級",
};

/**
 * 成長記録・タイピング分析画面(D-090で全面改修)。
 *
 * 以前は同じ体裁の箱を縦に並べるだけで「情報の一覧」に見えていた。
 * この画面の主役は「自分が伸びていること」なので、
 *  1. 称号の進捗を見出しとして最初に置く
 *  2. 自己ベストを盤面の属性色を使った「記録」として大きく見せる
 *  3. グラフに開始時からの伸び(%)を必ず添え、上達を数字で言い切る
 * という順で組み直した。プレイ単位の詳細分析はその下に置く。
 * 集計ロジック・文言生成は一切変更していない(見せ方だけの変更)。
 */
export function AnalysisScreen({
  analysis,
  recentHistory,
  progress,
  onBack,
  onStart,
  initialDifficulty,
}: Props): JSX.Element {
  const showingDailyHistory = recentHistory.some(
    (entry) => entry.mode === "daily" || entry.ruleset === "daily-v2",
  );
  const analysisScope =
    analysis === null ? "growth" : showingDailyHistory ? "daily" : recentHistory.length === 0 ? "duel" : "result";
  const analysisOpenTrackedRef = useRef(false);
  const availableDifficulties = Array.from(
    new Set(recentHistory.map((entry) => normalizeDifficulty(entry.difficulty))),
  );
  const [growthDifficulty, setGrowthDifficulty] = useState<SurvivalDifficulty>(
    () => initialDifficulty ?? availableDifficulties[0] ?? "normal",
  );
  const scopedHistory =
    analysis === null
      ? recentHistory.filter((entry) => normalizeDifficulty(entry.difficulty) === growthDifficulty)
      : recentHistory;

  useEffect(() => {
    if (!analysisOpenTrackedRef.current) {
      analysisOpenTrackedRef.current = true;
      trackBehaviorEvent("analysis_action", { scope: analysisScope, action: "open" });
    }
    const handler = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        trackBehaviorEvent("analysis_action", { scope: analysisScope, action: "back" });
        onBack();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [analysisScope, onBack]);

  const statsByKey = new Map(analysis?.keyStats.map((k) => [k.key, k]) ?? []);
  const hasPlayData = analysis !== null && analysis.totalKeystrokes > 0;

  const usedFingers =
    analysis?.fingerStats.filter((f) => f.correct + f.incorrect >= MIN_FINGER_ATTEMPTS) ?? [];
  const weakestFinger =
    [...usedFingers].filter((finger) => finger.missRate > 0).sort((a, b) => b.missRate - a.missRate)[0] ??
    null;
  const leftHand = analysis?.handStats.find((h) => h.hand === "left");
  const rightHand = analysis?.handStats.find((h) => h.hand === "right");

  const focus = analysis ? buildNextFocus(analysis, weakestFinger) : null;
  const paceInsight = analysis ? buildPaceInsight(analysis) : null;
  const trendInsight = buildTrendInsight(scopedHistory);
  // デイリー結果から開いた分析画面にはデイリー履歴しか渡されないため、
  // ここで「サバイバル記録なし」と誤表示しない。週次サマリーはホームの
  // 成長記録またはサバイバル結果から開いた時だけ表示する。
  const weeklyGrowth = showingDailyHistory ? null : buildWeeklyGrowth(scopedHistory);
  const historyScope = showingDailyHistory
    ? "デイリーチャレンジ"
    : "サバイバル";
  const titleProgress = titleProgressForScore(progress.totalScore);
  const played = progress.totalGames > 0;

  const handleBack = (): void => {
    trackBehaviorEvent("analysis_action", { scope: analysisScope, action: "back" });
    onBack();
  };
  const handleStart = (): void => {
    trackBehaviorEvent("analysis_action", { scope: analysisScope, action: "start" });
    onStart?.();
  };

  const scopeLabel = `${historyScope}${analysis === null ? `・${SURVIVAL_DIFFICULTY_LABELS[growthDifficulty]}` : ""}`;

  return (
    <div className={`screen fa${hasPlayData ? " fa-with-detail" : ""}`}>
      <div className="fa-frame">
        <header className="fa-head">
          <span className="fa-brand">
            <img src="/icon-512.png" alt="" width={36} height={36} />
            <span className="fa-wordmark">TYPE BURST</span>
          </span>
          <span className="fa-spacer" />
          <button className="f-btn fa-back" onClick={handleBack}>
            戻る <kbd>Esc</kbd>
          </button>
        </header>

        <div className="fa-titlebar">
          <h1 className="fa-title">{analysis ? "タイピング分析" : "成長記録"}</h1>
          <p className="fa-lede">
            {analysis
              ? "今回のプレイの打ち方と、これまでの記録の伸びをまとめています。"
              : "この端末に保存された記録から、これまでの伸びをまとめています。"}
          </p>
        </div>

        {/* ── 称号と自己ベスト ─────────────────────────────── */}
        <div className="fa-top">
          <section className="fa-rank" aria-label="称号">
            <span className="fa-rank-label">いまの称号</span>
            <strong className="fa-rank-name">{titleProgress.current.label}</strong>
            <span className="fa-rank-track" aria-hidden="true">
              <span style={{ width: `${Math.round(titleProgress.progressRatio * 100)}%` }} />
            </span>
            <span className="fa-rank-foot">
              {titleProgress.next ? (
                <>
                  次の称号「{titleProgress.next.label}」まで あと
                  <b className="f-num">{titleProgress.remainingToNext.toLocaleString("en-US")}</b>
                </>
              ) : (
                "いちばん上の称号です"
              )}
            </span>
          </section>

          <section className="fa-records" aria-label="自己ベスト">
            <Record label="自己ベスト スコア" value={progress.bestScore.toLocaleString("en-US")} />
            <Record label="打つ速さ" value={String(Math.round(progress.bestKpm))} unit="打/分" />
            <Record label="正確さ" value={(progress.bestAccuracy * 100).toFixed(1)} unit="%" />
            <Record label="最大れんさ" value={String(progress.maxChainEver)} />
          </section>
        </div>

        <section className="fa-totals" aria-label="これまでの合計">
          <span>
            <i>遊んだ回数</i>
            <b className="f-num">{progress.totalGames.toLocaleString("en-US")}</b>
          </span>
          <span>
            <i>打った言葉</i>
            <b className="f-num">{progress.totalPhrases.toLocaleString("en-US")}</b>
          </span>
          <span>
            <i>遊んだ時間</i>
            <b>{formatDuration(progress.totalPlaytimeMs)}</b>
          </span>
          <span>
            <i>累計スコア</i>
            <b className="f-num">{progress.totalScore.toLocaleString("en-US")}</b>
          </span>
        </section>

        {weeklyGrowth && <WeeklyGrowthSection summary={weeklyGrowth} />}

        {/* ── 成長の推移 ─────────────────────────────────── */}
        <section className="fa-section" aria-labelledby="fa-growth-title">
          <div className="f-band fa-band">
            <h2 id="fa-growth-title">成長の推移</h2>
            {scopedHistory.length >= 2 && (
              <span className="fa-band-note">
                {scopeLabel}・直近{Math.min(scopedHistory.length, MAX_GROWTH_POINTS)}回・左が古い
              </span>
            )}
          </div>
          <div className="fa-section-body">
            <div className="fa-growth-meta">
              {analysis === null && availableDifficulties.length > 1 && (
                <div className="f-seg fa-difficulty" role="group" aria-label="成長グラフの難易度">
                  {availableDifficulties.map((difficulty) => (
                    <button
                      type="button"
                      key={difficulty}
                      aria-pressed={difficulty === growthDifficulty}
                      onClick={() => setGrowthDifficulty(difficulty)}
                    >
                      {SURVIVAL_DIFFICULTY_LABELS[difficulty]}
                    </button>
                  ))}
                </div>
              )}
              <p className="fa-note">
                {scopeLabel}の記録だけを集計しています。難易度や、今日のチャレンジとサバイバルの条件を混ぜずに比べます。
              </p>
            </div>

            {scopedHistory.length >= 2 ? (
              <>
                <div className="fa-charts">
                  <GrowthChart
                    label="スコア"
                    values={chronological(scopedHistory, (r) => r.score)}
                    format={(v) => Math.round(v).toLocaleString("en-US")}
                  />
                  <GrowthChart
                    label="打つ速さ"
                    unit="打/分"
                    values={chronological(scopedHistory, (r) => r.kpm)}
                    format={(v) => String(Math.round(v))}
                  />
                  <GrowthChart
                    label="正確さ"
                    unit="%"
                    values={chronological(scopedHistory, (r) => r.accuracy * 100)}
                    format={(v) => v.toFixed(1)}
                    pointDelta
                  />
                </div>
                {trendInsight && <p className="fa-insight">{trendInsight}</p>}
              </>
            ) : (
              <div className="fa-empty">
                <p>
                  {played && recentHistory.length === 0
                    ? `累計${progress.totalGames}回の記録がありますが、いまのルールで比べられる記録はまだありません。`
                    : played
                      ? `この難易度の記録は${scopedHistory.length}件です。あと${Math.max(0, 2 - scopedHistory.length)}回遊ぶと推移が出ます。`
                      : "遊ぶと、ここに上達の記録が積み上がっていきます。"}
                </p>
                {scopedHistory.length < 2 &&
                  (onStart ? (
                    <button type="button" className="f-btn-primary fa-start" onClick={handleStart}>
                      {played
                        ? `${SURVIVAL_DIFFICULTY_LABELS[growthDifficulty]}でもう1回遊ぶ`
                        : `${SURVIVAL_DIFFICULTY_LABELS[growthDifficulty]}を始める`}
                    </button>
                  ) : (
                    <a className="f-btn" href="/">
                      タイトルへ戻る
                    </a>
                  ))}
              </div>
            )}
          </div>
        </section>

        {/* ── 今回のプレイの詳しい分析 ─────────────────────── */}
        {!hasPlayData && (
          <p className="fa-empty-note">
            遊んだあとにこの画面を開くと、キーボードの苦手マップや前半・後半のペースなど、
            その回だけの詳しい分析も出ます。
          </p>
        )}

        {hasPlayData && analysis && (
          <>
            {focus && (
              <section className="fa-focus" aria-label="次に意識すること">
                <span className="fa-focus-badge">次に意識すること</span>
                <p>{focus}</p>
                {analysis.weakKeys[0] && (
                  <a className="f-btn fa-focus-link" href="/tools/weak-key-practice.html">
                    苦手キーを練習する
                  </a>
                )}
              </section>
            )}

            <section className="fa-section" aria-labelledby="fa-detail-title">
              <div className="f-band fa-band">
                <h2 id="fa-detail-title">今回のプレイ</h2>
                <span className="fa-band-note">
                  {analysis.totalKeystrokes}打 ・ ミス{analysis.incorrectKeystrokes} ・ 1打あたり平均
                  {Math.round(analysis.averageIntervalMs)}ms
                </span>
              </div>

              <div className="fa-grid">
                {/* キーボードの苦手マップ */}
                <div className="fa-card fa-card-wide">
                  <h3 className="fa-card-title">キーごとの苦手さ</h3>
                  <div className="fa-keyboard">
                    {KEYBOARD_ROWS.map((row, i) => (
                      <div key={i} className="fa-key-row" style={{ marginLeft: `${i * 20}px` }}>
                        {row.map((k) => (
                          <KeyTile
                            key={k}
                            keyChar={k}
                            stat={statsByKey.get(k)}
                            referenceMs={analysis.averageIntervalMs}
                          />
                        ))}
                      </div>
                    ))}
                    <div className="fa-key-row">
                      <KeyTile
                        keyChar="-"
                        label="ー"
                        stat={statsByKey.get("-")}
                        referenceMs={analysis.averageIntervalMs}
                      />
                    </div>
                  </div>
                  <div className="fa-legend">
                    <span>
                      <i style={{ background: heatColor(0) }} />
                      得意
                    </span>
                    <span>
                      <i style={{ background: heatColor(0.5) }} />
                      ふつう
                    </span>
                    <span>
                      <i style={{ background: heatColor(1) }} />
                      苦手
                    </span>
                    <span>
                      <i className="fa-legend-none" />
                      使わなかった
                    </span>
                  </div>
                </div>

                {/* 苦手キーをキーキャップとして見せる */}
                {analysis.weakKeys.length > 0 && (
                  <div className="fa-card">
                    <h3 className="fa-card-title">苦手キー</h3>
                    <div className="fa-caps">
                      {analysis.weakKeys.slice(0, 6).map((k) => (
                        <div className="fa-cap" key={k.key}>
                          <span className="fa-cap-key" style={{ background: heatColor(k.missRate) }}>
                            {k.key === "-" ? "ー" : k.key.toUpperCase()}
                          </span>
                          <span className="fa-cap-rate">
                            <b className="f-num">{Math.round(k.missRate * 100)}</b>% ミス
                          </span>
                          <span className="fa-cap-sub">{k.correct + k.incorrect}打</span>
                          <span className="fa-cap-sub">{fingerForKey(k.key) ?? ""}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 前半 / 後半 */}
                <div className="fa-card">
                  <h3 className="fa-card-title">前半と後半の正確さ</h3>
                  <div className="fa-halves">
                    <PaceHalf label="前半" segment={analysis.firstHalf} />
                    <span className="fa-halves-arrow" aria-hidden="true">
                      →
                    </span>
                    <PaceHalf label="後半" segment={analysis.secondHalf} />
                  </div>
                  {paceInsight && <p className="fa-note">{paceInsight}</p>}
                </div>

                {/* 手・指 */}
                <div className="fa-card fa-card-wide">
                  <h3 className="fa-card-title">手・指ごとのミスの割合</h3>
                  <div className="fa-hands">
                    <MissBar label="左手" missRate={leftHand?.missRate ?? 0} strong />
                    <MissBar label="右手" missRate={rightHand?.missRate ?? 0} strong />
                  </div>
                  {usedFingers.length > 0 && (
                    <div className="fa-fingers">
                      {usedFingers
                        .slice()
                        .sort((a, b) => b.missRate - a.missRate)
                        .map((f) => (
                          <MissBar key={f.finger} label={f.label} missRate={f.missRate} />
                        ))}
                    </div>
                  )}
                  {weakestFinger && (
                    <p className="fa-note">
                      特に{weakestFinger.label}のミスが多め({Math.round(weakestFinger.missRate * 100)}%)です。
                    </p>
                  )}
                </div>
              </div>
            </section>
          </>
        )}

        <WordCollectionSection />
      </div>
    </div>
  );
}

const WEEKLY_DIFFICULTY_LABELS: Record<NonNullable<WeeklyGrowthSummary["difficulty"]>, string> = {
  easy: "初級",
  normal: "中級",
  hard: "上級",
  god: "神級",
};

function WeeklyGrowthSection({ summary }: { summary: WeeklyGrowthSummary }): JSX.Element {
  const scope = summary.difficulty
    ? `サバイバル・${WEEKLY_DIFFICULTY_LABELS[summary.difficulty]}`
    : "サバイバル";

  return (
    <section className="fa-section" aria-labelledby="fa-weekly-title">
      <div className="f-band fa-band">
        <h2 id="fa-weekly-title">今週の成長</h2>
        <span className="fa-band-note">{scope}</span>
      </div>
      <div className="fa-section-body">
        <p className="fa-note">
          この端末に保存されたサバイバルの記録を、日本時間の月曜〜日曜で区切って集計しています。
        </p>

        {summary.status === "empty" ? (
          <p className="fa-weekly-empty">
            サバイバルの記録がまだありません。遊ぶと、今週の積み上げがここに出ます。
          </p>
        ) : (
          <div className="fa-weekly">
            <WeeklyWeekCard label="今週" aggregate={summary.currentWeek} />
            <WeeklyWeekCard label="前週" aggregate={summary.previousWeek} />

            {summary.status === "comparison" && summary.bestScoreDelta !== null ? (
              <div
                className={`fa-weekly-delta fa-weekly-delta-${summary.bestScoreTrend}`}
                aria-label={`自己ベストの前週比 ${weeklyDeltaText(summary.bestScoreDelta)}`}
              >
                <span>自己ベストの前週比</span>
                <strong>
                  {weeklyDeltaSymbol(summary.bestScoreDelta)} {weeklyDeltaText(summary.bestScoreDelta)}
                </strong>
                <span>{weeklyDeltaWord(summary.bestScoreDelta)}</span>
              </div>
            ) : (
              <p className="fa-weekly-state">
                {summary.status === "current-only"
                  ? "前週の同じ難易度の記録がないため、伸びはまだ比べられません。"
                  : "今週の同じ難易度の記録がまだないため、伸びはまだ比べられません。"}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function WeeklyWeekCard({ label, aggregate }: { label: string; aggregate: WeeklyAggregate }): JSX.Element {
  const hasData = aggregate.playCount > 0;
  return (
    <section className={`fa-week${hasData ? "" : " fa-week-empty"}`} aria-label={`${label}のサバイバル集計`}>
      <div className="fa-week-head">
        <h3>{label}</h3>
        <span>{formatWeeklyRange(aggregate)}</span>
      </div>
      {hasData ? (
        <dl className="fa-week-stats">
          <div><dt>遊んだ回数</dt><dd className="f-num">{aggregate.playCount}</dd></div>
          <div><dt>自己ベスト</dt><dd className="f-num">{aggregate.bestScore.toLocaleString("en-US")}</dd></div>
          <div><dt>正確さの平均</dt><dd className="f-num">{formatWeeklyAccuracy(aggregate.averageAccuracy)}</dd></div>
          <div><dt>最大れんさ</dt><dd className="f-num">{aggregate.maxChain}</dd></div>
        </dl>
      ) : (
        <p className="fa-week-none">この週の同じ難易度の記録はありません。</p>
      )}
    </section>
  );
}

function formatWeeklyAccuracy(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatWeeklyRange(aggregate: WeeklyAggregate): string {
  const start = new Date(aggregate.weekStart);
  const end = new Date(new Date(aggregate.weekEnd).getTime() - 24 * 60 * 60 * 1000);
  const formatter = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "numeric",
    day: "numeric",
  });
  return `${formatter.format(start)}〜${formatter.format(end)}`;
}

function weeklyDeltaSymbol(delta: number): string {
  if (delta > 0) return "▲";
  if (delta < 0) return "▼";
  return "→";
}

function weeklyDeltaText(delta: number): string {
  return `${delta > 0 ? "+" : ""}${delta.toLocaleString()}点`;
}

function weeklyDeltaWord(delta: number): string {
  if (delta > 0) return "上昇";
  if (delta < 0) return "下降";
  return "変化なし";
}

/** 自己ベスト1件 */
function Record({ label, value, unit }: { label: string; value: string; unit?: string }): JSX.Element {
  return (
    <div className="fa-record">
      <span className="fa-record-label">{label}</span>
      <span className="fa-record-value">
        <strong className="f-num">{value}</strong>
        {unit && <span className="fa-unit">{unit}</span>}
      </span>
    </div>
  );
}

/** 苦手なキー・ペースの崩れ・指の偏りから、次に意識すべきことを1つ選んで文章化する */
function buildNextFocus(analysis: TypingAnalysis, weakestFinger: FingerStat | null): string | null {
  const topWeak = analysis.weakKeys[0];
  if (topWeak) {
    const finger = fingerForKey(topWeak.key);
    const keyLabel = topWeak.key === "-" ? "ー(長音)" : topWeak.key.toUpperCase();
    return `「${keyLabel}」のミスが目立ちます${finger ? `(${finger})` : ""}。この文字を含む単語を意識して練習してみましょう。`;
  }
  const { firstHalf, secondHalf } = analysis;
  const enoughData =
    firstHalf.keystrokes >= MIN_SEGMENT_KEYSTROKES && secondHalf.keystrokes >= MIN_SEGMENT_KEYSTROKES;
  if (enoughData && firstHalf.accuracy - secondHalf.accuracy >= 0.1) {
    return "後半になるとミスが増える傾向があります。中盤以降もペースを落とさず、集中力を保つことを意識しましょう。";
  }
  if (weakestFinger && weakestFinger.missRate >= 0.2) {
    return `${weakestFinger.label}のミスが多めです。その指を使うキーをゆっくり確実に押す練習をしてみましょう。`;
  }
  if (analysis.accuracy < 0.85) {
    return "全体的にミスが多めです。速さより正確さを優先して、一文字ずつ確実に打つことを意識しましょう。";
  }
  return null;
}

function buildPaceInsight(analysis: TypingAnalysis): string | null {
  const { firstHalf, secondHalf } = analysis;
  if (firstHalf.keystrokes < MIN_SEGMENT_KEYSTROKES || secondHalf.keystrokes < MIN_SEGMENT_KEYSTROKES) {
    return null;
  }
  const accDiff = secondHalf.accuracy - firstHalf.accuracy;
  if (accDiff <= -0.1) {
    return "後半に正確さが落ちています。疲れや焦りが出ているかもしれません。";
  }
  if (accDiff >= 0.1) {
    return "後半のほうが正確さが高くなっています。調子が上がってくるタイプのようです。";
  }
  if (secondHalf.avgIntervalMs > 0 && firstHalf.avgIntervalMs > 0) {
    const paceDiff = secondHalf.avgIntervalMs - firstHalf.avgIntervalMs;
    if (paceDiff >= 30) return "後半になるにつれ打鍵が遅くなっています。";
    if (paceDiff <= -30) return "後半になるにつれ打鍵が速くなっています。";
  }
  return "前半・後半で大きな崩れはなく、安定しています。";
}

function buildTrendInsight(recentHistory: StoredResult[]): string | null {
  if (recentHistory.length < 2) return null;
  const recent = recentHistory.slice(0, 5);
  const latest = recent[0]!.accuracy;
  const oldest = recent[recent.length - 1]!.accuracy;
  const diff = latest - oldest;
  if (diff >= 0.05) return "最近の記録と比べて、正確さが上がってきています。";
  if (diff <= -0.05) return "最近の記録と比べて、正確さがやや下がっています。";
  return "最近の記録と比べて、正確さは安定しています。";
}

function normalizeDifficulty(value: SurvivalDifficulty | undefined): SurvivalDifficulty {
  return value === "easy" || value === "normal" || value === "hard" || value === "god"
    ? value
    : "normal";
}

/**
 * recentHistory(新しい順)から、直近 MAX_GROWTH_POINTS 件を古い→新しい順に並べ替え、
 * 指定した数値を取り出す(成長グラフは時系列で左→右に読めるようにするため)。
 */
function chronological(recentHistory: StoredResult[], pick: (r: StoredResult) => number): number[] {
  return recentHistory
    .slice(0, MAX_GROWTH_POINTS)
    .map(pick)
    .reverse();
}

function formatDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}時間${minutes}分`;
  return `${minutes}分`;
}

const CHART_W = 320;
const CHART_H = 84;
const CHART_PAD = 8;

/**
 * 成長グラフ(D-090、D-120で明るい地に変更)。面の塗り・最高記録の基準線・
 * 最新点の強調と、「最初と比べてどれだけ伸びたか」の札を付ける。
 */
function GrowthChart({
  label,
  unit,
  values,
  format,
  pointDelta = false,
}: {
  label: string;
  unit?: string;
  values: number[];
  format: (v: number) => string;
  /** true なら伸びを「ポイント差」で示す(正確さのように単位が%のもの) */
  pointDelta?: boolean;
}): JSX.Element | null {
  if (values.length < 2) return null;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const innerW = CHART_W - CHART_PAD * 2;
  const innerH = CHART_H - CHART_PAD * 2;
  const points = values.map((v, i) => ({
    x: CHART_PAD + (innerW * i) / (values.length - 1),
    y: CHART_PAD + innerH * (1 - (v - min) / span),
  }));
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${CHART_PAD},${CHART_H} ${line} ${CHART_W - CHART_PAD},${CHART_H}`;
  const last = points[points.length - 1]!;

  const first = values[0]!;
  const current = values[values.length - 1]!;
  const delta = current - first;
  const deltaText = pointDelta
    ? `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}ポイント`
    : first > 0
      ? `${delta >= 0 ? "+" : ""}${Math.round((delta / first) * 100)}%`
      : null;
  const deltaDir = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const unitText = unit ?? "";

  return (
    <figure className="fa-chart">
      <figcaption className="fa-chart-head">
        <span className="fa-chart-label">{label}</span>
        {deltaText && (
          <span className={`fa-delta fa-delta-${deltaDir}`}>
            {deltaDir === "up" ? "▲" : deltaDir === "down" ? "▼" : "－"} 最初から {deltaText}
          </span>
        )}
      </figcaption>

      <div className="fa-chart-now">
        <span>
          <strong className="f-num">{format(current)}</strong>
          {unit && <span className="fa-unit">{unit}</span>}
        </span>
        <span className="fa-chart-best">
          最高 {format(max)}
          {unitText}
        </span>
      </div>

      <svg
        className="fa-chart-svg"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label}の推移。最初${format(first)}${unitText}、最新${format(current)}${unitText}、最高${format(max)}${unitText}`}
      >
        {/* 最高記録の基準線 */}
        <line className="fa-chart-bestline" x1={CHART_PAD} y1={CHART_PAD} x2={CHART_W - CHART_PAD} y2={CHART_PAD} />
        <polygon className="fa-chart-area" points={area} />
        <polyline className="fa-chart-line" points={line} />
        <circle className="fa-chart-dot" cx={last.x} cy={last.y} r={4} />
      </svg>
    </figure>
  );
}

function PaceHalf({
  label,
  segment,
}: {
  label: string;
  segment: TypingAnalysis["firstHalf"];
}): JSX.Element {
  return (
    <div className="fa-half">
      <span className="fa-half-label">{label}</span>
      <span>
        <strong className="f-num fa-half-value">{(segment.accuracy * 100).toFixed(0)}</strong>
        <span className="fa-unit">%</span>
      </span>
      <span className="fa-half-sub">
        {segment.keystrokes}打 ・ 平均{Math.round(segment.avgIntervalMs)}ms
      </span>
    </div>
  );
}

/** ミス率の横棒。手(strong)は指より一段大きく見せる */
function MissBar({
  label,
  missRate,
  strong = false,
}: {
  label: string;
  missRate: number;
  strong?: boolean;
}): JSX.Element {
  return (
    <div className={strong ? "fa-bar fa-bar-strong" : "fa-bar"}>
      <span className="fa-bar-label">{label}</span>
      <span className="fa-bar-track">
        <span
          className="fa-bar-fill"
          style={{ width: `${Math.round(missRate * 100)}%`, background: heatColor(missRate) }}
        />
      </span>
      <span className="fa-bar-rate f-num">{Math.round(missRate * 100)}%</span>
    </div>
  );
}

function KeyTile({
  keyChar,
  stat,
  label,
  referenceMs,
}: {
  keyChar: string;
  stat: KeyStat | undefined;
  label?: string;
  referenceMs: number;
}): JSX.Element {
  const attempts = stat ? stat.correct + stat.incorrect : 0;
  if (attempts === 0) {
    return (
      <div
        className="fa-key fa-key-none"
        title="使わなかった"
        role="img"
        aria-label={`${label ?? keyChar.toUpperCase()}、使わなかった`}
      >
        {label ?? keyChar.toUpperCase()}
      </div>
    );
  }
  const heat = troubleScore(stat!, referenceMs);
  return (
    <div
      className="fa-key"
      style={{ background: heatColor(heat) }}
      title={`${attempts}回・ミス率${Math.round(stat!.missRate * 100)}%・平均${Math.round(stat!.avgIntervalMs)}ms`}
      role="img"
      aria-label={`${label ?? keyChar.toUpperCase()}、${attempts}回、ミス率${Math.round(stat!.missRate * 100)}%、平均${Math.round(stat!.avgIntervalMs)}ミリ秒`}
    >
      {label ?? keyChar.toUpperCase()}
    </div>
  );
}

/** ミス率と打鍵の遅さを合成した「苦手度」0〜1 */
function troubleScore(stat: KeyStat, referenceMs: number): number {
  const slowness = referenceMs > 0 ? Math.min(1, stat.avgIntervalMs / (referenceMs * 2)) : 0;
  return Math.max(0, Math.min(1, stat.missRate * 0.7 + slowness * 0.3));
}

/**
 * 0(得意)→0.5(ふつう)→1(苦手)。明るい地で読めるよう、得意=薄い灰色、
 * ふつう=琥珀、苦手=赤。どの色の上でも墨の文字が読める明るさにしている。
 */
function heatColor(heat: number): string {
  const h = Math.max(0, Math.min(1, heat));
  const good: [number, number, number] = [226, 230, 238];
  const mid: [number, number, number] = [255, 196, 84];
  const bad: [number, number, number] = [246, 104, 86];
  const [a, b, t] = h < 0.5 ? [good, mid, h / 0.5] : [mid, bad, (h - 0.5) / 0.5];
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

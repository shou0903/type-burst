import { ReplayCard } from "../components/ReplayCard";
import { WordGainCard } from "../components/WordCollection";
import type { WordGain } from "../wordCollection";
import type { ReplayClip } from "../game/replay";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SurvivalSummary, TypingAnalysis } from "@type-burst/game-core";
import { titleProgressForScore, type LifetimeProgress } from "@type-burst/progression";
import type { GameMode, GameResult } from "../game/GameController";
import { useFitToViewport } from "../hooks/useFitToViewport";
import {
  getStoredResultRuleset,
  loadNickname,
  saveNickname,
  suggestNickname,
  SURVIVAL_RULESET,
  type DuelRecord,
  type StoredResult,
} from "../storage";
import { submitScore } from "../ranking";
import {
  enqueueRankingSubmission,
  removePendingRankingSubmission,
} from "../rankingOutbox";
import {
  DAILY_RANKED_ATTEMPTS,
  dailyAttempts,
  dailyBestScore,
  dailyChallengeId,
  type DailyProgress,
  type DailyRecordResult,
} from "../daily";
import {
  fetchDailyLeaderboard,
  submitDailyScore,
  type DailyLeaderboardResponse,
} from "../dailyRanking";
import { ShareSheet } from "../components/ShareSheet";
import {
  challengerName,
  submitChallengeScore,
  type ChallengeBoard,
  type ChallengeRef,
} from "../challenge";
import {
  buildDailyShare,
  buildDuelShare,
  buildSurvivalShare,
  type ShareContent,
} from "../share/shareContent";
import { trackFunnelEvent } from "../seoAttribution";
import { trackBehaviorEvent } from "../behaviorTelemetry";
import {
  buildNextMatchGoal,
  type NextMatchGoal,
} from "../nextMatchGoal";
import {
  focusGoalDefinition,
  focusProgressFromResult,
  focusChallenge,
  type FocusProgress,
} from "../focusContract";
import "./ResultScreen.css";

interface Props {
  result: GameResult;
  history: StoredResult[];
  duelRecord: DuelRecord | null;
  progress: LifetimeProgress;
  dailyProgress: DailyProgress;
  dailyRecord: DailyRecordResult | null;
  reducedMotion: boolean;
  onRetry: (mode: GameMode) => void;
  onBackToTitle: () => void;
  onShowAnalysis: (analysis: TypingAnalysis, recentHistory: StoredResult[]) => void;
  wordGain?: WordGain;
}

const DIFFICULTY_LABELS = { easy: "弱い", normal: "ふつう", hard: "強い" } as const;
const SURVIVAL_DIFFICULTY_LABELS = {
  easy: "初級",
  normal: "中級",
  hard: "上級",
  god: "神級",
} as const;

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function ResultScreen({
  result,
  history,
  duelRecord,
  progress,
  dailyProgress,
  dailyRecord,
  reducedMotion,
  onRetry,
  onBackToTitle,
  onShowAnalysis,
  wordGain,
}: Props): JSX.Element {
  const { ref, style } = useFitToViewport<HTMLDivElement>();
  const titleLabel = titleProgressForScore(progress.totalScore).current.label;
  const retryMode: GameMode =
    result.mode === "survival"
      ? {
          type: "survival",
          difficulty: result.summary.difficulty,
          ...(result.challenge ? { challenge: result.challenge } : {}),
        }
      : result.mode === "daily"
        ? {
            type: "daily",
            // 結果画面を日付境界をまたいで開いたままでも、再戦は常に
            // 開始時点の今日のチャレンジへ進める。古いchallengeIdを
            // 引き継ぐと、開始時刻と日付が一致せず送信時に拒否される。
            challengeId: dailyChallengeId(),
            ranked: result.ranked,
          }
        : { type: "duel", difficulty: result.summary.difficulty };
  const motionReduced =
    reducedMotion ||
    (typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const displayScore = useCountUp(
    result.mode === "survival" ? result.summary.score : 0,
    motionReduced,
  );

  const trackResultAction = (action: "retry" | "analysis" | "title"): void => {
    trackBehaviorEvent("result_action", { mode: result.mode, action });
  };
  const handleRetry = (mode: GameMode): void => {
    trackResultAction("retry");
    onRetry(mode);
  };
  const handleShowAnalysis = (analysis: TypingAnalysis, recentHistory: StoredResult[]): void => {
    trackResultAction("analysis");
    onShowAnalysis(analysis, recentHistory);
  };
  const handleBackToTitle = (): void => {
    trackResultAction("title");
    onBackToTitle();
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const target = e.target;
      const isInteractive =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("button, input, select, textarea, a[href]") !== null);
      const isEditing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable);

      // ボタン等のEnter/Spaceはネイティブ操作を優先する。再戦ショートカットで
      // 横取りすると「分析を見る」を押したのに再戦が始まる競合が起きる(D-060)。
      if (e.defaultPrevented || ((e.key === "Enter" || e.key === " ") && isInteractive)) return;
      // 文字入力・選択操作中のEscだけはタイトル遷移に使わない。ボタンに
      // フォーカスがある通常状態では、従来どおりEscでタイトルへ戻れる。
      if (e.key === "Escape" && isEditing) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleRetry(retryMode);
      } else if (e.key === "Escape") {
        handleBackToTitle();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryMode]);

  if (result.mode === "daily") {
    return (
      <DailyResultScreen
        result={result}
        progress={dailyProgress}
        record={dailyRecord}
        retryMode={retryMode}
        motionReduced={motionReduced}
        onRetry={handleRetry}
        onBackToTitle={handleBackToTitle}
        onShowAnalysis={handleShowAnalysis}
        history={history}
      />
    );
  }

  if (result.mode === "survival" && result.challenge) {
    return (
      <ChallengeResultScreen
        summary={result.summary}
        replay={result.replay}
        challenge={result.challenge}
        titleLabel={titleLabel}
        displayScore={displayScore}
        motionReduced={motionReduced}
        onRetry={() => handleRetry(retryMode)}
        onBackToTitle={handleBackToTitle}
        onShowAnalysis={() => handleShowAnalysis(result.summary.analysis, [])}
      />
    );
  }

  if (result.mode === "survival") {
    const summary = result.summary;
    const sameDifficultyHistory = history.filter(
      (r) =>
        r.mode !== "daily" &&
        getStoredResultRuleset(r) === SURVIVAL_RULESET &&
        (r.difficulty ?? "normal") === summary.difficulty,
    );
    const previous = sameDifficultyHistory[1];
    const previousBest = sameDifficultyHistory
      .slice(1)
      .reduce((max, r) => Math.max(max, r.score), 0);
    const isBest = summary.score > previousBest && summary.score > 0;
    const delta = previous ? summary.score - previous.score : null;
    const nextMatchGoal = buildNextMatchGoal(summary, sameDifficultyHistory.slice(1));
    const highlight = survivalRunHighlight(summary);
    // GameScreenが通常サバイバルの終了時だけ付ける任意のFOCUS結果。
    // 古い結果や daily/duel には値がないため、その欄だけを出さない。
    const focusProgress = focusProgressFromResult(result);

    const rank = rankOf(summary.score);

    return (
      <div
        className={`screen result fr fr-survival${isBest ? " fr-is-best" : ""}${
          motionReduced ? " result-motion-reduced" : ""
        }`}
      >
        {isBest && <Celebration />}

        <div ref={ref} style={style} className="fr-frame">
          <ResultHead
            chip={SURVIVAL_DIFFICULTY_LABELS[summary.difficulty]}
            title="サバイバル 終了"
            retryLabel="もう一戦"
          />

          <div className="fr-layout">
            <section className="fr-main" aria-label="今回の結果">
              <div className="fr-score-head">
                <span className="f-lab">スコア</span>
                {isBest && <span className="f-chip f-chip-lime fr-best">自己ベスト更新</span>}
                <span className="f-chip fr-rank" aria-label={`ランク ${rank}`}>
                  ランク<b className="f-num">{rank}</b>
                </span>
              </div>
              <p
                className="f-num fr-score"
                aria-label={`スコア ${summary.score.toLocaleString()}`}
                aria-live="off"
              >
                {displayScore.toLocaleString()}
              </p>
              <p className="fr-delta">
                {delta !== null ? (
                  <>
                    前回から
                    <span className={`f-num fr-delta-num ${delta >= 0 ? "fr-up" : "fr-down"}`}>
                      {delta >= 0 ? "+" : "−"}
                      {Math.abs(delta).toLocaleString()}
                    </span>
                  </>
                ) : (
                  "この難易度で はじめての記録"
                )}
                {previousBest > 0 && (
                  <span className="fr-delta-best">
                    {isBest ? "これまでのベスト" : "自己ベスト"}
                    <span className="f-num">{previousBest.toLocaleString()}</span>
                  </span>
                )}
              </p>

              <dl className="fr-stats fr-stats-4">
                <Stat label="最大れんさ" value={String(summary.maxChain)} />
                <Stat label="打つ速さ" value={String(summary.kpm)} unit="打/分" />
                <Stat label="正確さ" value={(summary.accuracy * 100).toFixed(1)} unit="%" />
                <Stat label="遊んだ時間" value={formatTime(summary.survivedMs)} />
              </dl>
              <dl className="fr-stats fr-stats-3 fr-stats-sub" aria-label="詳細記録">
                <Stat label="レベル" value={String(summary.level)} small />
                <Stat label="打ち切った言葉" value={String(summary.phraseCount)} small />
                <Stat label="TYPE BURST" value={String(summary.burstCount)} unit="回" small />
              </dl>

              <section className={`fr-highlight fr-highlight-${highlight.tone}`} aria-label="今回の見どころ">
                <span className="f-lab">今回の見どころ</span>
                <strong>{highlight.title}</strong>
                <span>{highlight.detail}</span>
              </section>

              <div className="fr-actions">
                <button className="f-btn-primary fr-again" onClick={() => handleRetry(retryMode)} autoFocus>
                  もう一戦 <span className="f-key">ENTER</span>
                </button>
                <ShareAction
                  score={summary.score}
                  mode="survival"
                  label="勝負リンクを送る"
                  build={() => buildSurvivalShare(summary, rank, loadNickname(), { create: true })}
                />
                <button
                  className="f-btn"
                  onClick={() => handleShowAnalysis(summary.analysis, sameDifficultyHistory)}
                >
                  タイピング分析
                </button>
                <button className="f-btn" onClick={handleBackToTitle}>
                  タイトルへ
                </button>
              </div>

              {focusProgress && (
                <div className="fr-goals">
                  <FocusResultCard progress={focusProgress} />
                </div>
              )}
            </section>

            <aside className="fr-side" aria-label="次の一戦へ">
              {result.replay && <ReplayCard clip={result.replay} reducedMotion={motionReduced} />}
              <div className="fr-side-list">
              <TitleCard label={titleLabel} />
              <NextMatchGoalCard summary={nextMatchGoal} />
              {wordGain && <WordGainCard gain={wordGain} />}
              <RankingSubmitBox summary={summary} />
              {dailyAttempts(dailyProgress, dailyChallengeId()) === 0 && (
                <DailyInviteCard
                  onStart={() => handleRetry({ type: "daily", challengeId: dailyChallengeId(), ranked: true })}
                />
              )}
              </div>
            </aside>
          </div>
        </div>
      </div>
    );
  }

  const summary = result.summary;
  const record = duelRecord?.[summary.difficulty];
  const duelRows: Array<{ label: string; unit?: string; player: number; cpu: number; text: (v: number) => string }> = [
    { label: "スコア", player: summary.player.score, cpu: summary.cpu.score, text: (v) => v.toLocaleString() },
    { label: "最大れんさ", player: summary.player.maxChain, cpu: summary.cpu.maxChain, text: String },
    { label: "じゃま送信", player: summary.player.garbageSent, cpu: summary.cpu.garbageSent, text: String },
    { label: "打つ速さ", unit: "打/分", player: summary.player.kpm, cpu: summary.cpu.kpm, text: String },
    {
      label: "正確さ",
      unit: "%",
      player: summary.player.accuracy,
      cpu: summary.cpu.accuracy,
      text: (v) => (v * 100).toFixed(1),
    },
  ];

  return (
    <div className={`screen result fr fr-duel${motionReduced ? " result-motion-reduced" : ""}`}>
      <div ref={ref} style={style} className="fr-frame">
        <ResultHead chip={`CPU ${DIFFICULTY_LABELS[summary.difficulty]}`} title="CPU対戦 終了" retryLabel="再戦" />

        <div className="fr-layout">
          <section className="fr-main" aria-label="対戦の結果">
            <span className="f-lab">勝敗</span>
            <h2 className={`fr-verdict ${summary.won ? "fr-win" : "fr-lose"}`}>
              {summary.won ? "勝ち!" : "負け…"}
            </h2>
            <p className="fr-delta">
              CPU（{DIFFICULTY_LABELS[summary.difficulty]}）
              <span className="fr-sep" aria-hidden="true">／</span>
              対戦時間 <span className="f-num fr-inline-num">{formatTime(summary.durationMs)}</span>
              {record && (
                <>
                  <span className="fr-sep" aria-hidden="true">／</span>
                  通算 <span className="f-num fr-inline-num">{record.wins}</span>勝
                  <span className="f-num fr-inline-num">{record.losses}</span>敗
                </>
              )}
            </p>

            <TitleCard label={titleLabel} />

            <div className="fr-actions">
              <button className="f-btn-primary fr-again" onClick={() => handleRetry(retryMode)} autoFocus>
                再戦 <span className="f-key">ENTER</span>
              </button>
              <ShareAction
                score={summary.player.score}
                mode="duel"
                build={() => buildDuelShare(summary, loadNickname())}
              />
              <button className="f-btn" onClick={() => handleShowAnalysis(summary.player.analysis, [])}>
                タイピング分析
              </button>
              <button className="f-btn" onClick={handleBackToTitle}>
                タイトルへ
              </button>
            </div>
          </section>

          <aside className="fr-side" aria-labelledby="fr-vs-title">
            {result.replay && <ReplayCard clip={result.replay} reducedMotion={motionReduced} />}
            <div className="fr-side-list fr-vs-wrap">
            <div className="f-band" id="fr-vs-title">あなた と CPU のくらべ</div>
            <table className="fr-vs">
              <thead>
                <tr>
                  <th scope="col"><span className="fr-sr">項目</span></th>
                  <th scope="col">あなた</th>
                  <th scope="col">CPU</th>
                </tr>
              </thead>
              <tbody>
                {duelRows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row" className="f-lab">{row.label}</th>
                    {[row.player, row.cpu].map((value, index) => {
                      const other = index === 0 ? row.cpu : row.player;
                      return (
                        <td key={index} className={value > other ? "fr-vs-lead" : undefined}>
                          <span className="f-num">{row.text(value)}</span>
                          {row.unit && <span className="f-lab fr-unit">{row.unit}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/** 3つの結果画面で共通の上の帯。プレイ画面の帯と同じ並び */
function ResultHead({
  chip,
  title,
  retryLabel,
}: {
  chip: string;
  title: string;
  retryLabel: string;
}): JSX.Element {
  return (
    <header className="fr-head">
      <img src="/icon-512.png" alt="TYPE BURST" width={36} height={36} className="fr-logo" />
      <span className="fr-diff">{chip}</span>
      <span className="fr-mode">{title}</span>
      <span className="fr-spacer" />
      <span className="fr-keyhint" aria-hidden="true">
        <span>{retryLabel}</span>
        <kbd>Enter</kbd>
        <span>タイトルへ</span>
        <kbd>Esc</kbd>
      </span>
    </header>
  );
}

/** 今日のチャレンジをまだ遊んでいない日だけ、結果画面から案内する */
function DailyInviteCard({ onStart }: { onStart: () => void }): JSX.Element {
  return (
    <div className="f-card fr-title-card">
      <span>
        <strong>今日のチャレンジ</strong>
        <br />
        <span className="f-lab">全員同じ盤面で2分・毎日0時に更新</span>
      </span>
      <button type="button" className="f-btn" onClick={onStart}>
        挑戦する
      </button>
    </div>
  );
}

function TitleCard({ label }: { label: string }): JSX.Element {
  return (
    <div className="f-card fr-title-card">
      <span className="f-lab">いまの称号</span>
      <strong>{label}</strong>
    </div>
  );
}

/** 自己ベスト更新の紙吹雪。動きを減らす設定では出さない(CSS側で非表示) */
function Celebration(): JSX.Element {
  return (
    <div className="result-celebration fr-celebration" aria-hidden="true">
      <div className="result-best-flash" />
      <div className="result-confetti">
        {Array.from({ length: 14 }, (_, index) => <i key={index} />)}
      </div>
    </div>
  );
}

function DailyResultScreen({
  result,
  progress,
  record,
  retryMode,
  motionReduced,
  history,
  onRetry,
  onBackToTitle,
  onShowAnalysis,
}: {
  result: Extract<GameResult, { mode: "daily" }>;
  progress: DailyProgress;
  record: DailyRecordResult | null;
  retryMode: GameMode;
  motionReduced: boolean;
  history: StoredResult[];
  onRetry: (mode: GameMode) => void;
  onBackToTitle: () => void;
  onShowAnalysis: (analysis: TypingAnalysis, recentHistory: StoredResult[]) => void;
}): JSX.Element {
  const { ref, style } = useFitToViewport<HTMLDivElement>();
  const summary = result.summary;
  const attempts = dailyAttempts(progress, result.challengeId);
  const remaining = Math.max(0, DAILY_RANKED_ATTEMPTS - attempts);
  const currentChallengeId = dailyChallengeId();
  const challengeRolledOver = currentChallengeId !== result.challengeId;
  const retryAttempts = challengeRolledOver
    ? dailyAttempts(progress, currentChallengeId)
    : attempts;
  const retryRemaining = Math.max(0, DAILY_RANKED_ATTEMPTS - retryAttempts);
  const best = dailyBestScore(progress, result.challengeId);
  const sameDifficultyHistory = history.filter(
    (item) => item.mode === "daily" && (item.difficulty ?? "normal") === summary.difficulty,
  );
  // 共有カードに順位を載せたいので、ランキング欄が取得した自分の順位を受け取る(D-091)
  const [viewer, setViewer] = useState<DailyLeaderboardResponse["viewer"]>(null);
  const rank = rankOf(summary.score);
  const todayBest = summary.score >= best && summary.score > 0;

  return (
    <div className={`screen result fr fr-daily${motionReduced ? " result-motion-reduced" : ""}`}>
      <div ref={ref} style={style} className="fr-frame">
        <ResultHead chip="今日" title="今日のチャレンジ 終了" retryLabel="もう一度" />

        <div className="fr-layout">
          <section className="fr-main" aria-label="今日のチャレンジの結果">
            <div className="fr-score-head">
              <span className="f-lab">スコア</span>
              {todayBest && <span className="f-chip f-chip-lime fr-best">今日のベスト更新</span>}
              <span className="f-chip fr-rank" aria-label={`ランク ${rank}`}>
                ランク<b className="f-num">{rank}</b>
              </span>
            </div>
            <p className="f-num fr-score">{summary.score.toLocaleString()}</p>
            <p className="fr-delta">
              <span className="f-num fr-inline-num">{result.challengeId}</span>
              <span className="fr-sep" aria-hidden="true">／</span>
              全員同じ盤面の2分チャレンジ
            </p>

            <dl className="fr-stats fr-stats-3">
              <Stat label="プレイ時間" value={formatTime(summary.survivedMs)} />
              <Stat label="打つ速さ" value={String(summary.kpm)} unit="打/分" />
              <Stat label="正確さ" value={(summary.accuracy * 100).toFixed(1)} unit="%" />
              <Stat label="打ち切った言葉" value={String(summary.phraseCount)} small />
              <Stat label="最大れんさ" value={String(summary.maxChain)} small />
              <Stat label="TYPE BURST" value={String(summary.burstCount)} unit="回" small />
            </dl>

            <div className="fr-streak">
              <span className="f-chip fr-streak-chip">
                <b className="f-num">{progress.currentStreak}</b>日連続
              </span>
              <span>
                {record?.freezeUsed
                  ? "連続記録キープが自動で使われ、昨日の空白を保護しました"
                  : record?.freezeAwarded
                    ? "7日達成！1日休んでも連続記録を保てる権利を獲得しました"
                    : record?.firstPlayToday
                      ? "今日の連続記録を達成しました"
                      : "今日の記録は達成済みです"}
              </span>
            </div>

            <p className="fr-attempt-note">
              {challengeRolledOver
                ? `日付が変わりました。${currentChallengeId}のチャレンジとして再挑戦できます（残り${retryRemaining}回）`
                : remaining > 0
                ? `今日の記録挑戦は残り${remaining}回です`
                : "今日の記録挑戦3回は終了。以降はランキング対象外の練習です"}
            </p>

            <div className="fr-actions">
              <button className="f-btn-primary fr-again fr-again-wide" onClick={() => onRetry(retryMode)} autoFocus>
                {challengeRolledOver || retryRemaining > 0 ? "もう一度挑戦" : "同じ盤面で練習"}
                <span className="f-key">ENTER</span>
              </button>
              <ShareAction
                score={summary.score}
                mode="daily"
                build={() =>
                  buildDailyShare({
                    summary,
                    challengeId: result.challengeId,
                    nickname: loadNickname(),
                    streak: progress.currentStreak,
                    viewer,
                  })
                }
              />
              <button
                className="f-btn"
                onClick={() => onShowAnalysis(summary.analysis, sameDifficultyHistory)}
              >
                タイピング分析
              </button>
              <button className="f-btn" onClick={onBackToTitle}>タイトルへ</button>
            </div>
          </section>

          <aside className="fr-side">
            {result.replay && <ReplayCard clip={result.replay} reducedMotion={motionReduced} />}
            <div className="fr-side-list">
            <DailyRankingBox
              challengeId={result.challengeId}
              summary={summary}
              ranked={result.ranked}
              submissionId={result.submissionId}
              startedAt={result.startedAt}
              attemptToken={result.attemptToken}
              onViewer={setViewer}
            />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

function DailyRankingBox({
  challengeId,
  summary,
  ranked,
  submissionId,
  startedAt,
  attemptToken,
  onViewer,
}: {
  challengeId: string;
  summary: SurvivalSummary;
  ranked: boolean;
  submissionId?: string;
  startedAt?: number;
  attemptToken?: string;
  onViewer: (viewer: DailyLeaderboardResponse["viewer"]) => void;
}): JSX.Element {
  const [savedNickname, setSavedNickname] = useState(loadNickname());
  const [nickname, setNickname] = useState(() => savedNickname ?? suggestNickname());
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ranking, setRanking] = useState<DailyLeaderboardResponse | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const pendingRankingActionRef = useRef<"open" | "retry" | "submit">("open");
  const lastRequestKeyRef = useRef<string | null>(null);
  const activeRankingActionRef = useRef<"open" | "retry" | "submit">("open");

  useEffect(() => {
    let active = true;
    const requestKey = `${challengeId}:${retryNonce}:${ranked ? "ranked" : "practice"}:${savedNickname ?? ""}`;
    const isNewRequest = lastRequestKeyRef.current !== requestKey;
    const shouldSubmit = ranked && Boolean(savedNickname) && summary.score > 0;
    const action = isNewRequest
      ? pendingRankingActionRef.current === "open" && shouldSubmit
        ? "submit"
        : pendingRankingActionRef.current
      : activeRankingActionRef.current;
    if (isNewRequest && action !== "submit") {
      trackBehaviorEvent("ranking_action", {
        surface: "daily",
        action,
        difficulty: summary.difficulty,
        status: "started",
      });
    }
    if (isNewRequest) {
      lastRequestKeyRef.current = requestKey;
      activeRankingActionRef.current = action;
      pendingRankingActionRef.current = "open";
    }
    if (shouldSubmit && savedNickname) {
      setStatus("loading");
      setErrorMessage(null);
      submitDailyScore(savedNickname, challengeId, summary, {
        ranked,
        submissionId: resultSubmissionId(challengeId, summary, submissionId),
        startedAt,
        attemptToken,
      })
        .then((response) => {
          if (!active) return;
          setRanking(response);
          onViewer(response.viewer);
          setStatus("done");
          trackBehaviorEvent("ranking_action", {
            surface: "daily",
            action: shouldSubmit ? "submit_success" : action === "submit" ? "open" : action,
            difficulty: summary.difficulty,
            status: "success",
          });
        })
        .catch((error: unknown) => {
          if (!active) return;
          setStatus("error");
          setErrorMessage(
            error instanceof Error && error.message.includes("429")
              ? "本日のランキング挑戦枠（3回）を使い切っています。練習は続けられます。"
              : error instanceof Error && error.message.includes("400")
                ? "開始から30分をすぎたため、この記録は登録できませんでした。記録は端末に保存されています。"
                : "ランキングに登録できませんでした。記録は端末に保存されています。もう一度お試しください。",
          );
          trackBehaviorEvent("ranking_action", {
            surface: "daily",
            action: shouldSubmit ? "submit_error" : action === "submit" ? "open" : action,
            difficulty: summary.difficulty,
            status: "error",
          });
        });
    } else {
      const fetchAction = action === "submit" ? "open" : action;
      fetchDailyLeaderboard(challengeId)
        .then((response) => {
          if (!active) return;
          setRanking(response);
          onViewer(response.viewer);
          setStatus("done");
          trackBehaviorEvent("ranking_action", {
            surface: "daily",
            action: fetchAction,
            difficulty: summary.difficulty,
            status: "success",
          });
        })
        .catch(() => {
          if (!active) return;
          setStatus("error");
          setErrorMessage("ランキングを取得できませんでした。記録は端末に保存されています。");
          trackBehaviorEvent("ranking_action", {
            surface: "daily",
            action: fetchAction,
            difficulty: summary.difficulty,
            status: "error",
          });
        });
    }
    return () => {
      active = false;
    };
  }, [challengeId, ranked, retryNonce, savedNickname, summary, submissionId, startedAt, attemptToken, onViewer]);

  const submit = (): void => {
    const trimmed = nickname.trim();
    if (!trimmed) return;
    saveNickname(trimmed);
    pendingRankingActionRef.current = "submit";
    setSavedNickname(trimmed);
  };

  return (
    <section className="fr-board" aria-label="本日のランキング">
      <div className="f-band">
        <span>本日のランキング</span>
        {ranking?.viewer && (
          <span className="fr-band-sub">{ranking.viewer.total.toLocaleString()}件の登録記録</span>
        )}
      </div>
      <div className="fr-board-body">
        {ranked && !savedNickname && (
          <>
            <p className="fr-board-note">仮の名前のまま「登録」を押すと、今回の記録が本日のランキングに載ります。名前は書き換えられます。</p>
            <div className="fr-name-row">
              <input
                className="fr-input"
                maxLength={12}
                value={nickname}
                placeholder="ニックネーム"
                aria-label="ニックネーム"
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setNickname(event.target.value)}
              />
              <button className="f-btn fr-name-submit" disabled={!nickname.trim()} onClick={submit}>
                登録
              </button>
            </div>
          </>
        )}
        {status === "loading" && <p className="fr-board-status">ランキングへ反映中…</p>}
        {status === "error" && (
          <div className="fr-board-status fr-board-error" role="alert">
            <p>{errorMessage ?? "ランキングを取得できませんでした。記録は端末に保存されています。"}</p>
            <button
              type="button"
              className="f-btn"
              onClick={() => {
                setStatus("loading");
                setErrorMessage(null);
                pendingRankingActionRef.current = "retry";
                setRetryNonce((value) => value + 1);
              }}
            >
              もう一度読み込む
            </button>
          </div>
        )}
        {ranking?.viewer && (
          <div className="fr-viewer">
            <span className="f-chip f-chip-lime fr-row-rank">
              <span className="f-num">{ranking.viewer.rank}</span>位
            </span>
            <span className="fr-viewer-text">
              <strong>あなた</strong>
              <span>
                上位<span className="f-num">{ranking.viewer.percentile.toFixed(1)}</span>%
                {ranking.viewer.scoreToNext !== null && (
                  <>・ひとつ上まで あと<span className="f-num">{ranking.viewer.scoreToNext.toLocaleString()}</span>点</>
                )}
              </span>
            </span>
          </div>
        )}
        {ranking && ranking.entries.length > 0 && (
          <ol className="fr-rows">
            {ranking.entries.slice(0, 5).map((entry) => (
              <li key={`${entry.rank}-${entry.nickname}`}>
                <span className={`f-chip ${entry.rank === 1 ? "f-chip-lime" : "f-chip-cobalt"} fr-row-rank`}>
                  <span className="f-num">{entry.rank}</span>位
                </span>
                <span className="fr-row-name">{entry.nickname}</span>
                <span className="f-num fr-row-score">{entry.score.toLocaleString()}</span>
              </li>
            ))}
          </ol>
        )}
        {!ranked && <p className="fr-board-status">今回の練習スコアはランキング対象外です。</p>}
      </div>
    </section>
  );
}

/**
 * GameControllerが発行したrun IDを優先する。古い/テスト用結果にはIDがないため、
 * その場合も同じ結果画面を再表示したときに同じIDになる短期フォールバックを使う。
 */
function resultSubmissionId(
  challengeId: string,
  summary: SurvivalSummary,
  runId?: string,
): string {
  if (runId) return runId;
  const key = `typeblast.daily-submission.v1:${challengeId}:${summary.seed}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const value = typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
    sessionStorage.setItem(key, value);
    return value;
  } catch {
    return `run-${challengeId}-${summary.seed}`.replace(/[^A-Za-z0-9-]/g, "").slice(0, 80);
  }
}

type SubmitStatus = "idle" | "submitting" | "done" | "error";

const RANKING_SUBMITTED_KEY_PREFIX = "typeblast.ranking-submitted.v1";

function rankingSubmissionKey(summary: SurvivalSummary): string {
  return `${RANKING_SUBMITTED_KEY_PREFIX}:${summary.seed}`;
}

function wasRankingSubmitted(summary: SurvivalSummary): boolean {
  try {
    return sessionStorage.getItem(rankingSubmissionKey(summary)) === "1";
  } catch {
    return false;
  }
}

function markRankingSubmitted(summary: SurvivalSummary): void {
  try {
    sessionStorage.setItem(rankingSubmissionKey(summary), "1");
  } catch {
    // sessionStorage不可でも、ランキング送信そのものは成功として扱う
  }
}

/** サバイバル結果を世界ランキングへ送信する。未入力ならスキップ可能(登録は任意) */
function RankingSubmitBox({ summary }: { summary: SurvivalSummary }): JSX.Element | null {
  const [savedNickname, setSavedNickname] = useState(loadNickname());
  const [nickname, setNickname] = useState(() => savedNickname ?? suggestNickname());
  const [status, setStatus] = useState<SubmitStatus>(() =>
    wasRankingSubmitted(summary) ? "done" : "idle",
  );
  const [skipped, setSkipped] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rankingUpdated, setRankingUpdated] = useState<boolean | null>(null);
  const autoSubmitStartedRef = useRef(false);

  const submitSavedNickname = (name: string): void => {
    setStatus("submitting");
    submitScore(name, summary)
      .then((result) => {
        if (result.ok) {
          markRankingSubmitted(summary);
          removePendingRankingSubmission(summary.seed);
          setRankingUpdated(result.updated);
        } else {
          enqueueRankingSubmission(summary.seed, name, summary);
        }
        setStatus(result.ok ? "done" : "error");
        trackBehaviorEvent("ranking_action", {
          surface: "world",
          action: result.ok ? "submit_success" : "submit_error",
          difficulty: summary.difficulty,
          status: result.ok ? "success" : "error",
        });
      })
      .catch(() => {
        enqueueRankingSubmission(summary.seed, name, summary);
        setStatus("error");
        trackBehaviorEvent("ranking_action", {
          surface: "world",
          action: "submit_error",
          difficulty: summary.difficulty,
          status: "error",
        });
      });
  };

  useEffect(() => {
    // APIは0点を妥当なランキング記録として受け付けない。送信欄も自動送信も出さない。
    if (summary.score <= 0 || wasRankingSubmitted(summary)) return;
    if (savedNickname && !autoSubmitStartedRef.current) {
      autoSubmitStartedRef.current = true;
      submitSavedNickname(savedNickname);
    }
    // 初回マウント時のみ送信する(summaryは1回分の結果のため依存配列は空でよい)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (summary.score <= 0) {
    return (
      <RankingBoard>
        <p className="fr-board-note">スコアを獲得するとランキングに登録できます。</p>
      </RankingBoard>
    );
  }
  if (skipped) return null;

  const handleRename = (): void => {
    const trimmed = nickname.trim();
    if (!trimmed) return;
    saveNickname(trimmed);
    setSavedNickname(trimmed);
    setEditing(false);
  };

  if (savedNickname) {
    if (editing) {
      return (
        <RankingBoard>
          <p className="fr-board-note">ニックネームを変更（次回以降の登録に反映されます）</p>
          <div className="fr-name-row">
            <input
              className="fr-input"
              type="text"
              placeholder="ニックネーム"
              aria-label="ニックネーム"
              maxLength={12}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              autoFocus
            />
            <button
              className="f-btn fr-name-submit"
              onClick={handleRename}
              disabled={nickname.trim().length === 0}
            >
              変更
            </button>
          </div>
          <button
            className="fr-text-btn"
            onClick={() => {
              setNickname(savedNickname);
              setEditing(false);
            }}
          >
            キャンセル
          </button>
        </RankingBoard>
      );
    }
    return (
      <RankingBoard>
        {status === "submitting" && <p className="fr-board-status">ランキングに送信中…</p>}
        {status === "done" && (
          <p className="fr-board-status fr-board-done">
            {rankingUpdated === false
              ? `${savedNickname}の自己ベストは維持されています`
              : `${savedNickname}の自己ベストをランキングへ反映しました`}
          </p>
        )}
        {status === "error" && (
          <div className="fr-board-status fr-board-error" role="alert">
            <p>ランキングへの送信に失敗しました。スコアは手元に保存してあり、このページを開いている間は自動で送り直します。</p>
            <button
              type="button"
              className="f-btn"
              onClick={() => {
                trackBehaviorEvent("ranking_action", {
                  surface: "world",
                  action: "retry",
                  difficulty: summary.difficulty,
                  status: "started",
                });
                submitSavedNickname(savedNickname);
              }}
            >
              もう一度送信
            </button>
          </div>
        )}
        <button className="fr-text-btn" onClick={() => setEditing(true)}>
          ニックネームを変更
        </button>
      </RankingBoard>
    );
  }

  const handleSubmit = (): void => {
    const trimmed = nickname.trim();
    if (!trimmed) return;
    setStatus("submitting");
    saveNickname(trimmed);
    setSavedNickname(trimmed);
    submitScore(trimmed, summary)
      .then((result) => {
        if (result.ok) {
          markRankingSubmitted(summary);
          removePendingRankingSubmission(summary.seed);
          setRankingUpdated(result.updated);
        } else {
          enqueueRankingSubmission(summary.seed, trimmed, summary);
        }
        setStatus(result.ok ? "done" : "error");
        trackBehaviorEvent("ranking_action", {
          surface: "world",
          action: result.ok ? "submit_success" : "submit_error",
          difficulty: summary.difficulty,
          status: result.ok ? "success" : "error",
        });
      })
      .catch(() => {
        enqueueRankingSubmission(summary.seed, trimmed, summary);
        setStatus("error");
        trackBehaviorEvent("ranking_action", {
          surface: "world",
          action: "submit_error",
          difficulty: summary.difficulty,
          status: "error",
        });
      });
  };

  return (
    <RankingBoard>
      <p className="fr-board-note">仮の名前のまま「登録」を押すと、今回の記録がランキングに載ります。名前は書き換えられます（登録は任意）。</p>
      <div className="fr-name-row">
        <input
          className="fr-input"
          type="text"
          placeholder="ニックネーム"
          aria-label="ニックネーム"
          maxLength={12}
          value={nickname}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setNickname(e.target.value)}
          disabled={status === "submitting"}
        />
        <button
          className="f-btn fr-name-submit"
          onClick={handleSubmit}
          disabled={status === "submitting" || nickname.trim().length === 0}
        >
          登録
        </button>
      </div>
      {status === "error" && (
        <p className="fr-board-status fr-board-error" role="alert">送信に失敗しました。もう一度お試しください</p>
      )}
      <button
        className="fr-text-btn"
        onClick={() => {
          trackBehaviorEvent("ranking_action", {
            surface: "world",
            action: "skip",
            difficulty: summary.difficulty,
            status: "success",
          });
          setSkipped(true);
        }}
      >
        今回はスキップ
      </button>
    </RankingBoard>
  );
}

/** 世界ランキング欄の枠。帯の見出しはプレイ画面・トップのランキングと同じ墨の帯 */
function RankingBoard({ children }: { children: ReactNode }): JSX.Element {
  return (
    <section className="fr-board" aria-label="ランキング登録">
      <div className="f-band">
        <span>ランキング</span>
        <span className="fr-band-sub">登録は任意・ニックネームだけ</span>
      </div>
      <div className="fr-board-body">{children}</div>
    </section>
  );
}

/**
 * 勝負リンク(D-123)の結果。相手の記録との勝ち負けと、そのリンクの中の順位を見せる。
 * 世界ランキングには送らない(同じ盤面を何度も練習できるため)。
 */
function ChallengeResultScreen({
  summary,
  replay,
  challenge,
  titleLabel,
  displayScore,
  motionReduced,
  onRetry,
  onBackToTitle,
  onShowAnalysis,
}: {
  summary: SurvivalSummary;
  replay?: ReplayClip;
  challenge: ChallengeRef;
  titleLabel: string;
  displayScore: number;
  motionReduced: boolean;
  onRetry: () => void;
  onBackToTitle: () => void;
  onShowAnalysis: () => void;
}): JSX.Element {
  const { ref, style } = useFitToViewport<HTMLDivElement>();
  const target = challenge.targetScore;
  const won = target > 0 && summary.score > target;
  const gap = target > 0 ? Math.abs(summary.score - target) : 0;
  const rank = rankOf(summary.score);
  const opponent = challengerName(challenge);

  return (
    <div
      className={`screen result fr fr-survival fr-challenge${won ? " fr-is-best" : ""}${
        motionReduced ? " result-motion-reduced" : ""
      }`}
    >
      {won && <Celebration />}
      <div ref={ref} style={style} className="fr-frame">
        <ResultHead
          chip={SURVIVAL_DIFFICULTY_LABELS[summary.difficulty]}
          title="勝負リンク 終了"
          retryLabel="同じ盤面でもう一戦"
        />

        <div className="fr-layout">
          <section className="fr-main" aria-label="勝負の結果">
            <div className="fr-score-head">
              <span className="f-lab">スコア</span>
              {target > 0 && (
                <span className={`f-chip ${won ? "f-chip-lime" : ""} fr-best`}>
                  {won ? "勝ち!" : "まだ届かず"}
                </span>
              )}
              <span className="f-chip fr-rank" aria-label={`ランク ${rank}`}>
                ランク<b className="f-num">{rank}</b>
              </span>
            </div>
            <p
              className="f-num fr-score"
              aria-label={`スコア ${summary.score.toLocaleString()}`}
              aria-live="off"
            >
              {displayScore.toLocaleString()}
            </p>
            <p className="fr-delta">
              {target > 0 ? (
                <>
                  {opponent}の記録
                  <span className="f-num fr-inline-num">{target.toLocaleString()}</span>
                  <span className="fr-sep" aria-hidden="true">／</span>
                  {won ? (
                    <>
                      <span className="f-num fr-delta-num fr-up">+{gap.toLocaleString()}</span>
                      上回りました
                    </>
                  ) : (
                    <>
                      勝ちまで あと
                      <span className="f-num fr-delta-num fr-down">{(gap + 1).toLocaleString()}</span>
                      点
                    </>
                  )}
                </>
              ) : (
                `${opponent}と同じ盤面での記録`
              )}
            </p>

            <dl className="fr-stats fr-stats-4">
              <Stat label="最大れんさ" value={String(summary.maxChain)} />
              <Stat label="打つ速さ" value={String(summary.kpm)} unit="打/分" />
              <Stat label="正確さ" value={(summary.accuracy * 100).toFixed(1)} unit="%" />
              <Stat label="遊んだ時間" value={formatTime(summary.survivedMs)} />
            </dl>

            <p className="fr-attempt-note">
              同じ盤面で何度でも挑戦できます。勝負リンクの記録は世界ランキングには入りません。
            </p>

            <div className="fr-actions">
              <button className="f-btn-primary fr-again fr-again-wide" onClick={onRetry} autoFocus>
                同じ盤面でもう一戦 <span className="f-key">ENTER</span>
              </button>
              <ShareAction
                score={summary.score}
                mode="survival"
                label="この勝負を広める"
                build={() =>
                  buildSurvivalShare(summary, rank, loadNickname(), { id: challenge.id })
                }
              />
              <button className="f-btn" onClick={onShowAnalysis}>
                タイピング分析
              </button>
              <button className="f-btn" onClick={onBackToTitle}>
                タイトルへ
              </button>
            </div>
          </section>

          <aside className="fr-side">
            {replay && <ReplayCard clip={replay} reducedMotion={motionReduced} />}
            <div className="fr-side-list">
            <TitleCard label={titleLabel} />
            <ChallengeBoardBox challenge={challenge} summary={summary} />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/** 勝負リンクの中の順位。名前があれば自動で載せ、なければ入力を促す */
function ChallengeBoardBox({
  challenge,
  summary,
}: {
  challenge: ChallengeRef;
  summary: SurvivalSummary;
}): JSX.Element {
  const [savedNickname, setSavedNickname] = useState(loadNickname());
  const [nickname, setNickname] = useState(() => savedNickname ?? suggestNickname());
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error" | "missing">("idle");
  const [board, setBoard] = useState<ChallengeBoard | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!savedNickname || summary.score <= 0) return;
    let active = true;
    setStatus("loading");
    submitChallengeScore(challenge.id, savedNickname, summary)
      .then((response) => {
        if (!active) return;
        setBoard(response);
        setStatus("done");
        trackBehaviorEvent("ranking_action", {
          surface: "challenge",
          action: "submit_success",
          difficulty: summary.difficulty,
          status: "success",
        });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setStatus(error instanceof Error && error.message.includes("not found") ? "missing" : "error");
        trackBehaviorEvent("ranking_action", {
          surface: "challenge",
          action: "submit_error",
          difficulty: summary.difficulty,
          status: "error",
        });
      });
    return () => {
      active = false;
    };
  }, [challenge.id, retryNonce, savedNickname, summary]);

  const submit = (): void => {
    const trimmed = nickname.trim();
    if (!trimmed) return;
    saveNickname(trimmed);
    setSavedNickname(trimmed);
  };

  return (
    <section className="fr-board" aria-label="この勝負の順位">
      <div className="f-band">
        <span>この勝負の順位</span>
        {board && <span className="fr-band-sub">{board.total.toLocaleString()}人が参加</span>}
      </div>
      <div className="fr-board-body">
        {!savedNickname && summary.score > 0 && (
          <>
            <p className="fr-board-note">「登録」を押すと、この勝負の順位表に載ります。仮の名前は書き換えられます。本名は入れないでください。</p>
            <div className="fr-name-row">
              <input
                className="fr-input"
                maxLength={12}
                value={nickname}
                placeholder="ニックネーム"
                aria-label="ニックネーム"
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setNickname(event.target.value)}
              />
              <button className="f-btn fr-name-submit" disabled={!nickname.trim()} onClick={submit}>
                登録
              </button>
            </div>
          </>
        )}
        {status === "loading" && <p className="fr-board-status">順位表へ反映中…</p>}
        {status === "missing" && (
          <p className="fr-board-status fr-board-error" role="alert">
            この勝負リンクは期限が切れました（作ってから30日で消えます）。
          </p>
        )}
        {status === "error" && (
          <div className="fr-board-status fr-board-error" role="alert">
            <p>順位表に反映できませんでした。記録は端末に保存されています。</p>
            <button type="button" className="f-btn" onClick={() => setRetryNonce((value) => value + 1)}>
              もう一度送る
            </button>
          </div>
        )}
        {savedNickname && status === "done" && (
          <p className="fr-board-note">
            「{savedNickname}」で登録しました。
            <button type="button" className="f-link fr-board-more" onClick={() => setSavedNickname(null)}>
              名前を変える
            </button>
          </p>
        )}
        {board?.viewer && (
          <div className="fr-viewer">
            <span className="f-chip f-chip-lime fr-row-rank">
              <span className="f-num">{board.viewer.rank}</span>位
            </span>
            <span className="fr-viewer-text">
              <strong>あなた</strong>
              <span>
                {board.viewer.total}人中
                {board.viewer.scoreToNext !== null && (
                  <>・ひとつ上まで あと<span className="f-num">{board.viewer.scoreToNext.toLocaleString()}</span>点</>
                )}
              </span>
            </span>
          </div>
        )}
        {board && board.entries.length > 0 && (
          <>
            <ol className={`fr-rows${showAll ? " fr-rows-all" : ""}`} id="challenge-board-rows">
              {board.entries.slice(0, showAll ? board.entries.length : CHALLENGE_ROWS_PREVIEW).map((entry) => (
                <li key={`${entry.rank}-${entry.nickname}`}>
                  <span className={`f-chip ${entry.rank === 1 ? "f-chip-lime" : "f-chip-cobalt"} fr-row-rank`}>
                    <span className="f-num">{entry.rank}</span>位
                  </span>
                  <span className="fr-row-name">{entry.nickname}</span>
                  <span className="f-num fr-row-score">{entry.score.toLocaleString()}</span>
                </li>
              ))}
            </ol>
            {board.entries.length > CHALLENGE_ROWS_PREVIEW && (
              <button
                type="button"
                className="f-link fr-board-more"
                aria-expanded={showAll}
                aria-controls="challenge-board-rows"
                onClick={() => setShowAll((value) => !value)}
              >
                {showAll ? "上位5人だけにする" : `全員の順位を見る（${board.entries.length}人）`}
              </button>
            )}
            {showAll && board.total > board.entries.length && (
              <p className="fr-board-note">表示は上位{board.entries.length}人までです。</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** 勝負リンクの順位表で、最初に見せる人数 */
const CHALLENGE_ROWS_PREVIEW = 5;

/**
 * 共有ボタンと共有シート(D-091)。
 * カードの描画は重いので、押されるまで build を呼ばない。
 */
function ShareAction({
  build,
  score,
  mode,
  label = "結果を共有",
}: {
  build: () => ShareContent;
  /** 0点の記録は共有しても誰の役にも立たないため、ボタン自体を出さない */
  score: number;
  mode: "survival" | "daily" | "duel";
  label?: string;
}): JSX.Element | null {
  const [content, setContent] = useState<ShareContent | null>(null);
  if (score <= 0) return null;

  return (
    <>
      <button
        className="f-btn fr-share"
        onClick={() => {
          trackFunnelEvent("Share Action", { action: "open", mode });
          trackBehaviorEvent("result_action", { mode, action: "share" });
          trackBehaviorEvent("share_action", { mode, action: "open", status: "started" });
          setContent(build());
        }}
      >
        {label}
      </button>
      {content && <ShareSheet content={content} mode={mode} onClose={() => setContent(null)} />}
    </>
  );
}

function Stat({
  label,
  value,
  unit,
  small = false,
}: {
  label: string;
  value: string;
  unit?: string;
  small?: boolean;
}): JSX.Element {
  return (
    <div className={`fr-stat${small ? " fr-stat-small" : ""}`}>
      <dt className="f-lab">{label}</dt>
      <dd>
        <span className="f-num fr-stat-num">{value}</span>
        {unit && <span className="f-lab fr-unit">{unit}</span>}
      </dd>
    </div>
  );
}

function useCountUp(score: number, reducedMotion: boolean): number {
  const [displayScore, setDisplayScore] = useState(reducedMotion ? score : 0);

  useEffect(() => {
    if (reducedMotion || score <= 0) {
      setDisplayScore(score);
      return;
    }

    let animationFrame = 0;
    const durationMs = 950;
    const startedAt = performance.now();

    const tick = (now: number): void => {
      const progress = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayScore(Math.round(score * eased));
      if (progress < 1) {
        animationFrame = requestAnimationFrame(tick);
      }
    };

    animationFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrame);
  }, [score, reducedMotion]);

  return displayScore;
}

function rankOf(score: number): string {
  if (score >= 50000) return "S+";
  if (score >= 32000) return "S";
  if (score >= 20000) return "A";
  if (score >= 12000) return "B";
  if (score >= 6000) return "C";
  return "D";
}

interface SurvivalRunHighlight {
  tone: "clutch" | "burst" | "chain" | "perfect" | "steady";
  title: string;
  detail: string;
}

/**
 * 1プレイにつき1つだけ「今回の見どころ」を選ぶ。複数のバッジを並べず、
 * 結果を見た瞬間に次の挑戦理由が残るよう、優先順位を固定している。
 */
function survivalRunHighlight(summary: SurvivalSummary): SurvivalRunHighlight {
  const clutchCount = summary.clutchClearCount ?? 0;
  if (clutchCount > 0) {
    return {
      tone: "clutch",
      title: "ギリギリ脱出",
      detail: `${clutchCount}回、危険な状態かられんさで抜け出しました`,
    };
  }
  if (summary.maxBurstTier === "max") {
    return {
      tone: "burst",
      title: "TYPE BURST 5段",
      detail: "ゲージを150までため、下の5段をまとめて消せる段階に届きました",
    };
  }
  if (summary.maxBurstTier === "power") {
    return {
      tone: "burst",
      title: "TYPE BURST 4段",
      detail: "ゲージを125までため、下の4段をまとめて消せる段階に届きました",
    };
  }
  if (summary.maxChain >= 5) {
    return {
      tone: "chain",
      title: `${summary.maxChain}れんさ`,
      detail: "盤面のつながりを読み切り、大きなれんさを決めました",
    };
  }
  if (summary.perfectPhraseCount >= 5) {
    return {
      tone: "perfect",
      title: "ノーミス連発",
      detail: `${summary.perfectPhraseCount}回、ノーミスで言葉を打ち切りました`,
    };
  }
  return {
    tone: "steady",
    title: "完走",
    detail: "次はれんさの候補をひとつ多くつないでみよう",
  };
}

function FocusResultCard({ progress }: { progress: FocusProgress }): JSX.Element {
  const goal = focusGoalDefinition(progress.goal);
  const challenge = focusChallenge(progress, true);
  return (
    <section
      className={`f-card fr-focus${progress.achieved ? " fr-focus-achieved" : ""}`}
      aria-label="今回のめあて"
      data-medal={challenge.level}
    >
      <div className="fr-card-head">
        <span className="f-lab">今回のめあて（{goal.label}）</span>
        <span className={`f-chip ${challenge.level >= 3 ? "f-chip-lime" : challenge.level > 0 ? "f-chip-cobalt" : ""}`}>
          {challenge.medal}
        </span>
      </div>
      <strong className="fr-card-title">{goal.title}</strong>
      <div className="fr-medals" aria-label={`${challenge.level}段階達成`}>
        {["ブロンズ", "シルバー", "ゴールド"].map((medal, index) => (
          <span key={medal} className={challenge.level > index ? "is-earned" : ""}>
            {medal}
            {challenge.level > index ? " ✓" : ""}
          </span>
        ))}
      </div>
      <div className="fr-track" aria-label={`進捗 ${challenge.text}`}>
        <span aria-hidden="true">
          <span style={{ width: `${Math.round(challenge.ratio * 100)}%` }} />
        </span>
        <strong>{challenge.text}</strong>
      </div>
    </section>
  );
}

function NextMatchGoalCard({ summary }: { summary: NextMatchGoal }): JSX.Element {
  const previous = summary.previous;
  return (
    <section className="f-card fr-next" aria-labelledby="result-goal-title">
      <div className="fr-card-head">
        <h2 id="result-goal-title" className="f-lab">次の一戦のめあて</h2>
        <span className="f-lab">サバイバル・{SURVIVAL_DIFFICULTY_LABELS[summary.difficulty]}</span>
      </div>
      <p className="fr-card-title">{summary.goal.targetText}</p>
      <p className="fr-next-reason">{summary.goal.reason}</p>
      {previous && (
        <p className="fr-next-prev">
          前回のめあて「{previous.goal.targetText}」
          <span className={`f-chip ${previous.achieved ? "f-chip-lime" : ""}`}>
            {previous.achieved ? "達成" : "未達成"}
          </span>
        </p>
      )}
    </section>
  );
}

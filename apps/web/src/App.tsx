import { collectWords, type WordGain } from "./wordCollection";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SurvivalDifficulty, TypingAnalysis } from "@type-burst/game-core";
import { SoundEngine } from "./audio/SoundEngine";
import type { GameMode, GameResult } from "./game/GameController";
import { LandingScreen } from "./screens/LandingScreen";
import { GameScreen } from "./screens/GameScreen";
import { ResultScreen } from "./screens/ResultScreen";
import { RankingScreen } from "./screens/RankingScreen";
import { AnalysisScreen } from "./screens/AnalysisScreen";
import {
  appendResult,
  bestScore,
  getStoredResultRuleset,
  loadDuelRecord,
  loadProgress,
  loadResults,
  loadSettings,
  loadTutorialCompleted,
  markTutorialCompleted,
  recordDuel,
  saveSettings,
  SURVIVAL_RULESET,
  type DuelRecord,
  type Settings,
  type StoredResult,
} from "./storage";
import type { LifetimeProgress } from "@type-burst/progression";
import {
  dailyChallengeId,
  isDailyRankedAttempt,
  loadDailyProgress,
  recordDailyResult,
  type DailyProgress,
  type DailyRecordResult,
} from "./daily";
import { reserveDailyAttempt } from "./dailyRanking";
import { queueSnapshotUpload } from "./playerData";
import { retryPendingRankingSubmissions } from "./rankingOutbox";
import {
  trackAttributedGameStart,
  trackFunnelEvent,
  trackLandingView,
  trackTutorialCompleted,
} from "./seoAttribution";
import { hasRecordedPlay } from "./onboarding";
import { DEFAULT_FOCUS_GOAL, type FocusGoalId } from "./focusContract";
import {
  bandAccuracy,
  bandChain,
  bandDuration,
  bandKpm,
  bandLevel,
  bandScore,
  currentAttribution,
  trackBehaviorEvent,
  trackBehaviorEventOnce,
} from "./behaviorTelemetry";
import type { TelemetryPropertiesMap } from "./telemetryContract";

type ResultScreenState = {
  name: "result";
  wordGain?: WordGain;
  result: GameResult;
  history: StoredResult[];
  duelRecord: DuelRecord | null;
  dailyRecord: DailyRecordResult | null;
};

type AnalysisBack = { name: "landing" } | ResultScreenState;

type Screen =
  | { name: "landing" }
  | { name: "game"; mode: GameMode }
  | ResultScreenState
  | {
      name: "analysis";
      /** null = 結果画面を経由せず(例: タイトル画面から)開いた場合。長期成長グラフのみ表示する */
      analysis: TypingAnalysis | null;
      recentHistory: StoredResult[];
      back: AnalysisBack;
      /** ホームの成長記録から開いたときに引き継ぐ比較難易度。 */
      growthDifficulty?: SurvivalDifficulty;
    }
  | { name: "ranking"; difficulty: SurvivalDifficulty };

type GameEntryPoint =
  | "home"
  | "retry"
  | "analysis"
  | "daily"
  | "tutorial"
  | "onboarding"
  | "share"
  | "challenge";

export function App(): JSX.Element {
  const sound = useMemo(() => new SoundEngine(), []);
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [progress, setProgress] = useState<LifetimeProgress>(() => loadProgress());
  const [dailyProgress, setDailyProgress] = useState<DailyProgress>(() => loadDailyProgress());
  const [tutorialCompleted, setTutorialCompleted] = useState<boolean>(() => loadTutorialCompleted());
  // FOCUS は通常サバイバルの1プレイにだけ添付する。mode本体の既存契約を
  // 変えず、余分な値として保持するため daily/duel/tutorial へ漏れない。
  const [selectedFocusGoal, setSelectedFocusGoal] = useState<FocusGoalId>(DEFAULT_FOCUS_GOAL);
  const [screen, setScreen] = useState<Screen>({ name: "landing" });
  const [preferredSurvivalDifficulty, setPreferredSurvivalDifficulty] = useState<SurvivalDifficulty>("normal");
  const lastTrackedScreenRef = useRef<Screen | null>(null);
  const dailyStartInFlightRef = useRef(false);
  // tutorial完了直後に同じGameScreenを再利用しないためのマウント世代。
  const [gameSession, setGameSession] = useState(0);

  sound.enabled = settings.soundOn;
  sound.volume = settings.volume;
  sound.switchType = settings.switchType;
  const currentResults = loadResults();
  const hasPlayed = hasRecordedPlay(
    progress,
    currentResults,
    dailyProgress,
    loadDuelRecord(),
  );
  const firstRun = !hasPlayed && !tutorialCompleted;

  useEffect(() => {
    document.documentElement.style.setProperty("--font-scale", String(settings.fontScale));
    document.documentElement.classList.toggle("high-contrast", settings.highContrast);
    // CSSアニメーション(ホーム画面の登場演出・環境演出)もアプリ内の
    // 「演出を控えめにする」設定に従わせるためのフック(D-085)。
    // OS側の prefers-reduced-motion とは独立に、ユーザーが明示的に切れるようにする。
    document.documentElement.classList.toggle("reduced-motion", settings.reducedMotion);
  }, [settings.fontScale, settings.highContrast, settings.reducedMotion]);

  useEffect(() => {
    // 通信断で結果画面を閉じた場合も、次回のタイトル表示・復帰時に
    // 保留中の世界ランキングを1件ずつ静かに再送する。結果表示やゲーム開始
    // を待たせず、失敗はキューに残したまま次の機会へ回す。
    const retry = (): void => {
      if (document.visibilityState !== "visible") return;
      void retryPendingRankingSubmissions();
    };
    retry();
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", retry);
    const timer = window.setInterval(retry, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, []);

  const updateSettings = (patch: Partial<Settings>): void => {
    // 設定の初期読み込みでは発火させず、画面上の明示的な変更だけを記録する。
    // Reactのstate updater内で送信するとStrictModeで二重発火し得るため、現在値と
    // 比較したうえでsetterの外側からベストエフォート送信する。
    if (patch.soundOn !== undefined && patch.soundOn !== settings.soundOn) {
      trackBehaviorEvent("settings_change", {
        setting: "sound",
        value: patch.soundOn ? "on" : "off",
      });
    }
    if (patch.reducedMotion !== undefined && patch.reducedMotion !== settings.reducedMotion) {
      trackBehaviorEvent("settings_change", {
        setting: "reduced_motion",
        value: patch.reducedMotion ? "on" : "off",
      });
    }
    if (patch.highContrast !== undefined && patch.highContrast !== settings.highContrast) {
      trackBehaviorEvent("settings_change", {
        setting: "high_contrast",
        value: patch.highContrast ? "on" : "off",
      });
    }
    if (patch.fontScale !== undefined && patch.fontScale !== settings.fontScale) {
      trackBehaviorEvent("settings_change", {
        setting: "font_scale",
        value: patch.fontScale === 1 ? "standard" : patch.fontScale === 1.15 ? "large" : "xlarge",
      });
    }
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  useEffect(() => {
    if (screen.name !== "landing") return;
    trackLandingView();
    const attribution = currentAttribution();
    trackBehaviorEventOnce(
      `content-entry:${attribution.source}:${attribution.path}`,
      "content_entry",
      attribution,
    );
  }, [progress.totalGames, screen.name, tutorialCompleted]);

  useEffect(() => {
    // screen objectは遷移時だけ新しくなるため、同じstateをStrictModeが再実行しても
    // 画面表示イベントは1回だけ。戻る操作で同じ画面へ戻った場合は新しいobjectなので
    // 正しく次の表示として計測する。
    if (lastTrackedScreenRef.current === screen) return;
    lastTrackedScreenRef.current = screen;
    if (screen.name === "landing") {
      trackBehaviorEvent("screen_view", { screen: "home", context: "home" });
    } else if (screen.name === "game") {
      trackBehaviorEvent("screen_view", {
        screen: "game",
        mode: screen.mode.type,
        context:
          screen.mode.type === "daily"
            ? "daily"
            : screen.mode.type === "duel"
              ? "duel"
              : "direct",
      });
    } else if (screen.name === "result") {
      trackBehaviorEvent("screen_view", {
        screen: "result",
        mode: screen.result.mode,
        context:
          screen.result.mode === "daily"
            ? "daily"
            : screen.result.mode === "duel"
              ? "duel"
              : "result",
      });
    } else if (screen.name === "analysis") {
      trackBehaviorEvent("screen_view", {
        screen: "analysis",
        context: screen.analysis === null ? "growth" : "result",
      });
    } else {
      trackBehaviorEvent("screen_view", { screen: "ranking", context: "direct" });
    }
  }, [screen]);

  const startGame = async (
    mode: GameMode,
    focusGoal?: FocusGoalId,
    entryPoint?: GameEntryPoint,
  ): Promise<void> => {
    sound.unlock();
    let resolvedMode: GameMode = mode;
    if (mode.type === "daily") {
      // カードや結果画面を日付境界をまたいで開いていても、開始時点の
      // challengeIdで予約する。予約できない場合は静かな練習へ切り替える。
      const challengeId = dailyChallengeId();
      const wantsRanked = isDailyRankedAttempt(loadDailyProgress(), challengeId);
      if (wantsRanked) {
        if (dailyStartInFlightRef.current) return;
        dailyStartInFlightRef.current = true;
        let attemptToken: string | null = null;
        try {
          attemptToken = await reserveDailyAttempt(challengeId);
        } finally {
          dailyStartInFlightRef.current = false;
        }
        resolvedMode = {
          ...mode,
          challengeId,
          ranked: attemptToken !== null,
          ...(attemptToken ? { attemptToken } : {}),
        };
      } else {
        resolvedMode = { ...mode, challengeId, ranked: false, attemptToken: undefined };
      }
    }
    const firstPlay = !hasPlayed;
    trackAttributedGameStart(resolvedMode.type, firstPlay);
    const modeWithFocus =
      resolvedMode.type === "survival"
        ? {
            ...resolvedMode,
            // GameModeを後方互換のまま保つため optional carrier として渡す。
            // GameScreen/GameController側ではこの値を通常サバイバルのFOCUSへ接続する。
            focusGoal: focusGoal ?? selectedFocusGoal,
          }
        : resolvedMode;
    if (modeWithFocus.type === "survival") {
      setSelectedFocusGoal(modeWithFocus.focusGoal);
    }
    const resolvedEntryPoint =
      entryPoint ??
      (modeWithFocus.type === "daily"
        ? "daily"
        : modeWithFocus.type === "tutorial"
          ? "tutorial"
          : "home");
    const gameStartProperties: TelemetryPropertiesMap["game_start"] = {
      mode: modeWithFocus.type,
      entryPoint: resolvedEntryPoint,
      firstPlay,
    };
    if (modeWithFocus.type === "survival" || modeWithFocus.type === "duel") {
      gameStartProperties.difficulty = modeWithFocus.difficulty;
    }
    if (modeWithFocus.type === "survival") {
      gameStartProperties.focusGoal = modeWithFocus.focusGoal ?? DEFAULT_FOCUS_GOAL;
    }
    if (modeWithFocus.type === "daily") {
      gameStartProperties.ranked = modeWithFocus.ranked;
    }
    trackBehaviorEvent("game_start", gameStartProperties);
    setGameSession((current) => current + 1);
    setScreen({ name: "game", mode: modeWithFocus });
  };

  const completeTutorial = (): void => {
    const firstPlay = firstRun;
    markTutorialCompleted();
    setTutorialCompleted(true);
    trackTutorialCompleted(firstPlay);
    trackBehaviorEvent("tutorial_completed", {
      firstPlay,
      source: currentAttribution().source,
    });
    if (firstPlay) {
      // 初回完了直後だけは迷わせず初級へ渡す。復習した既存ユーザーは
      // 期待どおりタイトルへ戻し、勝手に別モードを開始しない。
      startGame({ type: "survival", difficulty: "easy" }, undefined, "onboarding");
    } else {
      setScreen({ name: "landing" });
    }
  };

  const finishGame = (result: GameResult): void => {
    const firstPlay = progress.totalGames === 0;
    const wordGain = collectWords(result.words ?? []);
    trackFunnelEvent("Game Finished", { mode: result.mode, firstPlay });
    if (result.mode === "survival" || result.mode === "daily") {
      const summary = result.summary;
      trackBehaviorEvent("game_finish", {
        mode: result.mode,
        difficulty: summary.difficulty,
        outcome: summary.finishReason === "toppedOut" ? "topped_out" : "time_limit",
        ...(result.mode === "daily" ? { ranked: result.ranked } : {}),
        scoreBand: bandScore(summary.score),
        kpmBand: bandKpm(summary.kpm),
        accuracyBand: bandAccuracy(summary.accuracy),
        chainBand: bandChain(summary.maxChain),
        durationBand: bandDuration(summary.survivedMs),
        levelBand: bandLevel(summary.level),
        ...(result.mode === "survival" ? { focusAchieved: result.focus?.achieved ?? false } : {}),
      });
    } else {
      const summary = result.summary;
      trackBehaviorEvent("game_finish", {
        mode: "duel",
        difficulty: summary.difficulty,
        outcome: summary.won ? "win" : "loss",
        scoreBand: bandScore(summary.player.score),
        kpmBand: bandKpm(summary.player.kpm),
        accuracyBand: bandAccuracy(summary.player.accuracy),
        chainBand: bandChain(summary.player.maxChain),
        durationBand: bandDuration(summary.durationMs),
      });
    }
    if (result.mode === "survival") {
      const history = appendResult(result.summary);
      setScreen({ name: "result", result, wordGain, history, duelRecord: null, dailyRecord: null });
    } else if (result.mode === "daily") {
      const dailyRecord = recordDailyResult(
        result.challengeId,
        result.summary,
        result.ranked,
      );
      const history = appendResult(result.summary, "daily");
      setDailyProgress(dailyRecord.progress);
      setScreen({ name: "result", result, wordGain, history, duelRecord: null, dailyRecord });
    } else {
      const duelRecord = recordDuel(result.summary);
      setScreen({
        name: "result",
        result,
        wordGain,
        history: loadResults(),
        duelRecord,
        dailyRecord: null,
      });
    }
    // appendResult/recordDuel は生涯累計(称号・アンロックの元データ)も更新済みなので読み直す
    setProgress(loadProgress());
    // UIを待たせず、失敗時も静かに無視する匿名スナップショット保存。
    queueSnapshotUpload();
  };

  switch (screen.name) {
    case "landing":
      return (
        <LandingScreen
          settings={settings}
          results={currentResults}
          progress={progress}
          dailyProgress={dailyProgress}
          firstRun={firstRun}
          initialDifficulty={preferredSurvivalDifficulty}
          onUpdateSettings={updateSettings}
          onKeySound={() => {
            sound.unlock();
            sound.keyTap();
          }}
          onPreviewSound={() => {
            sound.unlock();
            sound.preview();
          }}
          onStart={(mode) => {
            if (mode.type === "survival") setPreferredSurvivalDifficulty(mode.difficulty);
            startGame(
              mode,
              undefined,
              mode.type === "daily"
                ? "daily"
                : mode.type === "tutorial"
                  ? "tutorial"
                  : mode.type === "survival" && mode.challenge
                    ? "challenge"
                    : "home",
            );
          }}
          onStartWithFocus={(mode, focusGoal) => {
            if (mode.type === "survival") setPreferredSurvivalDifficulty(mode.difficulty);
            startGame(mode, focusGoal, "home");
          }}
          onShowRanking={(difficulty) => {
            setPreferredSurvivalDifficulty(difficulty);
            setScreen({ name: "ranking", difficulty });
          }}
          onShowGrowth={(difficulty) =>
            setScreen({
              name: "analysis",
              analysis: null,
              // ルール更新直後の伸びを旧サバイバルと比較すると、上達ではなく
              // ルール差をグラフ化してしまう。成長記録も現行v2だけに揃える。
              recentHistory: loadResults().filter(
                (entry) => getStoredResultRuleset(entry) === SURVIVAL_RULESET,
              ),
              back: { name: "landing" },
              growthDifficulty: difficulty,
            })
          }
        />
      );
    case "game":
      return (
        <GameScreen
          key={gameSession}
          mode={screen.mode}
          sound={sound}
          reducedMotion={settings.reducedMotion}
          highContrast={settings.highContrast}
          fontScale={settings.fontScale}
          showFurigana={settings.showFurigana}
          survivalBestScore={
            screen.mode.type === "survival"
              ? bestScore(currentResults, screen.mode.difficulty)
              : 0
          }
          tutorialCompletionStartsGame={firstRun}
          onTutorialComplete={completeTutorial}
          onTutorialSkip={
            firstRun
              ? () => void startGame({ type: "survival", difficulty: "easy" }, undefined, "onboarding")
              : undefined
          }
          onFinish={finishGame}
          onQuit={() => setScreen({ name: "landing" })}
        />
      );
    case "result": {
      const resultScreen = screen;
      return (
        <ResultScreen
          result={screen.result}
          wordGain={screen.wordGain}
          history={screen.history}
          duelRecord={screen.duelRecord}
          progress={progress}
          dailyProgress={dailyProgress}
          dailyRecord={screen.dailyRecord}
          reducedMotion={settings.reducedMotion}
          onRetry={(mode) => {
            trackFunnelEvent("Result Action", { action: "retry", mode: mode.type });
            startGame(mode, undefined, "retry");
          }}
          onBackToTitle={() => setScreen({ name: "landing" })}
          onShowAnalysis={(analysis, recentHistory) => {
            trackFunnelEvent("Result Action", { action: "analysis", mode: resultScreen.result.mode });
            setScreen({ name: "analysis", analysis, recentHistory, back: resultScreen });
          }}
        />
      );
    }
    case "analysis": {
      const restartFromAnalysis = (): void => {
        const previous = screen.back;
        if (previous.name !== "result") {
          startGame(
            { type: "survival", difficulty: screen.growthDifficulty ?? preferredSurvivalDifficulty },
            undefined,
            "analysis",
          );
          return;
        }
        if (previous.result.mode === "survival") {
          startGame(
            {
              type: "survival",
              difficulty: previous.result.summary.difficulty,
              // 勝負リンクの結果から分析を開いた場合は、同じ盤面の勝負へ戻す
              ...(previous.result.challenge ? { challenge: previous.result.challenge } : {}),
            },
            undefined,
            "analysis",
          );
        } else if (previous.result.mode === "daily") {
          // 日付が変わっていても、分析画面からは開いた時点の今日へ案内する。
          // startGame側で現在のランキング枠を再判定するため、ここでは仮値を渡す。
          startGame({ type: "daily", challengeId: dailyChallengeId(), ranked: true }, undefined, "analysis");
        } else {
          startGame(
            { type: "duel", difficulty: previous.result.summary.difficulty },
            undefined,
            "analysis",
          );
        }
      };
      return (
        <AnalysisScreen
          analysis={screen.analysis}
          recentHistory={screen.recentHistory}
          progress={progress}
          initialDifficulty={screen.growthDifficulty}
          onBack={() => setScreen(screen.back)}
          onStart={restartFromAnalysis}
        />
      );
    }
    case "ranking":
      return (
        <RankingScreen
          initialDifficulty={screen.difficulty}
          onBack={(difficulty) => {
            if (difficulty) setPreferredSurvivalDifficulty(difficulty);
            setScreen({ name: "landing" });
          }}
        />
      );
  }
}

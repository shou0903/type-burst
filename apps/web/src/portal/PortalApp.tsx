import { collectWords } from "../wordCollection";
import { useEffect, useMemo, useState } from "react";
import type { CpuDifficulty, SurvivalDifficulty, TypingAnalysis } from "@type-burst/game-core";
import type { LifetimeProgress } from "@type-burst/progression";
import { SoundEngine } from "../audio/SoundEngine";
import type { GameMode, GameResult } from "../game/GameController";
import { AnalysisScreen } from "../screens/AnalysisScreen";
import { GameScreen } from "../screens/GameScreen";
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
  type Settings,
  type StoredResult,
} from "../storage";
import { PortalHome } from "./PortalHome";
import { PortalResult } from "./PortalResult";

type HomeState = { name: "home" };
type ResultState = { name: "result"; result: Exclude<GameResult, { mode: "daily" }>; previousBest: number };
type Screen =
  | HomeState
  | { name: "game"; mode: GameMode }
  | ResultState
  | { name: "analysis"; analysis: TypingAnalysis | null; history: StoredResult[]; back: HomeState | ResultState };

/** 現行ルールの記録だけを比較に使う(本体の App と同じ扱い)。 */
function currentRulesetResults(): StoredResult[] {
  return loadResults().filter((entry) => getStoredResultRuleset(entry) === SURVIVAL_RULESET);
}

/**
 * ゲーム投稿サイト向けの版。外部通信が禁じられるため、世界ランキング・デイリー・
 * 勝負リンク・計測・広告を持たない。ゲーム本体と分析は本体サイトと同じ部品を使う。
 */
export function PortalApp(): JSX.Element {
  const sound = useMemo(() => new SoundEngine(), []);
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [progress, setProgress] = useState<LifetimeProgress>(() => loadProgress());
  const [tutorialDone, setTutorialDone] = useState(() => loadTutorialCompleted());
  const [survivalDifficulty, setSurvivalDifficulty] = useState<SurvivalDifficulty>("easy");
  const [cpuDifficulty, setCpuDifficulty] = useState<CpuDifficulty>("easy");
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [gameSession, setGameSession] = useState(0);

  sound.enabled = settings.soundOn;
  sound.volume = settings.volume;
  sound.switchType = settings.switchType;
  const firstRun = progress.totalGames === 0 && !tutorialDone;

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-scale", String(settings.fontScale));
    root.classList.toggle("high-contrast", settings.highContrast);
    root.classList.toggle("reduced-motion", settings.reducedMotion);
  }, [settings.fontScale, settings.highContrast, settings.reducedMotion]);

  const updateSettings = (patch: Partial<Settings>): void => {
    const next = { ...settings, ...patch };
    saveSettings(next);
    setSettings(next);
  };

  const startGame = (mode: GameMode): void => {
    sound.unlock();
    setGameSession((current) => current + 1);
    setScreen({ name: "game", mode });
  };

  const finishGame = (result: GameResult): void => {
    collectWords(result.words ?? []);
    if (result.mode === "daily") {
      setScreen({ name: "home" });
      return;
    }
    let previousBest = 0;
    if (result.mode === "survival") {
      previousBest = bestScore(loadResults(), result.summary.difficulty);
      appendResult(result.summary);
    } else {
      recordDuel(result.summary);
    }
    setProgress(loadProgress());
    setScreen({ name: "result", result, previousBest });
  };

  const finishTutorial = (): void => {
    markTutorialCompleted();
    setTutorialDone(true);
    if (firstRun) startGame({ type: "survival", difficulty: "easy" });
    else setScreen({ name: "home" });
  };

  switch (screen.name) {
    case "home":
      return (
        <PortalHome
          settings={settings}
          firstRun={firstRun}
          survivalDifficulty={survivalDifficulty}
          cpuDifficulty={cpuDifficulty}
          best={bestScore(loadResults(), survivalDifficulty)}
          duelRecord={loadDuelRecord()}
          onUpdateSettings={updateSettings}
          onKeySound={() => {
            sound.unlock();
            sound.keyTap();
          }}
          onPreviewSound={() => {
            sound.unlock();
            sound.preview();
          }}
          onSelectSurvival={setSurvivalDifficulty}
          onSelectCpu={setCpuDifficulty}
          onStart={startGame}
          onShowGrowth={() =>
            setScreen({
              name: "analysis",
              analysis: null,
              history: currentRulesetResults(),
              back: { name: "home" },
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
            screen.mode.type === "survival" ? bestScore(loadResults(), screen.mode.difficulty) : 0
          }
          tutorialCompletionStartsGame={firstRun}
          onTutorialComplete={finishTutorial}
          onTutorialSkip={
            firstRun ? () => startGame({ type: "survival", difficulty: "easy" }) : undefined
          }
          onFinish={finishGame}
          onQuit={() => setScreen({ name: "home" })}
        />
      );
    case "result": {
      const { result } = screen;
      return (
        <PortalResult
          result={result}
          previousBest={screen.previousBest}
          duelRecord={loadDuelRecord()}
          reducedMotion={settings.reducedMotion}
          onRetry={() =>
            startGame(
              result.mode === "survival"
                ? { type: "survival", difficulty: result.summary.difficulty }
                : { type: "duel", difficulty: result.summary.difficulty },
            )
          }
          onBackToTitle={() => setScreen({ name: "home" })}
          onShowAnalysis={() =>
            setScreen({
              name: "analysis",
              analysis: result.mode === "survival" ? result.summary.analysis : result.summary.player.analysis,
              history:
                result.mode === "survival"
                  ? currentRulesetResults().filter(
                      (entry) =>
                        entry.mode !== "daily" &&
                        (entry.difficulty ?? "normal") === result.summary.difficulty,
                    )
                  : [],
              back: screen,
            })
          }
        />
      );
    }
    case "analysis":
      return (
        <AnalysisScreen
          analysis={screen.analysis}
          recentHistory={screen.history}
          progress={progress}
          initialDifficulty={survivalDifficulty}
          onBack={() => setScreen(screen.back)}
          onStart={() => startGame({ type: "survival", difficulty: survivalDifficulty })}
        />
      );
  }
}

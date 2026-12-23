import { useEffect, useRef, useState } from "react";
import type { Attribute, BlockKind, GameEvent } from "@type-burst/game-core";
import { GameController, type AnySnapshot, type GameMode, type GameResult } from "../game/GameController";
import { SoundEngine } from "../audio/SoundEngine";
import { useFitToViewport } from "../hooks/useFitToViewport";
import {
  createFocusProgress,
  focusChallenge,
  type FocusProgress,
} from "../focusContract";
import { bandDuration, trackBehaviorEvent } from "../behaviorTelemetry";
import type { GameFeature, TelemetryPropertiesMap } from "../telemetryContract";
import { prismTargetOf, readingOf } from "../render/BoardRenderer";
import { fingerForKey, keyCapLabel } from "../game/fingerGuide";
import "./GameScreen.css";

interface Props {
  mode: GameMode;
  sound: SoundEngine;
  reducedMotion: boolean;
  highContrast: boolean;
  fontScale: number;
  showFurigana: boolean;
  /** 現行 survival-v2 の同難易度ベスト。ペース表示ではなく差分目標にだけ使う。 */
  survivalBestScore: number;
  tutorialCompletionStartsGame: boolean;
  onTutorialComplete: () => void;
  /**
   * 初回チュートリアルの「スキップ」。渡された場合は終了確認を挟まず、
   * そのまま最初のゲームへ進める。以前はスキップが終了確認→タイトル戻りに
   * なっており、「説明はいいから遊びたい」初回ユーザーを離脱させていた。
   */
  onTutorialSkip?: () => void;
  onFinish: (result: GameResult) => void;
  onQuit: () => void;
}

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * キー単位ではなく、意味のある節目だけをHUDへ知らせる。Canvasの大きな文字と
 * 同じ文言を連打せず、スクリーンリーダーにも「次の判断」を渡すための短い要約。
 */
function gameEventCue(event: GameEvent): string | null {
  switch (event.type) {
    case "burstTierChanged":
      return event.tier === "max"
        ? "TYPE BURST 5段ぶん たまった"
        : event.tier === "power"
          ? "TYPE BURST 4段ぶん たまった"
          : event.tier === "ready"
            ? "TYPE BURST が使える。Enterで発動"
            : null;
    case "burstFired":
      return `TYPE BURST 発動。${event.rows}段を消した`;
    case "chainFinished":
      return event.depth >= 2 ? `${event.depth}れんさ!` : null;
    case "clutchClear":
      return `ギリギリ脱出! ${event.depth}れんさで危機を切り抜けた`;
    case "feverStarted":
      return "フィーバー開始。れんさをつなげよう";
    case "feverEnded":
      return "フィーバー終了";
    case "dangerChanged":
      return event.danger ? "危険! 次の段が落ちる前に盤面を減らそう" : "危険から脱出";
    case "garbageSent":
      return `じゃまブロックを${event.count}個送った`;
    case "garbageCancelled":
      return `じゃまブロックを${event.count}個打ち消した`;
    case "garbageLanded":
      return `じゃまブロックが${event.count}個落ちてきた`;
    case "selectionCancelled":
      return "選び直し";
    case "allClear":
      return `全消し! +${event.bonus.toLocaleString("en-US")}`;
    case "levelUp":
      return `レベル ${event.level}`;
    default:
      return null;
  }
}

export function GameScreen({
  mode,
  sound,
  reducedMotion,
  highContrast,
  fontScale,
  showFurigana,
  survivalBestScore,
  tutorialCompletionStartsGame,
  onTutorialComplete,
  onTutorialSkip,
  onFinish,
  onQuit,
}: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cpuCanvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<GameController | null>(null);
  const tutorialNextRef = useRef<HTMLButtonElement>(null);
  const pauseResumeRef = useRef<HTMLButtonElement>(null);
  const quitCancelRef = useRef<HTMLButtonElement>(null);
  const gameOverlayRef = useRef<HTMLDivElement>(null);
  const tutorialFocusKeyRef = useRef<string | null>(null);
  const latestSnapshotRef = useRef<AnySnapshot | null>(null);
  const snapshotPublishedAtRef = useRef<number | null>(null);
  const snapshotPublishTimerRef = useRef<number | null>(null);
  const [snapshot, setSnapshot] = useState<AnySnapshot | null>(null);
  const [imeWarning, setImeWarning] = useState(false);
  const [eventCue, setEventCue] = useState("");
  const [paused, setPaused] = useState(false);
  const [quitRequested, setQuitRequested] = useState(false);
  const [focusProgress, setFocusProgress] = useState<FocusProgress | null>(() =>
    mode.type === "survival"
      ? createFocusProgress(mode.focusGoal ?? "perfect-streak")
      : null,
  );
  const focusAchievedRef = useRef(0);
  const cueTimerRef = useRef<number | null>(null);
  const featureUsedRef = useRef<Set<string>>(new Set());
  const gameExitTrackedRef = useRef(false);
  const naturalFinishRef = useRef(false);
  // HUD内の数値・通知・候補表示では縮尺を変えず、ウィンドウサイズが変わった時だけ
  // 盤面を合わせ直す。プレイ中の微細な拡大縮小を入力ノイズにしないため。
  const { ref, style } = useFitToViewport<HTMLDivElement>({
    // チュートリアルは初回snapshotで説明バナーが追加されるため、そこだけ完成後の
    // 高さを追う。通常プレイはHUD変化で縮尺を動かさない。
    observeContent: mode.type === "tutorial" && snapshot === null,
  });

  const announceCue = (message: string): void => {
    setEventCue(message);
    if (cueTimerRef.current !== null) window.clearTimeout(cueTimerRef.current);
    cueTimerRef.current = window.setTimeout(() => {
      setEventCue("");
      cueTimerRef.current = null;
    }, 2600);
  };

  // Canvas描画は毎フレーム続ける一方、React HUDは最大でも約10fpsにまとめる。
  // 入力中の最新スナップショットはrefへ保持し、遅延通知が古い状態を公開しない。
  const publishSnapshot = (nextSnapshot: AnySnapshot): void => {
    latestSnapshotRef.current = nextSnapshot;
    const now = performance.now();
    const publishedAt = snapshotPublishedAtRef.current;
    if (publishedAt === null || now - publishedAt >= 100) {
      snapshotPublishedAtRef.current = now;
      setSnapshot(nextSnapshot);
      return;
    }
    if (snapshotPublishTimerRef.current !== null) return;
    snapshotPublishTimerRef.current = window.setTimeout(() => {
      snapshotPublishTimerRef.current = null;
      const latest = latestSnapshotRef.current;
      if (!latest) return;
      snapshotPublishedAtRef.current = performance.now();
      setSnapshot(latest);
    }, Math.max(0, 100 - (now - publishedAt)));
  };

  const requestQuit = (): void => {
    // 終了演出から結果画面へ移る短い待機中に「やめる」を受けると、
    // natural finish と confirmed quit が同時に記録され得る。自然終了を優先する。
    if (naturalFinishRef.current) return;
    // 確認中に盤面やタイマーが進まないよう、終了確認へ入る時点で止める。
    controllerRef.current?.pause();
    setQuitRequested(true);
  };

  const cancelQuit = (): void => {
    setQuitRequested(false);
    controllerRef.current?.resume();
  };

  const confirmQuit = (): void => {
    if (naturalFinishRef.current) {
      setQuitRequested(false);
      return;
    }
    if (!gameExitTrackedRef.current) {
      gameExitTrackedRef.current = true;
      const current = latestSnapshotRef.current ?? snapshot;
      const properties: TelemetryPropertiesMap["game_exit"] = {
        mode: mode.type,
        reason: "confirmed_quit",
        elapsedBand: bandDuration(current?.elapsedMs ?? 0),
      };
      if (mode.type === "survival" || mode.type === "duel") {
        properties.difficulty = mode.difficulty;
      } else if (mode.type === "daily") {
        properties.difficulty = "normal";
      }
      trackBehaviorEvent("game_exit", properties);
    }
    controllerRef.current?.dispose();
    onQuit();
  };

  const resumeGame = (): void => {
    controllerRef.current?.resume();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new GameController({
      canvas,
      cpuCanvas: cpuCanvasRef.current,
      mode,
      sound,
      reducedMotion,
      highContrast,
      fontScale,
      showFurigana,
      onSnapshot: publishSnapshot,
      onPlayerEvent: (event) => {
        if (event.type === "survivalFinished" || event.type === "duelFinished") {
          naturalFinishRef.current = true;
        }
        if (mode.type !== "tutorial") {
          let feature: GameFeature | null = null;
          switch (event.type) {
            case "burstFired":
              feature = "burst";
              break;
            case "blocksCleared":
              if (event.cause === "bomb" || event.cause === "prism") feature = event.cause;
              else if (event.chain >= 2) feature = "chain";
              break;
            case "feverStarted":
              feature = "fever";
              break;
            case "clutchClear":
              feature = "clutch";
              break;
            default:
              break;
          }
          if (feature && !featureUsedRef.current.has(feature)) {
            featureUsedRef.current.add(feature);
            trackBehaviorEvent("feature_used", { mode: mode.type, feature });
          }
        }
        const message = gameEventCue(event);
        if (message) announceCue(message);
      },
      onFocusProgress: (progress) => {
        setFocusProgress(progress);
        const challenge = focusChallenge(progress);
        if (challenge.level > focusAchievedRef.current) {
          focusAchievedRef.current = challenge.level;
          announceCue(`${challenge.medal}獲得！ ${challenge.level === 3 ? "3段階すべて達成" : challenge.next}`);
        }
      },
      onPauseChange: setPaused,
      onQuitRequest: requestQuit,
      onFinish,
      onImeDetected: () => setImeWarning(true),
    });
    controllerRef.current = controller;
    controller.start();
    return () => {
      controllerRef.current = null;
      controller.dispose();
      if (cueTimerRef.current !== null) window.clearTimeout(cueTimerRef.current);
      if (snapshotPublishTimerRef.current !== null) {
        window.clearTimeout(snapshotPublishTimerRef.current);
        snapshotPublishTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 新デザインの明るい地色を画面全体(縮小時の余白を含む)に敷く
  useEffect(() => {
    document.body.classList.add("stage-light");
    return () => document.body.classList.remove("stage-light");
  }, []);

  useEffect(() => {
    if (!imeWarning) return;
    const timer = window.setTimeout(() => setImeWarning(false), 4000);
    return () => window.clearTimeout(timer);
  }, [imeWarning]);

  const tutorialStepIndex = snapshot?.mode === "tutorial" ? snapshot.stepIndex : null;
  const tutorialStepComplete = snapshot?.mode === "tutorial" ? snapshot.stepComplete : null;

  useEffect(() => {
    if (!paused || quitRequested) return;
    const frame = window.requestAnimationFrame(() => pauseResumeRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [paused, quitRequested]);

  useEffect(() => {
    if (!quitRequested) return;
    const frame = window.requestAnimationFrame(() => quitCancelRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [quitRequested]);

  useEffect(() => {
    if (!paused && !quitRequested) return;
    const handleOverlayKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && quitRequested) {
        event.preventDefault();
        event.stopPropagation();
        cancelQuit();
        return;
      }
      if (event.key !== "Tab") return;
      const root = gameOverlayRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleOverlayKeyDown, true);
    return () => document.removeEventListener("keydown", handleOverlayKeyDown, true);
  }, [paused, quitRequested]);

  useEffect(() => {
    const tutorialSnapshot = snapshot?.mode === "tutorial" ? snapshot : null;
    if (!tutorialSnapshot) return;
    const focusKey = `${tutorialSnapshot.stepIndex}`;
    if (!tutorialSnapshot.stepComplete) {
      tutorialFocusKeyRef.current = null;
      return;
    }
    if (tutorialFocusKeyRef.current === focusKey || paused || quitRequested) return;
    tutorialFocusKeyRef.current = focusKey;
    const frame = window.requestAnimationFrame(() => tutorialNextRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [snapshot?.mode, tutorialStepIndex, tutorialStepComplete, paused, quitRequested]);

  const player = snapshot?.player ?? null;
  const gaugePercent = Math.round((player?.gauge ?? 0) * 100);
  const burstCharge = Math.max(0, Math.min(150, player?.burstCharge ?? 0));
  // GameControllerの通常サバイバル契約では常に有効。snapshotを待たず最初の描画から
  // 最大レイアウトを予約し、開始直後のBURST欄の伸長を防ぐ。
  const overdrive = mode.type === "survival";
  const burstTier = player?.burstTier ?? "charging";
  const burstRows = burstTier === "max" ? 5 : burstTier === "power" ? 4 : 3;
  const burstUsable = overdrive ? burstTier !== "charging" : Boolean(player?.burstReady);
  const currentScore = player?.score ?? 0;
  // 勝負リンク(D-123)では、自己ベストの代わりに相手の記録を目標として見せる
  const challengeRef = mode.type === "survival" ? mode.challenge : undefined;
  const bestScore = Math.max(0, challengeRef ? challengeRef.targetScore : survivalBestScore);
  const bestProgress = bestScore > 0 ? Math.min(100, (currentScore / bestScore) * 100) : 0;
  const feverTarget = player?.feverTriggerChainDepth ?? 6;
  const feverSeconds = Math.ceil((player?.feverMsLeft ?? 0) / 1000);
  const feverDurationMs = Math.max(1, player?.feverDurationMs ?? 1);
  const feverWarning = Boolean(player?.feverActive && feverSeconds <= 3);
  const candidateCount = player?.candidateBlockIds.length ?? 0;
  const challenge = focusProgress ? focusChallenge(focusProgress) : null;
  const riseSeconds = Math.max(0, (player?.riseMsLeft ?? 0) / 1000);
  const targetText = player?.targetDisplayText ?? null;
  const targetReading = targetText ? readingOf(targetText) : null;
  const nextKey = targetText ? (player?.remainingRomaji[0] ?? null) : null;
  const nextFinger = nextKey ? fingerForKey(nextKey) : null;
  const timeMs =
    mode.type === "daily" && snapshot?.mode === "survival" && snapshot.timeLimitMs
      ? Math.max(0, snapshot.timeLimitMs - snapshot.elapsedMs)
      : snapshot?.elapsedMs ?? 0;
  // 盤面にある特殊ブロックだけを、左の列で説明する(D-119)
  const specialKinds = SPECIAL_ORDER.filter((kind) => player?.blocks.some((b) => b.kind === kind));
  const prismTarget = specialKinds.includes("prism") && player ? prismTargetOf(player.blocks) : null;
  const levelText = snapshot?.mode === "survival" && mode.type !== "daily" ? String(snapshot.level) : "―";

  return (
    <div className="screen game gf">
      {imeWarning && (
        <div className="ime-banner gf-ime" role="alert">
          日本語入力がONのようです。半角英数に切り替えてください。
        </div>
      )}
      {/* 固定幅の中身だけを縮める。外側は画面幅のまま中央に置くので、縮んでも左右にずれない */}
      <div ref={ref} style={style} className="gf-frame">
      <header className="gf-head">
        <img src="/icon-512.png" alt="TYPE BURST" width={36} height={36} className="gf-logo" />
        <span className="gf-diff">{difficultyLabel(mode)}</span>
        <span className="gf-mode">{modeLabel(mode)}</span>
        <span className="gf-spacer" />
        <span className="gf-keyhint">
          {snapshot?.mode === "tutorial" ? (
            <>
              <span>次へ</span>
              <kbd>Enter</kbd>
              <span>終了</span>
              <kbd>Esc</kbd>
            </>
          ) : (
            <>
              <span>選び直す</span>
              <kbd>Esc</kbd>
              <span>TYPE BURST</span>
              <kbd>Enter</kbd>
            </>
          )}
        </span>
        <button
          className="btn-pause gf-headbtn"
          type="button"
          aria-pressed={paused}
          onClick={paused ? resumeGame : () => controllerRef.current?.pause()}
        >
          {paused ? "再開" : "一時停止"}
        </button>
        <button className="btn-quit gf-headbtn" type="button" onClick={requestQuit}>
          やめる
        </button>
      </header>

      {snapshot?.mode === "tutorial" && (
        <div className="tutorial-banner gf-tutorial">
          <div className="tutorial-banner-head">
            <span className="tutorial-step-counter">
              {snapshot.stepIndex + 1} / {snapshot.totalSteps}
            </span>
            <span className="tutorial-step-title">{snapshot.stepTitle}</span>
          </div>
          <p className="tutorial-step-instruction">{snapshot.stepInstruction}</p>
          <div className="tutorial-banner-actions">
            {!(snapshot.isLastStep && snapshot.stepComplete) && (
              <button
                className="btn-secondary tutorial-skip"
                onClick={onTutorialSkip ?? requestQuit}
              >
                {onTutorialSkip ? "スキップして初級へ" : "スキップ"}
              </button>
            )}
            <button
              ref={tutorialNextRef}
              className="btn-primary tutorial-next"
              disabled={!snapshot.stepComplete}
              onClick={() => {
                if (snapshot.isLastStep) {
                  onTutorialComplete();
                } else {
                  controllerRef.current?.advanceTutorialStep();
                }
              }}
            >
              <span>
                {snapshot.isLastStep
                  ? tutorialCompletionStartsGame
                    ? "初級サバイバルへ"
                    : "タイトルへ戻る"
                  : "次へ →"}
              </span>
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>
      )}

      <div className="game-layout gf-layout">
        <section className="gf-tower" aria-label="成績">
          <div className="gf-score">
            <span className="gf-score-label">スコア</span>
            <span className="gf-score-value">{currentScore.toLocaleString("en-US")}</span>
            {mode.type === "survival" && (
              <span className="gf-best" aria-label={challengeRef ? "目標スコアへの進捗" : "自己ベストへの進捗"}>
                <span>
                  {challengeRef
                    ? bestScore > 0
                      ? currentScore > bestScore
                        ? "目標を超えた!"
                        : `目標まで あと ${(bestScore - currentScore + 1).toLocaleString("en-US")}`
                      : "同じ盤面で勝負中"
                    : bestScore > 0
                      ? currentScore >= bestScore
                        ? currentScore > bestScore ? "自己ベスト更新中!" : "あと1点で自己ベスト更新"
                        : `自己ベストまで あと ${(bestScore - currentScore).toLocaleString("en-US")}`
                      : "まずは自己ベストを作ろう"}
                </span>
                <span className="gf-best-track" aria-hidden="true">
                  <span style={{ width: `${bestProgress}%` }} />
                </span>
              </span>
            )}
          </div>
          <div className="gf-stat">
            <span className="gf-lab">{mode.type === "daily" ? "残り時間" : "時間"}</span>
            <span className="gf-num">{formatTime(timeMs)}</span>
          </div>
          <div className="gf-stat">
            <span className="gf-lab">れんさ</span>
            <span>
              <span className={`gf-num${player && player.currentChain > 0 ? " gf-num-live" : ""}`}>
                {player?.currentChain ?? 0}
              </span>
              <span className="gf-lab gf-after">最大 {player?.maxChain ?? 0}</span>
            </span>
          </div>
          <div className="gf-stat">
            <span className="gf-lab">打つ速さ</span>
            <span>
              <span className="gf-num">{Math.round(player?.kpm ?? 0)}</span>
              <span className="gf-lab gf-after">打/分</span>
            </span>
          </div>
          <div className="gf-stat">
            <span className="gf-lab">正確さ</span>
            <span>
              <span className="gf-num">{((player?.accuracy ?? 1) * 100).toFixed(1)}</span>
              <span className="gf-lab gf-after">%</span>
            </span>
          </div>
          <div className="gf-stat">
            <span className="gf-lab">レベル</span>
            <span className="gf-num">{levelText}</span>
          </div>
          <div
            className={`gf-stat gf-streak badge-reserved${
              player && player.perfectStreak >= 2 ? "" : " badge-hidden"
            }`}
          >
            <span className="gf-lab">ノーミス連続</span>
            <span className="gf-num">{player?.perfectStreak ?? 0}</span>
          </div>

          {specialKinds.length > 0 && (
            <section className="gf-specials" aria-label="盤面にある特殊ブロック">
              <span className="gf-lab">盤面の特殊ブロック</span>
              <ul>
                {specialKinds.map((kind) => (
                  <li key={kind}>
                    <span className={`gf-sb gf-sb-${kind}`} aria-hidden="true" />
                    <span className="gf-sb-text">
                      <b>{SPECIAL_INFO[kind].name}</b>
                      <span>
                        {kind === "prism" && prismTarget ? (
                          <>
                            打つと
                            <span className={`gf-sb-color gf-attr-${prismTarget}`}>{ATTRIBUTE_NAME[prismTarget]}</span>
                            を全部消す
                          </>
                        ) : (
                          SPECIAL_INFO[kind].effect
                        )}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {focusProgress && challenge && (
            <section
              className={`gf-goal${focusProgress.achieved ? " gf-goal-achieved" : ""}`}
              aria-label={`次のめあて ${challenge.medal}。${challenge.text}`}
              data-medal={challenge.level}
            >
              <div className="gf-goal-head">
                <span className="gf-lab">次のめあて</span>
                <span className="gf-pips" aria-hidden="true">
                  {[1, 2, 3].map((level) => (
                    <span key={level} className={challenge.level >= level ? "gf-pip-on" : "gf-pip"} />
                  ))}
                </span>
              </div>
              <p className="gf-goal-text">{challenge.text}</p>
              <span className="gf-goal-track" aria-hidden="true">
                <span style={{ width: `${Math.round(challenge.ratio * 100)}%` }} />
              </span>
              <span className="gf-lab gf-goal-next">{challenge.next}</span>
            </section>
          )}
        </section>

        <div className="gf-board">
          <canvas
            ref={canvasRef}
            className="board-canvas"
            tabIndex={-1}
            onPointerDown={(event) => {
              // HUDボタンをTab操作した後でも、盤面をクリックすれば即座にゲーム入力へ戻れる。
              // tabIndex=-1なので通常のTab順序には盤面を増やさない。
              event.currentTarget.focus();
            }}
          />
        </div>

        <section className="gf-desk" aria-label="入力">
          <div className="gf-input" style={{ minHeight: `${Math.round(250 + Math.max(0, fontScale - 1) * 250)}px` }}>
            <span className="gf-lab gf-lab-dark">いま打っている言葉</span>
            {targetText ? (
              <>
                <span className="gf-reading">{targetReading ?? " "}</span>
                <span className="gf-word">{targetText}</span>
                <span className="gf-romaji">
                  <span className="gf-typed">{player?.typedRomaji.toUpperCase()}</span>
                  <span className="gf-next">{(player?.remainingRomaji[0] ?? "").toUpperCase()}</span>
                  <span className="gf-rest">{(player?.remainingRomaji.slice(1) ?? "").toUpperCase()}</span>
                </span>
              </>
            ) : player && player.typedRomaji.length > 0 ? (
              <>
                <span className="gf-reading"> </span>
                <span className="gf-word gf-word-hint">候補 {candidateCount}件・入力は保持中</span>
                <span className="gf-romaji">
                  <span className="gf-typed">{player.typedRomaji.toUpperCase()}</span>
                </span>
              </>
            ) : (
              <>
                <span className="gf-reading"> </span>
                <span className="gf-word gf-word-hint">消したいブロックの言葉を、ローマ字で打つ</span>
              </>
            )}
            <span className="gf-nextkey">
              <span className={`gf-keycap${nextKey ? "" : " gf-keycap-empty"}`} aria-hidden="true">
                {nextKey ? keyCapLabel(nextKey) : "―"}
              </span>
              <span>
                <span className="gf-lab gf-lab-dark">次のキー</span>
                <span className="gf-finger">{nextFinger ?? (nextKey ? "" : "ブロックを選ぶと表示")}</span>
              </span>
            </span>
          </div>

          <div
            className={`gf-card gf-burst${burstUsable ? " gf-burst-ready" : ""} burst-tier-${burstTier}`}
            aria-label={
              overdrive
                ? `TYPE BURSTのたまり具合 ${Math.round(burstCharge)} / 150`
                : `TYPE BURSTのたまり具合 ${gaugePercent}%`
            }
          >
            <div className="gf-card-head">
              <span className="gf-card-title">TYPE BURST</span>
              <span className="gf-lab">
                {overdrive
                  ? burstUsable
                    ? `いま使うと ${burstRows}段`
                    : `100まで あと ${Math.max(0, Math.ceil(100 - burstCharge))}`
                  : burstUsable
                    ? "使える"
                    : `${gaugePercent}%`}
              </span>
            </div>
            <div className="gf-gauge" aria-hidden="true">
              <span
                className="gf-gauge-fill"
                style={{ width: `${overdrive ? (burstCharge / 150) * 100 : gaugePercent}%` }}
              />
              {overdrive && (
                <>
                  <i style={{ left: "66.667%" }} />
                  <i style={{ left: "83.333%" }} />
                </>
              )}
            </div>
            <p className="gf-card-note">
              {overdrive
                ? burstTier === "max"
                  ? "Enter で下の5段をまとめて吹き飛ばす。"
                  : burstTier === "power"
                    ? "Enter で下の4段を吹き飛ばす。150までためると5段。"
                    : burstTier === "ready"
                      ? "Enter で下の3段を吹き飛ばす。125までためると4段。"
                      : "たまったら Enter で、下の3〜5段をまとめて吹き飛ばす。"
                : burstUsable
                  ? "Enter で下の段をまとめて吹き飛ばす。"
                  : "たまったら Enter で、下の段をまとめて吹き飛ばす。"}
            </p>
          </div>

          {mode.type === "daily" ? (
            <div className="gf-card">
              <div className="gf-card-head">
                <span className="gf-card-title">今日のチャレンジのきまり</span>
              </div>
              <p className="gf-card-note">全部消すと、すぐに次の盤面が出る。ボム・プリズム・TYPE BURSTも使える。</p>
            </div>
          ) : mode.type !== "tutorial" && (
            <div className={`gf-card${player?.riseWarningActive ? " gf-rise-warning" : ""}`}>
              <div className="gf-card-head">
                <span className="gf-card-title">次の段が落ちるまで</span>
                <span>
                  <span className="gf-num gf-num-small">{riseSeconds.toFixed(1)}</span>
                  <span className="gf-lab gf-after">秒</span>
                </span>
              </div>
              <div className="gf-bar" aria-hidden="true">
                <span style={{ width: `${Math.round((player?.risePressure ?? 0) * 100)}%` }} />
              </div>
            </div>
          )}

          <div
            className={`gf-card gf-fever${player?.feverActive ? " gf-fever-on" : ""}${feverWarning ? " gf-fever-warning" : ""}`}
            aria-label={
              player?.feverActive
                ? `フィーバー中。得点${player.feverScoreMultiplier}倍。残り${feverSeconds}秒`
                : `フィーバーは${feverTarget}れんさで始まる`
            }
          >
            <div className="gf-card-head">
              <span className="gf-card-title">フィーバー</span>
              <span className="gf-lab">
                {player?.feverActive
                  ? `得点×${player.feverScoreMultiplier}・${feverWarning ? "急いで!" : "残り"} ${feverSeconds}秒`
                  : `${feverTarget}れんさで始まる`}
              </span>
            </div>
            {player?.feverActive && (
              <div className="gf-bar gf-bar-fever" aria-hidden="true">
                <span style={{ width: `${Math.min(100, (player.feverMsLeft / feverDurationMs) * 100)}%` }} />
              </div>
            )}
          </div>

          {mode.type === "duel" && (
            <div className="gf-card gf-cpu">
              <div className="gf-card-head">
                <span className="gf-card-title">CPU</span>
                <span
                  className={`gf-lab cpu-incoming badge-reserved${
                    snapshot?.mode === "duel" && snapshot.cpu.incomingGarbage > 0 ? "" : " badge-hidden"
                  }`}
                >
                  じゃま ▼{snapshot?.mode === "duel" ? snapshot.cpu.incomingGarbage : 0}
                </span>
                <span className="gf-num gf-num-small">
                  {snapshot?.mode === "duel" ? snapshot.cpu.score.toLocaleString("en-US") : 0}
                </span>
              </div>
              <canvas ref={cpuCanvasRef} className="cpu-canvas" />
            </div>
          )}
          {mode.type === "duel" && (
            <div
              className={`gf-alert gf-alert-red badge-reserved${
                snapshot?.mode === "duel" && player && player.incomingGarbage > 0 ? "" : " badge-hidden"
              }`}
            >
              じゃまブロックが来る ▼{snapshot?.mode === "duel" && player ? player.incomingGarbage : 0}
            </div>
          )}

          <div
            className={`gf-alert gf-alert-red gf-danger badge-reserved${player?.danger ? "" : " badge-hidden"}`}
            role="status"
            // 秒数は毎フレーム変わるため、音とイベント通知をまとめた下の
            // game-event-cueだけを読み上げ対象にする。
            aria-live="off"
            aria-atomic="true"
            aria-label={player?.danger ? `危険。次の段まで${riseSeconds.toFixed(1)}秒` : undefined}
          >
            <strong>危険!</strong>
            <span>次の段まで {riseSeconds.toFixed(1)}秒</span>
          </div>

          <div
            className={`game-event-cue gf-cue${eventCue ? "" : " game-event-cue-empty"}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {eventCue}
          </div>
        </section>
      </div>
      </div>

      {paused && !quitRequested && (
        <div ref={gameOverlayRef} className="game-overlay-backdrop">
          <section
            className="game-overlay-panel game-paused-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-paused-title"
          >
            <p className="game-overlay-kicker">一時停止</p>
            <h2 id="game-paused-title">一時停止中</h2>
            <p>盤面・時間・スコアは止まっています。準備ができたら続けてください。</p>
            <div className="game-overlay-actions">
              <button ref={pauseResumeRef} className="btn-primary" type="button" onClick={resumeGame}>
                続ける
              </button>
              <button className="btn-secondary" type="button" onClick={requestQuit}>
                タイトルへ戻る
              </button>
            </div>
          </section>
        </div>
      )}

      {quitRequested && (
        <div ref={gameOverlayRef} className="game-overlay-backdrop">
          <section
            className="game-overlay-panel game-quit-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-quit-title"
          >
            <p className="game-overlay-kicker">確認</p>
            <h2 id="game-quit-title">ゲームを終了しますか?</h2>
            <p>このプレイの途中経過は結果として保存されません。</p>
            <div className="game-overlay-actions">
              <button ref={quitCancelRef} className="btn-primary" type="button" onClick={cancelQuit}>
                続ける
              </button>
              <button className="btn-secondary" type="button" onClick={confirmQuit}>
                タイトルへ
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

const SURVIVAL_LABELS: Record<string, string> = { easy: "初級", normal: "中級", hard: "上級", god: "神級" };
const CPU_LABELS: Record<string, string> = { easy: "CPU 弱い", normal: "CPU ふつう", hard: "CPU 強い" };

type SpecialKind = Exclude<BlockKind, "normal">;
const SPECIAL_ORDER: readonly SpecialKind[] = ["bomb", "prism", "garbage"];
const SPECIAL_INFO: Record<SpecialKind, { name: string; effect: string }> = {
  bomb: { name: "ボム", effect: "打つと、まわり9マスをまとめて消す" },
  prism: { name: "プリズム", effect: "打つと、いちばん多い色を全部消す" },
  garbage: { name: "じゃま", effect: "となりで消すと一緒にくずれる。打っても消せる" },
};
const ATTRIBUTE_NAME: Record<Attribute, string> = { fire: "赤", water: "青", wind: "緑", light: "黄" };

function difficultyLabel(mode: GameMode): string {
  switch (mode.type) {
    case "survival":
      return SURVIVAL_LABELS[mode.difficulty] ?? mode.difficulty;
    case "duel":
      return CPU_LABELS[mode.difficulty] ?? "CPU";
    case "daily":
      return "今日";
    default:
      return "練習";
  }
}

function modeLabel(mode: GameMode): string {
  switch (mode.type) {
    case "survival":
      return mode.challenge ? "勝負リンク" : "サバイバル";
    case "duel":
      return "CPU対戦";
    case "daily":
      return "今日のチャレンジ";
    default:
      return "はじめての練習";
  }
}

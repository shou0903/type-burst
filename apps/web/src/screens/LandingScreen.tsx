import { useEffect, useMemo, useState } from "react";
import type { CpuDifficulty, SurvivalDifficulty } from "@type-burst/game-core";
import { titleProgressForScore, type LifetimeProgress } from "@type-burst/progression";
import type { GameMode } from "../game/GameController";
import {
  bestScore,
  getStoredResultRuleset,
  loadDuelRecord,
  SURVIVAL_RULESET,
  type FontScale,
  type Settings,
  type StoredResult,
} from "../storage";
import {
  DAILY_RANKED_ATTEMPTS,
  dailyAttempts,
  dailyChallengeId,
  isDailyRankedAttempt,
  type DailyProgress,
} from "../daily";
import { DailyChallengeCard } from "../components/DailyChallengeCard";
import { DataTransferSection } from "../components/DataTransferSection";
import { AdSlots } from "../components/AdSlots";
import { AttractBoard } from "../components/AttractBoard";
import { RomajiTicker } from "../components/RomajiTicker";
import { GrowthDeck, RankingTower, TutorialDeck } from "../components/HomeDecks";
import { RankingRecoveryNotice } from "../components/RankingRecoveryNotice";
import { FEED_RENDERER_OPTIONS } from "../render/BoardRenderer";
import {
  parseDailyEntryIntent,
  regularModeUrl,
  type DailyEntryIntent,
} from "../landingIntent";
import {
  ChallengeNotFoundError,
  challengerName,
  fetchChallenge,
  toChallengeRef,
  type ChallengeBoard,
} from "../challenge";
import { parseChallengeParam, withoutChallengeParam } from "../../challengeContract";
import {
  DEFAULT_FOCUS_GOAL,
  FOCUS_GOALS,
  type FocusGoalId,
} from "../focusContract";
import "./LandingScreen.css";

const FONT_SCALE_LABELS: Array<{ value: FontScale; label: string }> = [
  { value: 1, label: "標準" },
  { value: 1.15, label: "大" },
  { value: 1.3, label: "特大" },
];

interface Props {
  settings: Settings;
  results: StoredResult[];
  progress: LifetimeProgress;
  dailyProgress: DailyProgress;
  firstRun: boolean;
  initialDifficulty?: SurvivalDifficulty;
  onUpdateSettings: (patch: Partial<Settings>) => void;
  onStart: (mode: GameMode) => void | Promise<void>;
  /** 通常サバイバル開始時だけ、今回の目標をゲームへ渡す。 */
  onStartWithFocus?: (mode: GameMode, goal: FocusGoalId) => void;
  onShowRanking: (difficulty: SurvivalDifficulty) => void;
  onShowGrowth: (difficulty: SurvivalDifficulty) => void;
}

const DIFFICULTY_LABELS: Record<CpuDifficulty, string> = {
  easy: "弱い",
  normal: "ふつう",
  hard: "強い",
};

/** サバイバル難易度の表示名と一言の説明 */
const SURVIVAL_TIERS: Array<{
  id: SurvivalDifficulty;
  label: string;
  hint: string;
}> = [
  { id: "easy", label: "初級", hint: "単語だけ。はじめての人へ" },
  { id: "normal", label: "中級", hint: "短文中心。標準の手応え" },
  { id: "hard", label: "上級", hint: "標準文中心。慣れた人へ" },
  { id: "god", label: "神級", hint: "長文のみ。容赦なし" },
];

const CPU_ORDER: CpuDifficulty[] = ["easy", "normal", "hard"];

/** 勝負リンク(D-123)で開いたときの読み込み状態 */
type ChallengeEntry =
  | { status: "loading"; id: string }
  | { status: "ready"; board: ChallengeBoard }
  | { status: "missing" }
  | { status: "error"; id: string };

/**
 * 記事から来た人には、本文で案内した難易度を最初から選択して見せる。
 * 音声の有効化と誤操作防止のため、ゲーム開始自体は必ず本人のクリックに任せる。
 */
function guideSurvivalDifficulty(): SurvivalDifficulty | null {
  const params = new URLSearchParams(window.location.search);
  if (params.get("mode") !== "survival") return null;

  const difficulty = params.get("difficulty");
  return difficulty === "easy" || difficulty === "normal" || difficulty === "hard" || difficulty === "god"
    ? difficulty
    : null;
}

export function LandingScreen({
  settings,
  results,
  progress,
  dailyProgress,
  firstRun,
  initialDifficulty = "normal",
  onUpdateSettings,
  onStart,
  onStartWithFocus,
  onShowRanking,
  onShowGrowth,
}: Props): JSX.Element {
  const [guideDifficulty] = useState<SurvivalDifficulty | null>(guideSurvivalDifficulty);
  const [dailyEntry, setDailyEntry] = useState<DailyEntryIntent>(() =>
    parseDailyEntryIntent(window.location.search),
  );
  const [challengeEntry, setChallengeEntry] = useState<ChallengeEntry | null>(() => {
    const id = parseChallengeParam(window.location.search);
    return id ? { status: "loading", id } : null;
  });
  const [difficulty, setDifficulty] = useState<CpuDifficulty>("normal");
  // 記事のCTAで難易度を明示して来た人は、その約束どおり選択済みの
  // サバイバルへ案内する。一般の初回訪問だけをチュートリアルへ送る。
  const onboardingActive =
    firstRun && guideDifficulty === null && dailyEntry === null && challengeEntry === null;
  const challengeReady = challengeEntry?.status === "ready" ? challengeEntry.board : null;
  const [survivalDifficulty, setSurvivalDifficulty] = useState<SurvivalDifficulty>(
    () => guideDifficulty ?? (firstRun ? "easy" : initialDifficulty),
  );
  const [howtoOpen, setHowtoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dailyStarting, setDailyStarting] = useState(false);
  // デフォルトを一つ選んだ状態にして、キーボードのEnterでも迷わず始められる。
  // 3択は開始前に常に見えており、選び直した内容だけを通常サバイバルへ渡す。
  const [focusGoal, setFocusGoal] = useState<FocusGoalId>(DEFAULT_FOCUS_GOAL);
  const survivalResults = useMemo(
    () => results.filter((entry) => getStoredResultRuleset(entry) === SURVIVAL_RULESET),
    [results],
  );
  const best = bestScore(survivalResults, survivalDifficulty);
  const record = loadDuelRecord();
  const titleProgress = useMemo(() => titleProgressForScore(progress.totalScore), [progress.totalScore]);
  const activeTier = SURVIVAL_TIERS.find((t) => t.id === survivalDifficulty) ?? SURVIVAL_TIERS[1]!;
  // 右列のランキングは自分でも切り替えられる。左で難易度を選び直したら、それに合わせる
  const [rankDifficulty, setRankDifficulty] = useState<SurvivalDifficulty>(survivalDifficulty);
  useEffect(() => setRankDifficulty(survivalDifficulty), [survivalDifficulty]);
  const todayId = dailyChallengeId();
  const dailyRanked = isDailyRankedAttempt(dailyProgress, todayId);
  const dailyRemaining = Math.max(0, DAILY_RANKED_ATTEMPTS - dailyAttempts(dailyProgress, todayId));

  const challengeLoadingId = challengeEntry?.status === "loading" ? challengeEntry.id : null;
  useEffect(() => {
    if (!challengeLoadingId) return;
    let active = true;
    fetchChallenge(challengeLoadingId)
      .then((board) => {
        if (active) setChallengeEntry({ status: "ready", board });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setChallengeEntry(
          error instanceof ChallengeNotFoundError
            ? { status: "missing" }
            : { status: "error", id: challengeLoadingId },
        );
      });
    return () => {
      active = false;
    };
  }, [challengeLoadingId]);

  const dismissChallengeEntry = (): void => {
    setChallengeEntry(null);
    window.history.replaceState(null, "", withoutChallengeParam(window.location.href));
  };

  const startChallengeEntry = (): void => {
    if (!challengeReady) return;
    // 入口のURLは一度だけ使う。再戦は結果画面の「同じ盤面でもう一戦」から行う。
    window.history.replaceState(null, "", withoutChallengeParam(window.location.href));
    void onStart({
      type: "survival",
      difficulty: challengeReady.challenge.difficulty,
      challenge: toChallengeRef(challengeReady),
    });
  };

  const dismissDailyEntry = (): void => {
    setDailyEntry(null);
    window.history.replaceState(null, "", regularModeUrl(window.location.href));
  };

  const runDailyStart = async (mode: GameMode, clearUrl: boolean): Promise<void> => {
    if (dailyStarting) return;
    if (clearUrl) {
      // URLの入口指定は一度だけ消費する。ゲーム後にタイトルへ戻った時まで
      // 共有専用CTAを復活させず、source自体はsessionStorageの匿名計測に残す。
      window.history.replaceState(null, "", regularModeUrl(window.location.href));
    }
    setDailyStarting(true);
    try {
      await onStart(mode);
    } finally {
      setDailyStarting(false);
    }
  };

  const startDailyEntry = (): Promise<void> => {
    const challengeId = dailyChallengeId();
    return runDailyStart(
      { type: "daily", challengeId, ranked: isDailyRankedAttempt(dailyProgress, challengeId) },
      true,
    );
  };

  const startDailyCard = (mode: GameMode): void | Promise<void> => {
    if (mode.type !== "daily") return onStart(mode);
    return runDailyStart(mode, false);
  };

  const startSelectedSurvival = (): void => {
    const mode: GameMode = { type: "survival", difficulty: survivalDifficulty };
    if (onStartWithFocus) {
      onStartWithFocus(mode, focusGoal);
    } else {
      onStart(mode);
    }
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      // ボタン・チェックボックス等にフォーカスがある場合は、ネイティブの
      // Enter/Space操作を優先する。ここで横取りすると、設定をSpaceで切り替えた
      // だけなのにサバイバルが始まるなど、キーボード操作が破綻する(D-060)。
      const target = e.target;
      if (
        e.defaultPrevented ||
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest("button, input, select, textarea, summary, a[href]") !== null))
      ) {
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (challengeEntry !== null && challengeEntry.status !== "missing") {
          if (challengeEntry.status === "ready") startChallengeEntry();
          else if (challengeEntry.status === "error") setChallengeEntry({ status: "loading", id: challengeEntry.id });
        } else if (dailyEntry !== null) {
          void startDailyEntry();
        } else if (onboardingActive) {
          onStart({ type: "tutorial", intro: true });
        } else {
          startSelectedSurvival();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [challengeEntry, dailyEntry, dailyProgress, dailyStarting, focusGoal, onStart, onStartWithFocus, onboardingActive, survivalDifficulty]);

  useEffect(() => {
    if (guideDifficulty === null && dailyEntry === null && challengeEntry === null) return;
    document.getElementById("play")?.focus({ preventScroll: true });
  }, [challengeEntry, dailyEntry, guideDifficulty]);

  const challengeActive = challengeEntry !== null && challengeEntry.status !== "missing";

  return (
    <div className="screen landing fl">
      <AdSlots />
      {/* ── 上の帯 ─────────────────────────────────────────── */}
      <header className="fl-head">
        <a href="/" className="fl-brand" aria-label="TYPE BURST トップ">
          <img src="/icon-512.png" alt="" width={36} height={36} />
          <span className="fl-wordmark">TYPE BURST</span>
        </a>
        <nav className="fl-nav" aria-label="サイト内メニュー">
          <a href="/" aria-current="page">ゲーム</a>
          <a href="/about.html">遊び方・特徴</a>
          <a href="/guides">練習ガイド</a>
          <a href="/tools">速度測定</a>
        </nav>
        <span className="fl-spacer" />
        <button
          type="button"
          className="fl-title"
          onClick={() => onShowGrowth(survivalDifficulty)}
          title="成長記録を見る"
          aria-label={`称号 ${titleProgress.current.label}。成長記録を見る`}
        >
          <span className="f-lab">称号</span>
          <b>{titleProgress.current.label}</b>
          <span className="fl-title-track" aria-hidden="true">
            <span style={{ width: `${Math.round(titleProgress.progressRatio * 100)}%` }} />
          </span>
          <span className="fl-title-next">
            {titleProgress.next
              ? `次まで ${titleProgress.remainingToNext.toLocaleString("en-US")}`
              : "最高の称号"}
          </span>
        </button>
        <button
          type="button"
          className={`f-btn fl-gear${settingsOpen ? " fl-gear-on" : ""}`}
          onClick={() => setSettingsOpen((open) => !open)}
          aria-expanded={settingsOpen}
          aria-label="設定（効果音・演出・文字サイズ）"
        >
          設定
        </button>
      </header>

      {settingsOpen && (
        <section className="fl-settings f-card" aria-label="設定">
          <div className="fl-settings-group">
            <span className="f-lab">音と表示</span>
            <label className="fl-check">
              <input
                type="checkbox"
                checked={settings.soundOn}
                onChange={(e) => onUpdateSettings({ soundOn: e.target.checked })}
              />
              効果音
            </label>
            <label className="fl-check">
              <input
                type="checkbox"
                checked={settings.reducedMotion}
                onChange={(e) => onUpdateSettings({ reducedMotion: e.target.checked })}
              />
              演出を控えめにする
            </label>
            <label className="fl-check">
              <input
                type="checkbox"
                checked={settings.highContrast}
                onChange={(e) => onUpdateSettings({ highContrast: e.target.checked })}
              />
              くっきり表示(ハイコントラスト)
            </label>
            <label className="fl-check">
              <input
                type="checkbox"
                checked={settings.showFurigana}
                onChange={(e) => onUpdateSettings({ showFurigana: e.target.checked })}
              />
              漢字に読みがなを表示
            </label>
          </div>
          <div className="fl-settings-group">
            <span className="f-lab">文字サイズ</span>
            <div className="f-seg fl-font-seg" role="group" aria-label="文字サイズ">
              {FONT_SCALE_LABELS.map(({ value, label }) => (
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
          <DataTransferSection />
        </section>
      )}

      {/* ── ファーストビュー: 左=参加 / 中央=実際のゲーム / 右=ランキング ── */}
      <section className="fl-hero">
        <div className="fl-pitch">
          <p className="f-lab">日本語タイピング × 連鎖パズル</p>
          <h1 className="fl-h1">
            <span className="fl-h1-brand">TYPE BURST（タイプバースト）</span>
            <span className="fl-h1-copy">
              打って消す。
              <br />
              つなげて競う。
            </span>
          </h1>
          <p className="fl-lede">
            日本語をローマ字で打ってブロックを消す、無料のタイピングゲーム。同じ色が3つつながればまとめて消えて連鎖。
            <strong>速さだけでなく「どこを消すか」</strong>で盤面が変わります。
          </p>
          <ul className="fl-facts">
            <li>完全無料</li>
            <li>登録不要</li>
            <li>ブラウザですぐ</li>
          </ul>

          <button
            id="play"
            type="button"
            className={`f-btn-primary fl-play${onboardingActive ? " fl-play-onboarding" : ""}`}
            disabled={
              (challengeActive && challengeEntry?.status === "loading") ||
              (!challengeActive && dailyEntry !== null && dailyStarting)
            }
            onClick={() => {
              if (challengeActive) {
                if (challengeEntry?.status === "ready") startChallengeEntry();
                else if (challengeEntry?.status === "error") {
                  setChallengeEntry({ status: "loading", id: challengeEntry.id });
                }
                return;
              }
              if (dailyEntry !== null) {
                void startDailyEntry();
                return;
              }
              if (onboardingActive) {
                onStart({ type: "tutorial", intro: true });
                return;
              }
              startSelectedSurvival();
            }}
          >
            <span>
              {challengeActive
                ? challengeEntry?.status === "ready"
                  ? "同じ盤面で勝負する"
                  : challengeEntry?.status === "error"
                    ? "勝負をもう一度読み込む"
                    : "勝負を読み込み中…"
                : dailyEntry !== null
                ? dailyStarting
                  ? "チャレンジを準備中…"
                  : "今日の2分勝負に挑戦"
                : onboardingActive
                  ? "30秒の練習から始める"
                  : `${activeTier.label}で始める`}
            </span>
            <span className="f-key">ENTER</span>
          </button>

          {challengeActive ? (
            <ChallengeNote entry={challengeEntry} onDismiss={dismissChallengeEntry} />
          ) : challengeEntry?.status === "missing" ? (
            <section className="fl-note-card" aria-label="勝負リンク" role="status">
              <b>この勝負リンクは期限切れか、見つかりませんでした</b>
              <p>勝負リンクは作ってから30日で消えます。通常のサバイバルはこのまま遊べます。</p>
              <button type="button" className="f-link" onClick={dismissChallengeEntry}>
                通常モードを見る
              </button>
            </section>
          ) : dailyEntry !== null ? (
            <section
              className="fl-note-card"
              aria-label={dailyEntry === "share" ? "共有されたデイリーチャレンジ" : "デイリーチャレンジ"}
            >
              <b>
                {dailyEntry === "share" ? "友だちの記録に、今日の共通盤面で挑戦" : "全員共通の盤面で2分勝負"}
              </b>
              <p>登録不要。ランキング挑戦は1日3回、練習は何度でもできます。</p>
              <button type="button" className="f-link" onClick={dismissDailyEntry}>
                通常モードを見る
              </button>
            </section>
          ) : onboardingActive ? (
            <section className="fl-note-card" aria-label="初回プレイ案内">
              <b>打つ・つなげる・必殺技の3つだけ体験</b>
              <p>操作を覚えたら、そのまま初級サバイバルへ進めます。</p>
              <button
                className="f-link"
                type="button"
                onClick={() => {
                  if (onStartWithFocus) {
                    onStartWithFocus({ type: "survival", difficulty: "easy" }, focusGoal);
                  } else {
                    onStart({ type: "survival", difficulty: "easy" });
                  }
                }}
              >
                説明を飛ばして初級へ
              </button>
            </section>
          ) : (
            <>
              <div className="fl-tiers">
                <div className="f-seg" role="group" aria-label="サバイバルの難易度">
                  {SURVIVAL_TIERS.map((tier) => (
                    <button
                      key={tier.id}
                      type="button"
                      aria-pressed={tier.id === survivalDifficulty}
                      onClick={() => setSurvivalDifficulty(tier.id)}
                    >
                      {tier.label}
                    </button>
                  ))}
                </div>
                <p className="fl-tier-hint">
                  <span>{activeTier.hint}</span>
                  {best > 0 && (
                    <span>
                      自己ベスト <b className="f-num">{best.toLocaleString("en-US")}</b>
                    </span>
                  )}
                </p>
              </div>

              <section className="fl-focus" aria-labelledby="fl-focus-title">
                <div className="fl-focus-head">
                  <h2 id="fl-focus-title">今回のめあて</h2>
                  <span className="f-lab">3段階でゴールド・失敗しても減点なし</span>
                </div>
                <div className="fl-focus-options" role="group" aria-label="今回のめあて">
                  {FOCUS_GOALS.map((goal) => (
                    <button
                      key={goal.id}
                      type="button"
                      className="fl-focus-option"
                      aria-pressed={focusGoal === goal.id}
                      onClick={() => setFocusGoal(goal.id)}
                    >
                      <span className="fl-focus-label">{goal.label}</span>
                      <b>{goal.title}</b>
                      <small>{goal.description}</small>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
          <button type="button" className="f-link fl-tutorial-link" onClick={() => onStart({ type: "tutorial" })}>
            {onboardingActive ? "ボムなども含めて、7ステップで覚える" : "はじめてなら、練習から"}
          </button>
        </div>

        <section className="fl-feed" aria-label="実際のゲーム画面">
          <div className="fl-feed-band">
            <span className="fl-feed-chip">自動プレイ</span>
            <span className="fl-feed-title">
              <b>実際のゲーム画面</b>
              <span>本物のゲームを自動で動かしています</span>
            </span>
          </div>
          <div className="fl-feed-frame f-corners">
            {/* 実エンジン(PlayerCore)の自動プレイ。動画やモックではなく本物(D-074) */}
            <AttractBoard reducedMotion={settings.reducedMotion} options={FEED_RENDERER_OPTIONS} />
          </div>
          {/* このゲームにしかない画: 打った所と残りのローマ字 */}
          <RomajiTicker reducedMotion={settings.reducedMotion} />
        </section>

        <RankingTower
          difficulty={rankDifficulty}
          onChangeDifficulty={setRankDifficulty}
          onOpen={() => onShowRanking(rankDifficulty)}
        />
      </section>

      {/* ── ほかの遊び方 ───────────────────────────────────── */}
      <section className="fl-modes" aria-label="ほかの遊び方">
        <button
          type="button"
          className="fl-mode fl-mode-daily"
          disabled={dailyStarting}
          onClick={() => void startDailyCard({ type: "daily", challengeId: todayId, ranked: dailyRanked })}
        >
          <span className="fl-mode-head">
            <span className="fl-mode-kicker">今日のチャレンジ</span>
            <span className="fl-mode-kicker">
              {dailyRanked ? `ランキング挑戦 残り${dailyRemaining}回` : "今日は練習のみ"}
            </span>
          </span>
          <span className="fl-mode-main">
            <span>
              <b>全員同じ盤面で2分勝負</b>
              <span className="fl-mode-sub">毎日0時に新しい盤面</span>
            </span>
            <span className="f-num fl-mode-time">2:00</span>
          </span>
        </button>

        <div className="fl-mode fl-mode-cpu">
          <span className="fl-mode-head">
            <b className="fl-mode-title">CPUと対戦</b>
            <span className="f-lab">
              {record[difficulty].wins}勝 {record[difficulty].losses}敗
            </span>
          </span>
          <div className="f-seg" role="group" aria-label="CPUの強さ">
            {CPU_ORDER.map((d) => (
              <button key={d} type="button" aria-pressed={d === difficulty} onClick={() => setDifficulty(d)}>
                {DIFFICULTY_LABELS[d]}
              </button>
            ))}
          </div>
          <button type="button" className="f-btn fl-mode-go" onClick={() => onStart({ type: "duel", difficulty })}>
            {DIFFICULTY_LABELS[difficulty]}CPUと対戦する
          </button>
        </div>

        <GrowthDeck
          progress={progress}
          results={survivalResults}
          difficulty={survivalDifficulty}
          onOpen={() => onShowGrowth(survivalDifficulty)}
        />
        <TutorialDeck onOpen={() => onStart({ type: "tutorial" })} />
      </section>

      <RankingRecoveryNotice />

      <div id="daily" className="fl-daily">
        <DailyChallengeCard progress={dailyProgress} onStart={startDailyCard} starting={dailyStarting} />
      </div>

      <section className="fl-content" aria-labelledby="fl-content-title">
        <div className="fl-content-lead">
          <p className="f-lab">遊ぶ・測る・伸ばす</p>
          <h2 id="fl-content-title">遊んだ結果を、次の上達につなげる。</h2>
          <p>
            TYPE BURSTは、表示された日本語をローマ字で打つ速さだけを競うゲームではありません。
            どのブロックを先に消せば同じ色がつながるかを考え、タイピングと連鎖パズルを同時に楽しめます。
            プレイ後は打つ速さ(KPM)、正確さ、最大れんさ、苦手キーを確認できるため、感覚だけで終わらず次の練習を決められます。
          </p>
        </div>

        <div className="fl-content-grid">
          <article className="f-card">
            <span className="f-num">01</span>
            <h3>初めてなら正確さを優先</h3>
            <p>
              まずは初級で、速さより打ち間違いを減らします。正確さ95％以上を安定させてから中級へ進むと、
              Backspaceによる手戻りが減り、結果として速度も上がりやすくなります。
            </p>
            <a className="f-link" href="/guides/typing-beginner.html">初心者向け7ステップを見る</a>
          </article>
          <article className="f-card">
            <span className="f-num">02</span>
            <h3>速度が伸びないなら原因を分ける</h3>
            <p>
              KPMだけで判断せず、正確さと苦手キーを一緒に見ます。特定の文字で止まるならキーを限定して練習し、
              長い文章で落ちるなら短文から長文へ段階的に伸ばします。
            </p>
            <a className="f-link" href="/guides/typing-mistakes.html">ミスの原因を切り分ける</a>
          </article>
          <article className="f-card">
            <span className="f-num">03</span>
            <h3>測定条件をそろえて比べる</h3>
            <p>
              文章の長さや測定時間が違えば速度の数字も変わります。同じツール・同じ時間で複数回測り、
              最高値だけでなく正確さと中央値を見ると、本当の変化を判断しやすくなります。
            </p>
            <a className="f-link" href="/tools/typing-speed-test.html">60秒で速度を測定する</a>
          </article>
        </div>

        <div className="fl-content-pair">
          <div className="fl-routine f-card" aria-labelledby="fl-routine-title">
            <h3 id="fl-routine-title">迷った日の10分メニュー</h3>
            <ol>
              <li><b className="f-num">2分</b><span>速度測定でKPMと正確さを確認</span></li>
              <li><b className="f-num">3分</b><span>苦手キーまたはローマ字を限定して練習</span></li>
              <li><b className="f-num">5分</b><span>正確さを保ったまま連鎖を狙う</span></li>
            </ol>
          </div>
          <div className="fl-metrics f-card" aria-labelledby="fl-metrics-title">
            <h3 id="fl-metrics-title">結果画面で見る4つの指標</h3>
            <dl>
              <div><dt>打つ速さ(KPM)</dt><dd>1分あたりの打鍵数。測定時間と問題の難しさをそろえて比較します。</dd></div>
              <div><dt>正確さ</dt><dd>速さの土台。低下した日は、速度を少し落としてミスの場所を確認します。</dd></div>
              <div><dt>最大れんさ</dt><dd>盤面を見て消す順番を選べたかの目安。速度とは別のゲーム攻略指標です。</dd></div>
              <div><dt>苦手キー</dt><dd>止まりやすい文字を特定し、全部を打ち直さず対象だけ短く反復します。</dd></div>
            </dl>
          </div>
        </div>

        <nav className="fl-content-links" aria-label="目的別の案内">
          <a href="/guides/how-to-type-faster.html">タイピングを速くする方法</a>
          <a href="/guides/typing-result-analysis.html">結果画面の数字の見方</a>
          <a href="/romaji">ローマ字入力を調べて試す</a>
          <a href="/about.html">ゲームのルールと全モード</a>
          <a href="/guides/romaji-chart.html">ローマ字表(印刷用)</a>
          <a href="/guides/romaji-worksheet.html">ローマ字練習プリント</a>
          <a href="/tools/japanese-input-speed.html">1分間に何文字打てるか測る</a>
          <a href="/guides/typing-battle-with-friends.html">友達とスコアで対戦する</a>
        </nav>
      </section>

      {/* ── 遊び方 ──────────────────────────────────────────── */}
      <section className="fl-howto-wrap">
        <button
          type="button"
          className="f-btn fl-disclosure"
          onClick={() => setHowtoOpen((open) => !open)}
          aria-expanded={howtoOpen}
        >
          {howtoOpen ? "遊び方を閉じる" : "遊び方を見る(はじめての方はこちら)"}
        </button>

        {howtoOpen && (
          <ol className="fl-howto f-card">
            <li>消したいブロックの日本語をローマ字で入力。打ち切ると消えます。</li>
            <li>同じ色が3個つながると全部消え、落ちたあとに4個つながると自動でれんさします。</li>
            <li>ゲージがたまったら Enter で TYPE BURST(下の段をまとめて吹き飛ばす)。</li>
            <li>ボムはまわり9マス、プリズムは盤面でいちばん多い色を全部消します。全部消すと全消しボーナス。</li>
            <li>新しいブロックは上から降ってきます。選び直しは Esc / Backspace。</li>
          </ol>
        )}

        <p className="fl-ime-note">※ 日本語入力はOFF(半角英数)にしてプレイしてください。登録は不要です。</p>
      </section>

      <footer className="fl-footer">
        <a href="/about.html">TYPE BURST（タイプバースト）とは</a>
        <a href="/guides">タイピング練習ガイド</a>
        <a href="/tools">無料タイピング測定</a>
        <a href="/guides/editorial-policy.html">記事制作方針</a>
        <a href="/school">学校・教室向け</a>
        <a href="/contact.html">お問い合わせ</a>
        <a href="/press.html">報道関係者向け</a>
        <a href="/terms.html" target="_blank" rel="noreferrer">
          利用規約
        </a>
        <a href="/privacy.html" target="_blank" rel="noreferrer">
          プライバシーポリシー
        </a>
      </footer>
    </div>
  );
}

const CHALLENGE_TIER_LABELS: Record<SurvivalDifficulty, string> = {
  easy: "初級",
  normal: "中級",
  hard: "上級",
  god: "神級",
};

/** 勝負リンクで開いたときの案内。相手・難易度・目標・参加人数だけを見せる */
function ChallengeNote({
  entry,
  onDismiss,
}: {
  entry: ChallengeEntry | null;
  onDismiss: () => void;
}): JSX.Element {
  if (entry?.status !== "ready") {
    return (
      <section className="fl-note-card fl-challenge" aria-label="勝負リンク" aria-busy={entry?.status === "loading"}>
        <b>{entry?.status === "error" ? "勝負リンクを読み込めませんでした" : "勝負リンクを読み込み中…"}</b>
        <p>
          {entry?.status === "error"
            ? "通信を確かめて、もう一度読み込んでください。"
            : "同じ盤面と目標スコアを準備しています。"}
        </p>
        <button type="button" className="f-link" onClick={onDismiss}>
          通常モードを見る
        </button>
      </section>
    );
  }
  const { challenge, total, entries } = entry.board;
  return (
    <section className="fl-note-card fl-challenge" aria-label="勝負リンク">
      <span className="fl-challenge-kicker">
        <span className="f-chip f-chip-cobalt">{CHALLENGE_TIER_LABELS[challenge.difficulty]}</span>
        {challengerName(challenge)}からの勝負
      </span>
      {challenge.targetScore > 0 && (
        <p className="fl-challenge-target">
          目標
          <b className="f-num">{challenge.targetScore.toLocaleString("en-US")}</b>
          点をこえたら勝ち
        </p>
      )}
      <p>
        相手と同じ盤面で始まるサバイバルです。
        {total > 0 ? `このリンクで${total}人が遊んでいます。` : ""}
        世界ランキングには入りません。
      </p>
      {entries.length > 0 && (
        <details className="fl-challenge-board">
          <summary>このリンクの順位を見る（{total}人）</summary>
          <ol>
            {entries.map((row) => (
              <li key={`${row.rank}-${row.nickname}`}>
                <span className="f-num fl-challenge-rank">{row.rank}</span>
                <span className="fl-challenge-name">{row.nickname}</span>
                <span className="f-num fl-challenge-score">{row.score.toLocaleString("en-US")}</span>
              </li>
            ))}
          </ol>
          {total > entries.length && <p>表示は上位{entries.length}人までです。</p>}
        </details>
      )}
      <button type="button" className="f-link" onClick={onDismiss}>
        通常モードを見る
      </button>
    </section>
  );
}

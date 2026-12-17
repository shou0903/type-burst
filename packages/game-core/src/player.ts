import { TypingAutomaton } from "@type-burst/typing-engine";
import type { JapanesePhrase, PhraseTier } from "@type-burst/phrase-content";
import {
  applyGravity,
  findAdjacentGarbage,
  findAutoGroups,
  findGroup,
  highestRow,
} from "./board";
import type { GameConfig, RiseConfig } from "./config";
import { Prng } from "./prng";
import {
  ATTRIBUTES,
  type Attribute,
  type Block,
  type BlockView,
  type BurstTier,
  type ChainPreview,
  type ClearCause,
  type ClearedBlockInfo,
  type FingerStat,
  type GameEvent,
  type HandStat,
  type KeyStat,
  type PaceSegment,
  type PlayerSnapshot,
  type PlayerSummary,
  type TutorialBlockSpec,
  type TypingAnalysis,
} from "./types";

interface ResolvingState {
  stage: "hitstop" | "clearing" | "falling";
  stageMsLeft: number;
  chainDepth: number;
  clearingBlocks: Block[];
  largestGroupSize: number;
  cause: ClearCause;
  /** バースト起因の解決はゲージを再充填しない */
  fromBurst: boolean;
  /** この解決全体の集計(攻撃力計算用) */
  coloredCleared: number;
  garbageDestroyed: number;
  maxGroupSize: number;
  /** この連鎖が始まった瞬間の危険状態。CLUTCH CLEAR判定用 */
  startedInDanger: boolean;
  /** この解決の途中に落ちてきたブロック。運で連鎖が伸びないよう、連鎖の判定から外す(D-150) */
  arrivedIds: Set<number>;
}

interface IncomingGarbage {
  count: number;
  msLeft: number;
}

export interface PlayerCoreOptions {
  /** 通常サバイバル専用。落下色を既存の小グループ・段差へ寄せる。 */
  chainFriendlyDrops?: boolean;
  /** 盤面から連鎖候補を読み取り専用で予測する */
  enableChainVision?: boolean;
  /** 100到達後もゲージを150まで溜め、BURSTのtierを強化する */
  enableBurstOvercharge?: boolean;
  /** 危険状態からの大連鎖脱出をCLUTCH CLEARとして記録する */
  enableClutchClear?: boolean;
  /** 初期盤面の行数。未指定ならconfig.initialRows */
  initialRows?: number;
  /** 初期盤面へボムとプリズムを1個ずつ確定配置する */
  includeInitialSpecials?: boolean;
  /** 全消し直後に指定行数の盤面を即時生成する。nullなら従来どおり行上昇を待つ */
  refillRowsOnAllClear?: number | null;
  /** 全消し後の再生成盤面へボムとプリズムを1個ずつ確定配置する */
  includeRefillSpecials?: boolean;
  /** 自動の行上昇を停止する固定盤面モード */
  pauseRise?: boolean;
  /** 満杯盤面を前提とするモードでは危険表示を無効化する */
  dangerEnabled?: boolean;
}

const KEY_PATTERN = /^[a-z'-]$/;

/** 打っている途中の言葉が連鎖で消えたとき、残りの打鍵を受け流す時間(ms) */
const GHOST_INPUT_MS = 450;

/** 連鎖で消えた言葉の残り。指が止まるまでの数打をミスにしないために使う(D-149) */
interface GhostInput {
  automaton: TypingAutomaton;
  keys: string;
  msLeft: number;
}

/** タッチタイピングの標準的な運指(D-049: 指ごとの苦手分析用) */
const FINGER_OF_KEY: Record<string, string> = {
  q: "left-pinky",
  a: "left-pinky",
  z: "left-pinky",
  w: "left-ring",
  s: "left-ring",
  x: "left-ring",
  e: "left-middle",
  d: "left-middle",
  c: "left-middle",
  r: "left-index",
  f: "left-index",
  v: "left-index",
  t: "left-index",
  g: "left-index",
  b: "left-index",
  y: "right-index",
  h: "right-index",
  n: "right-index",
  u: "right-index",
  j: "right-index",
  m: "right-index",
  i: "right-middle",
  k: "right-middle",
  o: "right-ring",
  l: "right-ring",
  p: "right-pinky",
  "-": "right-pinky",
};

const FINGER_LABELS: Record<string, string> = {
  "left-pinky": "左手の小指",
  "left-ring": "左手の薬指",
  "left-middle": "左手の中指",
  "left-index": "左手の人さし指",
  "right-index": "右手の人さし指",
  "right-middle": "右手の中指",
  "right-ring": "右手の薬指",
  "right-pinky": "右手の小指",
};

const FINGER_ORDER = Object.keys(FINGER_LABELS);

function handOfKey(key: string): "left" | "right" | null {
  const finger = FINGER_OF_KEY[key];
  if (!finger) return null;
  return finger.startsWith("left") ? "left" : "right";
}

/**
 * 1プレイヤー分の盤面・入力・連鎖・ゲージ・妨害の権威状態。
 * 時間は advance(deltaMs) でのみ進む(決定論)。
 */
export class PlayerCore {
  private readonly config: GameConfig;
  private readonly rise: RiseConfig;
  private readonly rng: Prng;
  private readonly phrasePool: readonly JapanesePhrase[];
  private readonly garbagePool: readonly JapanesePhrase[];
  private readonly firstKeyCache = new Map<string, string>();
  /** 直近に出した語を短いクールダウンに入れ、連続リフィル時の既視感を抑える。 */
  private readonly recentPhraseIds: string[] = [];
  private readonly refillRowsOnAllClear: number | null;
  private readonly includeRefillSpecials: boolean;
  private readonly dangerEnabled: boolean;
  private readonly enableChainVision: boolean;
  private readonly chainFriendlyDrops: boolean;
  private readonly enableBurstOvercharge: boolean;
  private readonly enableClutchClear: boolean;

  /** 盤面が変わるまで再利用するChain Visionの計算結果 */
  private chainPreviewCache: { previews: ChainPreview[] } | null = null;

  private blocks: Block[] = [];
  private nextBlockId = 1;
  private elapsedMs = 0;

  private riseTimerMs: number;
  /** 盤面がすいている人への速さの上乗せ。何ms先の速さで落とすか(D-150) */
  private riseLeadMs = 0;
  private riseWarningIssued = false;

  private resolving: ResolvingState | null = null;

  private automatons = new Map<number, TypingAutomaton>();
  private candidateIds: Set<number> | null = null;
  private lockedId: number | null = null;
  private phraseAttemptMissed = false;
  /** 消去の途中で打ち終えたブロック。今の消去が終わりしだい、打った順に弾ける(D-149) */
  private chargedIds: number[] = [];
  /** 消去の途中で押された TYPE BURST。今の消去が終わりしだい発動する(D-149) */
  private burstQueued = false;
  private ghost: GhostInput | null = null;

  private correctKeys = 0;
  private wrongKeys = 0;
  /** タイピング分析用の打鍵ログ(D-048) */
  private keyLog: { key: string; correct: boolean; atMs: number }[] = [];
  private phraseCount = 0;
  private perfectPhraseCount = 0;
  private perfectStreak = 0;
  private maxChain = 0;
  private score = 0;
  private gauge = 0;
  private burstCount = 0;
  private garbageSentTotal = 0;
  private clutchClearCount = 0;
  private maxBurstTier: BurstTier = "charging";
  private incoming: IncomingGarbage[] = [];
  private danger = false;
  /** フィーバータイム残り時間(ms)。0ならフィーバーではない(D-052) */
  private feverMsLeft = 0;
  toppedOut = false;
  frozen = false;
  /** チュートリアル専用: trueの間は行上昇(dropRow)だけを止める。入力や連鎖の演出は通常通り動く */
  pauseRise = false;

  private events: GameEvent[] = [];

  constructor(
    seed: string,
    phrases: readonly JapanesePhrase[],
    garbagePhrases: readonly JapanesePhrase[],
    config: GameConfig,
    rise: RiseConfig,
    options: PlayerCoreOptions = {},
  ) {
    this.config = config;
    this.rise = rise;
    this.rng = new Prng(seed);
    this.phrasePool = phrases.filter((p) => p.enabled);
    this.garbagePool = garbagePhrases.filter((p) => p.enabled);
    if (this.phrasePool.length < 10) {
      throw new Error("game-core: 問題データが不足しています");
    }
    this.refillRowsOnAllClear =
      typeof options.refillRowsOnAllClear === "number"
        ? Math.max(1, Math.min(config.visibleRows, Math.floor(options.refillRowsOnAllClear)))
        : null;
    this.includeRefillSpecials = options.includeRefillSpecials === true;
    this.dangerEnabled = options.dangerEnabled !== false;
    this.enableChainVision = options.enableChainVision === true;
    this.chainFriendlyDrops = options.chainFriendlyDrops === true;
    this.enableBurstOvercharge = options.enableBurstOvercharge === true;
    this.enableClutchClear = options.enableClutchClear === true;
    this.pauseRise = options.pauseRise === true;
    this.riseTimerMs = rise.startIntervalMs;
    const initialRows =
      typeof options.initialRows === "number"
        ? Math.max(1, Math.min(config.visibleRows, Math.floor(options.initialRows)))
        : config.initialRows;
    this.generateInitialBoard(initialRows, options.includeInitialSpecials === true);
  }

  /** 溜まったイベントを取り出す(取り出した分は消える) */
  drainEvents(): GameEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /**
   * チュートリアル専用: 盤面を指定の内容へ丸ごと差し替える。
   * スコア・ゲージ・連鎖記録はステップ切り替え時にリセットされ、本番のランキングには一切関与しない。
   */
  loadTutorialBoard(spec: readonly TutorialBlockSpec[], gauge = 0): void {
    // ステップ間でプレイ状態を持ち越さない。チュートリアルの盤面差し替えは
    // 表示だけでなく、分析・スコア・必殺技・危険状態を含む1セッションを再初期化する。
    this.nextBlockId = 1;
    this.elapsedMs = 0;
    this.riseLeadMs = 0;
    this.riseTimerMs = this.rise.startIntervalMs;
    this.riseWarningIssued = false;
    this.blocks = spec.map((s) => ({
      id: this.nextBlockId++,
      kind: s.kind ?? "normal",
      attribute: s.attribute,
      phraseId: s.phraseId,
      displayText: s.displayText,
      readingKana: s.readingKana,
      row: s.row,
      col: s.col,
    }));
    this.automatons = new Map();
    this.candidateIds = null;
    this.lockedId = null;
    this.resolving = null;
    this.phraseAttemptMissed = false;
    this.chargedIds = [];
    this.burstQueued = false;
    this.ghost = null;
    this.correctKeys = 0;
    this.wrongKeys = 0;
    this.keyLog = [];
    this.phraseCount = 0;
    this.perfectPhraseCount = 0;
    this.maxChain = 0;
    this.score = 0;
    this.burstCount = 0;
    this.garbageSentTotal = 0;
    this.incoming = [];
    this.clutchClearCount = 0;
    this.maxBurstTier = "charging";
    this.toppedOut = false;
    this.frozen = false;
    this.perfectStreak = 0;
    this.gauge = this.clampGauge(gauge);
    // チュートリアルのステップ切り替えでフィーバーが持ち越されないようにする
    this.feverMsLeft = 0;
    this.danger = this.dangerEnabled && highestRow(this.blocks) >= this.config.dangerRow;
    this.firstKeyCache.clear();
    this.recentPhraseIds.length = 0;
    this.chainPreviewCache = null;
    // 前ステップ由来のイベントも新しいステップへ持ち越さない。
    this.events = [];
  }

  // ------------------------------------------------------------------
  // 時間進行
  // ------------------------------------------------------------------

  advance(deltaMs: number): void {
    if (this.frozen || deltaMs <= 0) return;
    this.elapsedMs += deltaMs;
    if (!this.pauseRise) this.updateRiseLead(deltaMs);
    this.advanceFever(deltaMs);
    if (this.ghost) {
      this.ghost.msLeft -= deltaMs;
      if (this.ghost.msLeft <= 0) this.ghost = null;
    }

    if (this.resolving) {
      // 妨害は消去が終わってから着弾する。連鎖とBURSTの間は待ち時間も止める。
      if (this.resolving.chainDepth < 2 && !this.resolving.fromBurst) {
        for (const item of this.incoming) item.msLeft = Math.max(0, item.msLeft - deltaMs);
      }
      // 落下の時計は、消去や連鎖の間も止めない。止めると間隔がばらついて見える(D-150)。
      if (!this.pauseRise) this.advanceRise(deltaMs);
      this.advanceResolving(deltaMs);
    } else {
      this.advanceGarbageDrop(deltaMs);
      if (!this.resolving && !this.frozen && !this.toppedOut && !this.pauseRise) {
        this.advanceRise(deltaMs);
      }
    }
  }

  private advanceResolving(deltaMs: number): void {
    let budget = deltaMs;
    while (this.resolving && budget > 0) {
      const consume = Math.min(budget, this.resolving.stageMsLeft);
      this.resolving.stageMsLeft -= consume;
      budget -= consume;
      if (this.resolving.stageMsLeft <= 0) {
        this.stepResolving();
      }
    }
  }

  private advanceGarbageDrop(deltaMs: number): void {
    if (this.incoming.length === 0) return;
    for (const item of this.incoming) {
      item.msLeft -= deltaMs;
    }
    while (this.incoming.length > 0 && this.incoming[0]!.msLeft <= 0) {
      const item = this.incoming.shift()!;
      this.landGarbage(item.count);
      if (this.toppedOut) return;
    }
  }

  currentRiseInterval(): number {
    const speed = this.rise.speedPerMinute ** ((this.elapsedMs + this.riseLeadMs) / 60_000);
    return Math.max(this.rise.minIntervalMs, this.rise.startIntervalMs / speed);
  }

  private updateRiseLead(deltaMs: number): void {
    const { sparseBlocks, crowdedBlocks, gain, decay, maxLeadMs } = this.rise.lead;
    const count = this.blocks.length;
    const change = count <= sparseBlocks ? gain : count > crowdedBlocks ? -decay : 0;
    this.riseLeadMs = Math.min(maxLeadMs, Math.max(0, this.riseLeadMs + change * deltaMs));
  }

  private tickRise(deltaMs: number): void {
    this.riseTimerMs -= deltaMs;
    if (!this.riseWarningIssued && this.riseTimerMs <= this.rise.warningMs) {
      this.riseWarningIssued = true;
      this.emit({ type: "riseWarning" });
    }
  }

  private advanceRise(deltaMs: number): void {
    this.tickRise(deltaMs);
    while (this.riseTimerMs <= 0 && !this.toppedOut) {
      // 消えている途中のブロックが上端をふさいでいるだけなら、消え終わるまで待つ。
      // 待った分は次の間隔から差し引き、拍子を保つ。溜めるのは1段分まで。
      if (this.resolving && highestRow(this.blocks) >= this.config.visibleRows - 1) {
        this.riseTimerMs = Math.max(this.riseTimerMs, 1 - this.currentRiseInterval());
        return;
      }
      this.dropRow();
      this.riseTimerMs += this.currentRiseInterval();
      this.riseWarningIssued = false;
    }
  }

  // ------------------------------------------------------------------
  // 入力処理
  // ------------------------------------------------------------------

  feedKey(rawKey: string): void {
    const key = rawKey.toLowerCase();
    if (this.frozen || this.toppedOut || !KEY_PATTERN.test(key)) return;
    if (this.ghost && this.feedGhost(key)) return;
    this.feedSelection(key);
  }

  private feedSelection(key: string): void {
    if (this.lockedId !== null) {
      this.feedLocked(key);
    } else {
      this.feedCandidates(key);
    }
  }

  /**
   * 打っている途中で連鎖に消された言葉の残りを、ミスにせず受け流す。
   * 途中から別の言葉を打ち始めていたと分かったら、その打鍵を新しい言葉へ渡し直す。
   * 処理し終えたら true。
   */
  private feedGhost(key: string): boolean {
    const ghost = this.ghost!;
    const result = ghost.automaton.feed(key);
    if (result.accepted) {
      ghost.keys += key;
      ghost.msLeft = GHOST_INPUT_MS;
      if (result.completed) this.ghost = null;
      this.emit({ type: "keyAccepted" });
      return true;
    }
    this.ghost = null;
    const keys = ghost.keys + key;
    if (ghost.keys.length > 0 && this.startsSomeBlock(keys)) {
      for (const k of keys) this.feedSelection(k);
      return true;
    }
    return false;
  }

  private startsSomeBlock(keys: string): boolean {
    const unavailable = this.unavailableIds();
    return this.blocks.some((block) => {
      if (unavailable.has(block.id)) return false;
      const automaton = new TypingAutomaton(block.readingKana);
      return [...keys].every((key) => automaton.feed(key).accepted);
    });
  }

  /** 消えている途中、または弾ける順番を待っていて、もう狙えないブロック */
  private unavailableIds(): Set<number> {
    const ids = new Set(this.chargedIds);
    if (this.resolving) for (const block of this.resolving.clearingBlocks) ids.add(block.id);
    return ids;
  }

  /** 消えることが決まったブロックを狙いから外す。打ち途中だったものは受け流しへ回す */
  private releaseSelection(clearing: readonly Block[]): void {
    const ids = new Set(clearing.map((b) => b.id));
    if (this.lockedId !== null) {
      if (!ids.has(this.lockedId)) return;
      this.startGhost(this.lockedId);
      this.lockedId = null;
      this.candidateIds = null;
      this.phraseAttemptMissed = false;
      return;
    }
    if (this.candidateIds === null) return;
    const before = [...this.candidateIds];
    const remaining = before.filter((id) => !ids.has(id));
    if (remaining.length === before.length) return;
    if (remaining.length === 0) {
      this.startGhost(before[0]!);
      this.candidateIds = null;
      this.phraseAttemptMissed = false;
      return;
    }
    this.candidateIds = new Set(remaining);
    if (remaining.length === 1) {
      this.lockedId = remaining[0]!;
      this.emit({ type: "targetLocked", blockId: this.lockedId });
    }
  }

  private startGhost(blockId: number): void {
    const automaton = this.automatons.get(blockId);
    if (automaton) this.ghost = { automaton, keys: "", msLeft: GHOST_INPUT_MS };
  }

  private feedLocked(key: string): void {
    const automaton = this.automatons.get(this.lockedId!);
    const block = this.blocks.find((b) => b.id === this.lockedId);
    if (!automaton || !block) {
      this.resetSelection();
      return;
    }
    const result = automaton.feed(key);
    if (!result.accepted) {
      this.wrongKeys += 1;
      // 正しい先頭キーをまだ押していない誤入力は、単語への試行ではない。
      // アイドル中の誤キーを次に完成する単語の PERFECT 判定へ持ち越さない。
      if (this.candidateIds !== null || this.lockedId !== null) {
        this.phraseAttemptMissed = true;
      }
      this.logKey(key, false);
      this.emit({ type: "keyRejected" });
      return;
    }
    this.logKey(key, true);
    this.acceptKey();
    if (result.completed) {
      this.completePhrase(block);
    }
  }

  private feedCandidates(key: string): void {
    const startingFresh = this.candidateIds === null;
    let targetIds: number[];
    if (startingFresh) {
      const unavailable = this.unavailableIds();
      targetIds = this.blocks.map((b) => b.id).filter((id) => !unavailable.has(id));
    } else {
      targetIds = [...this.candidateIds!];
    }

    const accepted: number[] = [];
    let completedBlock: Block | null = null;
    for (const id of targetIds) {
      const block = this.blocks.find((b) => b.id === id);
      if (!block) continue;
      const automaton = this.ensureAutomaton(block);
      const result = automaton.feed(key);
      if (result.accepted) {
        accepted.push(id);
        if (result.completed && completedBlock === null) {
          completedBlock = block;
        }
      }
    }

    if (accepted.length === 0) {
      this.wrongKeys += 1;
      // 候補がない状態での誤入力はアイドル誤キー。PERFECT を壊すのは、
      // いったん有効な単語入力を始めた後の誤キーだけに限定する。
      if (this.candidateIds !== null || this.lockedId !== null) {
        this.phraseAttemptMissed = true;
      }
      this.logKey(key, false);
      this.emit({ type: "keyRejected" });
      return;
    }

    this.candidateIds = new Set(accepted);
    this.logKey(key, true);
    this.acceptKey();

    if (completedBlock) {
      this.completePhrase(completedBlock);
      return;
    }
    if (accepted.length === 1) {
      this.lockedId = accepted[0]!;
      this.emit({ type: "targetLocked", blockId: this.lockedId });
    }
  }

  private acceptKey(): void {
    this.correctKeys += 1;
    this.score += this.applyFeverMultiplier(this.config.score.perCorrectKey);
    this.emit({ type: "keyAccepted" });
  }

  /** タイピング分析用に1打鍵を記録する(D-048) */
  private logKey(key: string, correct: boolean): void {
    this.keyLog.push({ key, correct, atMs: this.elapsedMs });
  }

  private ensureAutomaton(block: Block): TypingAutomaton {
    let automaton = this.automatons.get(block.id);
    if (!automaton) {
      automaton = new TypingAutomaton(block.readingKana);
      this.automatons.set(block.id, automaton);
    }
    return automaton;
  }

  private resetSelection(): void {
    this.candidateIds = null;
    this.lockedId = null;
    // 行上昇・妨害着弾・明示キャンセルなどで入力中の単語が中断された場合、
    // その単語のミス状態は次の単語へ持ち越さない。
    this.phraseAttemptMissed = false;
    for (const block of this.blocks) {
      this.automatons.get(block.id)?.reset();
    }
  }

  /** 選択中・入力中のブロックをキャンセルする(ミス扱いにしない) */
  cancelSelection(): void {
    if (this.frozen || this.toppedOut) return;
    this.ghost = null;
    if (this.lockedId === null && this.candidateIds === null) return;
    this.resetSelection();
    this.emit({ type: "selectionCancelled" });
  }

  /** モード側からのボーナス加点(レベルアップ等) */
  addScore(amount: number): void {
    if (amount > 0) this.score += amount;
  }

  // ------------------------------------------------------------------
  // TYPE BURST(必殺技)
  // ------------------------------------------------------------------

  get burstReady(): boolean {
    return this.gauge >= this.config.special.gaugeMax;
  }

  /** 現在のゲージ量から必殺技のtierを決める(設定に関係なく下位tierは互換維持)。 */
  private getCurrentBurstTier(): BurstTier {
    if (this.gauge < this.config.special.gaugeMax) return "charging";
    if (!this.enableBurstOvercharge) return "ready";
    if (this.gauge >= this.config.special.burstMaxGauge) return "max";
    if (this.gauge >= this.config.special.burstPowerGauge) return "power";
    return "ready";
  }

  private burstTierRank(tier: BurstTier): number {
    return tier === "charging" ? 0 : tier === "ready" ? 1 : tier === "power" ? 2 : 3;
  }

  private maxGauge(): number {
    return this.enableBurstOvercharge
      ? Math.max(this.config.special.gaugeMax, this.config.special.burstMaxGauge)
      : this.config.special.gaugeMax;
  }

  private clampGauge(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(this.maxGauge(), value));
  }

  private emitBurstTierChange(previous: BurstTier): void {
    const next = this.getCurrentBurstTier();
    if (next !== previous) {
      this.emit({ type: "burstTierChanged", tier: next, charge: this.gauge });
    }
  }

  private updateMaxBurstTier(tier: BurstTier): void {
    if (this.burstTierRank(tier) > this.burstTierRank(this.maxBurstTier)) {
      this.maxBurstTier = tier;
    }
  }

  triggerBurst(): boolean {
    if (this.frozen || this.toppedOut || !this.burstReady) return false;
    if (this.resolving !== null) {
      this.burstQueued = true;
      return false;
    }
    const tier = this.getCurrentBurstTier();
    this.updateMaxBurstTier(tier);
    const rows = this.burstRowsForTier(tier);
    const targets = this.blocks.filter((b) => b.row < rows);
    if (targets.length === 0) return false;
    const scoreGained = this.applyFeverMultiplier(this.config.special.burstBaseScore);
    this.releaseSelection(targets);
    const previousTier = tier;
    this.gauge = 0;
    this.burstCount += 1;
    this.score += scoreGained;
    this.emit({ type: "burstFired", tier, rows, scoreGained });
    this.emitBurstTierChange(previousTier);
    this.startResolving(targets, 1, "burst", targets.length);
    return true;
  }

  private burstRowsForTier(tier: BurstTier): number {
    const configured =
      tier === "max"
        ? this.config.special.burstMaxRows
        : tier === "power"
          ? this.config.special.burstPowerRows
          : this.config.special.burstRows;
    return Math.max(0, Math.min(this.config.visibleRows, configured));
  }

  private addGauge(amount: number): void {
    if (amount <= 0) return;
    const previousTier = this.getCurrentBurstTier();
    const wasReady = this.burstReady;
    this.gauge = this.clampGauge(this.gauge + amount);
    const nextTier = this.getCurrentBurstTier();
    this.updateMaxBurstTier(nextTier);
    if (!wasReady && this.burstReady) {
      this.emit({ type: "burstReady" });
    }
    this.emitBurstTierChange(previousTier);
  }

  // ------------------------------------------------------------------
  // フィーバータイム(D-052): 大連鎖を達成すると一定時間スコア倍率がかかる
  // ------------------------------------------------------------------

  get feverActive(): boolean {
    return this.feverMsLeft > 0;
  }

  private advanceFever(deltaMs: number): void {
    if (this.feverMsLeft <= 0) return;
    this.feverMsLeft = Math.max(0, this.feverMsLeft - deltaMs);
    if (this.feverMsLeft === 0) {
      this.emit({ type: "feverEnded" });
    }
  }

  /** 大連鎖達成時に呼ぶ。未発動なら開始、発動中ならフルタイムへ延長する(延長方式) */
  private triggerFever(): void {
    const wasActive = this.feverActive;
    this.feverMsLeft = this.config.fever.durationMs;
    if (!wasActive) {
      this.emit({ type: "feverStarted" });
    }
  }

  /** フィーバー中はスコア加算を config.fever.scoreMultiplier 倍にする */
  private applyFeverMultiplier(amount: number): number {
    if (amount <= 0 || !this.feverActive) return amount;
    return Math.round(amount * this.config.fever.scoreMultiplier);
  }

  // ------------------------------------------------------------------
  // 消去と連鎖
  // ------------------------------------------------------------------

  private completePhrase(trigger: Block): void {
    const perfect = !this.phraseAttemptMissed;
    this.phraseCount += 1;
    if (perfect) {
      this.perfectPhraseCount += 1;
      this.perfectStreak += 1;
      this.score += this.applyFeverMultiplier(this.config.score.perPerfectPhrase);
      this.addGauge(this.config.special.gaugePerPerfect);
    } else {
      this.perfectStreak = 0;
    }
    this.resetSelection();
    this.emit({
      type: "phraseCompleted",
      blockId: trigger.id,
      perfect,
      streak: this.perfectStreak,
    });

    if (this.resolving !== null) {
      this.chargedIds.push(trigger.id);
      return;
    }
    this.detonate(trigger);
  }

  private detonate(trigger: Block): void {
    const { columns, visibleRows } = this.config;
    const rows = visibleRows + 2;

    let clearing: Block[];
    let cause: ClearCause;
    let chainDepth: number;
    let groupSize: number;

    if (trigger.kind === "bomb") {
      // 3×3 を吹き飛ばす
      clearing = this.blocks.filter(
        (b) => Math.abs(b.row - trigger.row) <= 1 && Math.abs(b.col - trigger.col) <= 1,
      );
      cause = "bomb";
      chainDepth = 1;
      groupSize = clearing.length;
    } else if (trigger.kind === "prism") {
      // 盤面で最も多い属性を全消去
      const counts = new Map<Attribute, number>();
      for (const b of this.blocks) {
        if (b.attribute !== null) {
          counts.set(b.attribute, (counts.get(b.attribute) ?? 0) + 1);
        }
      }
      let best: Attribute | null = null;
      let bestCount = 0;
      for (const attr of ATTRIBUTES) {
        const count = counts.get(attr) ?? 0;
        if (count > bestCount) {
          best = attr;
          bestCount = count;
        }
      }
      clearing = this.blocks.filter((b) => b.id === trigger.id || (best !== null && b.attribute === best));
      cause = "prism";
      chainDepth = 1;
      groupSize = clearing.length;
    } else {
      const group = findGroup(this.blocks, trigger, columns, rows);
      const direct = group.length >= this.config.chain.directClearMin ? group : [trigger];
      const garbage = findAdjacentGarbage(this.blocks, direct, columns, rows);
      clearing = [...direct, ...garbage];
      cause = "direct";
      chainDepth = direct.length >= this.config.chain.directClearMin ? 1 : 0;
      groupSize = direct.length;
    }

    this.startResolving(clearing, chainDepth, cause, groupSize);
  }

  private startResolving(
    clearing: Block[],
    chainDepth: number,
    cause: ClearCause,
    groupSize: number,
  ): void {
    this.resolving = {
      stage: "hitstop",
      stageMsLeft: this.config.chain.hitStopMs,
      chainDepth,
      clearingBlocks: clearing,
      largestGroupSize: groupSize,
      cause,
      fromBurst: cause === "burst",
      coloredCleared: 0,
      garbageDestroyed: 0,
      maxGroupSize: groupSize,
      startedInDanger: this.danger,
      arrivedIds: new Set(),
    };
    this.releaseSelection(clearing);
  }

  private stepResolving(): void {
    const resolving = this.resolving;
    if (!resolving) return;
    const { columns, visibleRows } = this.config;
    const rows = visibleRows + 2;

    if (resolving.stage === "hitstop") {
      const gained = this.applyClearScore(resolving.clearingBlocks, !resolving.fromBurst);
      this.trackClearTotals(resolving, resolving.clearingBlocks);
      this.emit({
        type: "blocksCleared",
        blocks: resolving.clearingBlocks.map(toClearedInfo),
        chain: resolving.chainDepth,
        largestGroupSize: resolving.largestGroupSize,
        cause: resolving.cause,
        scoreGained: gained,
      });
      resolving.stage = "clearing";
      resolving.stageMsLeft = this.config.chain.stepMs;
      return;
    }

    if (resolving.stage === "clearing") {
      const clearingIds = new Set(resolving.clearingBlocks.map((b) => b.id));
      this.blocks = this.blocks.filter((b) => !clearingIds.has(b.id));
      for (const id of clearingIds) this.automatons.delete(id);
      this.chargedIds = this.chargedIds.filter((id) => !clearingIds.has(id));
      applyGravity(this.blocks, columns);
      this.invalidateChainPreviews();
      resolving.stage = "falling";
      resolving.stageMsLeft = this.config.chain.fallMs;
      return;
    }

    // falling → 自動連鎖判定
    const arrived = resolving.arrivedIds;
    const settled =
      arrived && arrived.size > 0 ? this.blocks.filter((b) => !arrived.has(b.id)) : this.blocks;
    const groups = findAutoGroups(settled, this.config.chain.autoClearMin, columns, rows);
    if (groups.length > 0 && resolving.chainDepth < this.config.chain.maxSteps) {
      const cleared = groups.flat();
      const garbage = findAdjacentGarbage(this.blocks, cleared, columns, rows);
      const newDepth = resolving.chainDepth + 1;
      resolving.chainDepth = newDepth;
      resolving.clearingBlocks = [...cleared, ...garbage];
      resolving.largestGroupSize = Math.max(...groups.map((g) => g.length));
      resolving.maxGroupSize = Math.max(resolving.maxGroupSize, resolving.largestGroupSize);
      resolving.cause = "auto";
      this.releaseSelection(resolving.clearingBlocks);
      this.invalidateChainPreviews();

      if (newDepth >= this.config.chain.bigChainDepth) {
        // 大連鎖スローモー(D-051): 「魅せる」ために一瞬の間(拡張ヒットストップ)を挟んでから
        // 確定させる。決定論を壊さないよう、実時間の進み方(sim time比)自体は一切変えず、
        // ヒットストップの長さをconfig値のみから計算する。反映(スコア加算・イベント発火)は
        // 既存の"hitstop"ステージ処理(このメソッド冒頭)がそのまま行う。
        resolving.stage = "hitstop";
        resolving.stageMsLeft = this.bigChainHitStopMs(newDepth);
        return;
      }

      const gained = this.applyClearScore(resolving.clearingBlocks, !resolving.fromBurst);
      this.trackClearTotals(resolving, resolving.clearingBlocks);
      this.emit({
        type: "blocksCleared",
        blocks: resolving.clearingBlocks.map(toClearedInfo),
        chain: resolving.chainDepth,
        largestGroupSize: resolving.largestGroupSize,
        cause: "auto",
        scoreGained: gained,
      });
      resolving.stage = "clearing";
      resolving.stageMsLeft = this.config.chain.stepMs;
      return;
    }

    // 連鎖終了 → 攻撃力を計算
    const depth = resolving.chainDepth;
    const startedInDanger = resolving.startedInDanger === true;
    let chainScore = 0;
    if (depth > 0) {
      chainScore = this.applyFeverMultiplier(depth * depth * this.config.score.chainSquareWeight);
      this.score += chainScore;
      if (depth > this.maxChain) this.maxChain = depth;
      if (!resolving.fromBurst) {
        this.addGauge(depth * this.config.special.gaugePerChainDepth);
      }
      if (depth >= this.config.fever.triggerChainDepth) {
        this.triggerFever();
      }
    }

    const attack = this.config.attack;
    const basePower =
      resolving.coloredCleared + resolving.garbageDestroyed * attack.garbageDestroyedWeight;
    const chainBonus = attack.chainBonus[Math.min(depth, attack.chainBonus.length - 1)] ?? 0;
    const simultaneousBonus = Math.max(
      0,
      resolving.maxGroupSize - attack.simultaneousBaseline,
    );
    const perfectBonus =
      this.perfectStreak >= attack.perfectStreakThreshold ? attack.perfectBonus : 0;
    const attackPower =
      depth > 0 ? basePower + chainBonus + simultaneousBonus + perfectBonus : basePower * 0.5;
    const garbageCount = Math.min(
      attack.sendCap,
      Math.floor(attackPower / attack.garbageDivisor),
    );

    this.resolving = null;
    this.emit({ type: "chainFinished", depth, attackPower, garbageCount, scoreGained: chainScore });

    // 全消しボーナス。通常モードは次の行を早め、スコアアタックは満杯盤面を即時補充する。
    if (this.blocks.length === 0) {
      const bonus = this.applyFeverMultiplier(this.config.special.allClearBonus);
      this.score += bonus;
      this.addGauge(this.config.special.allClearGauge);
      this.emit({ type: "allClear", bonus });
      if (this.refillRowsOnAllClear !== null) {
        this.generateInitialBoard(this.refillRowsOnAllClear, this.includeRefillSpecials);
      } else {
        this.riseTimerMs = Math.min(this.riseTimerMs, 600);
      }
    }
    // 盤面変化後の危険状態を確定してからCLUTCH CLEARを判定する。これにより、
    // dangerChangedとclutchClearの順序が毎回同じになり、1つの解決につき一度だけ発火する。
    this.updateDanger();
    if (
      this.enableClutchClear &&
      startedInDanger &&
      depth >= this.config.chain.clutchClearMinDepth &&
      !this.danger
    ) {
      this.clutchClearCount += 1;
      this.emit({ type: "clutchClear", depth });
    }
    this.startNextQueued();
  }

  /** 消去の途中で待たせていた落下・TYPE BURST・打ち終えたブロックを、続けて処理する(D-149) */
  private startNextQueued(): void {
    if (this.chargedIds.length === 0 && !this.burstQueued) return;
    if (!this.frozen && !this.toppedOut) {
      this.advanceGarbageDrop(0);
      // 打ち終えた言葉が残っているのに、その直前の落下で終わりにはしない
      const full = highestRow(this.blocks) >= this.config.visibleRows - 1;
      if (!this.toppedOut && !this.pauseRise && !full) this.advanceRise(0);
    }
    if (this.burstQueued) {
      this.burstQueued = false;
      if (this.triggerBurst()) return;
    }
    while (this.chargedIds.length > 0) {
      const id = this.chargedIds.shift()!;
      const block = this.blocks.find((b) => b.id === id);
      if (block) {
        this.detonate(block);
        return;
      }
    }
  }

  private trackClearTotals(resolving: ResolvingState, blocks: readonly Block[]): void {
    for (const block of blocks) {
      if (block.kind === "garbage") resolving.garbageDestroyed += 1;
      else resolving.coloredCleared += 1;
    }
  }

  private applyClearScore(blocks: readonly Block[], fillGauge: boolean): number {
    let gained = 0;
    for (const block of blocks) {
      if (block.kind === "garbage") gained += this.config.score.perGarbageBlock;
      else if (block.kind === "bomb" || block.kind === "prism") {
        gained += this.config.score.perSpecialBlock;
      } else gained += this.config.score.perColoredBlock;
      if (fillGauge) this.addGauge(this.config.special.gaugePerBlock);
    }
    gained = this.applyFeverMultiplier(gained);
    this.score += gained;
    return gained;
  }

  /** 大連鎖スローモー(D-051)の拡張ヒットストップ時間(ms)。深さに応じて伸び、上限で頭打ちにする */
  private bigChainHitStopMs(depth: number): number {
    const { bigChainDepth, bigChainHitStopMs, bigChainHitStopStepMs, bigChainHitStopMaxMs } =
      this.config.chain;
    const extra = Math.max(0, depth - bigChainDepth) * bigChainHitStopStepMs;
    return Math.min(bigChainHitStopMaxMs, bigChainHitStopMs + extra);
  }

  // ------------------------------------------------------------------
  // 妨害
  // ------------------------------------------------------------------

  /** 相手からの攻撃を予告付きで受け取る */
  receiveGarbage(count: number): void {
    if (count <= 0 || this.frozen) return;
    this.incoming.push({ count, msLeft: this.config.garbage.dropDelayMs });
    this.emit({ type: "garbageIncoming", count });
  }

  /** 自分の攻撃で着弾待ちを相殺する。残った攻撃数を返す */
  cancelIncoming(attackCount: number): number {
    let remaining = attackCount;
    let cancelled = 0;
    while (remaining > 0 && this.incoming.length > 0) {
      const head = this.incoming[0]!;
      const used = Math.min(head.count, remaining);
      head.count -= used;
      remaining -= used;
      cancelled += used;
      if (head.count === 0) this.incoming.shift();
    }
    if (cancelled > 0) {
      this.emit({ type: "garbageCancelled", count: cancelled });
    }
    return remaining;
  }

  recordGarbageSent(count: number): void {
    if (count <= 0) return;
    this.garbageSentTotal += count;
    this.emit({ type: "garbageSent", count });
  }

  private landGarbage(count: number): void {
    const capped = Math.min(count, this.config.garbage.landCapPerDrop);
    const columns = this.rng.shuffle(
      Array.from({ length: this.config.columns }, (_, i) => i),
    );
    let landed = 0;
    for (let i = 0; i < capped; i++) {
      const col = columns[i % columns.length]!;
      let top = -1;
      for (const b of this.blocks) {
        if (b.col === col && b.row > top) top = b.row;
      }
      const row = top + 1;
      if (row >= this.config.visibleRows) {
        this.markToppedOut();
        break;
      }
      const phrase = this.pickGarbagePhrase();
      this.blocks.push({
        id: this.nextBlockId++,
        kind: "garbage",
        attribute: null,
        phraseId: phrase.id,
        displayText: phrase.displayText,
        readingKana: phrase.readingKana,
        row,
        col,
      });
      landed += 1;
    }
    if (landed > 0) {
      this.emit({ type: "garbageLanded", count: landed });
      // ガベージの着弾は既存ブロックへ新しいブロックを積むだけで、
      // 盤面上の既存ブロックのID・座標・入力対象は変わらない。
      // 入力中の候補/ロック/オートマトンをリセットすると、打鍵途中の
      // 単語が突然解除されるため、選択状態はそのまま保持する。
      this.invalidateChainPreviews();
      this.updateDanger();
    }
  }

  get pendingIncoming(): number {
    return this.incoming.reduce((sum, g) => sum + g.count, 0);
  }

  // ------------------------------------------------------------------
  // 新規行の落下・盤面生成
  // ------------------------------------------------------------------

  /**
   * 新しい行を上から降らせる。各列の山の一番上に1個ずつ積まれる。
   * 積み先が盤面上端を超えた列があればトップアウト。
   */
  private dropRow(): void {
    const { columns, visibleRows } = this.config;
    const heights: number[] = new Array<number>(columns).fill(0);
    for (const b of this.blocks) {
      if (b.row + 1 > heights[b.col]!) heights[b.col] = b.row + 1;
    }

    // 特殊ブロックは盤面全体でボム1個・プリズム1個までに制限する(D-019)。
    // 既に盤面にある場合はロールを消費するだけで通常ブロックへフォールバックし、
    // もう片方の出現確率を誤って底上げしないようにする。
    let hasBomb = this.blocks.some((b) => b.kind === "bomb");
    let hasPrism = this.blocks.some((b) => b.kind === "prism");

    const rowAttrs: (Attribute | null)[] = [];
    const firstNewBlock = this.blocks.length;
    let specialPlaced = false;
    for (let col = 0; col < columns; col++) {
      const row = heights[col]!;
      if (row >= visibleRows) {
        this.markToppedOut();
        return;
      }
      // 特殊ブロック(1行に最大1個、かつ盤面全体で種類ごとに最大1個)
      if (!specialPlaced) {
        const roll = this.rng.next();
        if (roll < this.config.special.bombChance) {
          if (!hasBomb) {
            specialPlaced = true;
            hasBomb = true;
            rowAttrs.push(null);
            // 通常ブロックと同じ Tier 分布から選ぶ(短文固定を廃止、D-019)
            this.pushBlock("bomb", null, this.pickPhrase(), row, col);
            continue;
          }
        } else if (roll < this.config.special.bombChance + this.config.special.prismChance) {
          if (!hasPrism) {
            specialPlaced = true;
            hasPrism = true;
            rowAttrs.push(null);
            this.pushBlock("prism", null, this.pickPhrase(), row, col);
            continue;
          }
        }
      }
      const attr = this.pickRowAttribute(rowAttrs);
      rowAttrs.push(attr);
      this.pushBlock("normal", attr, this.pickPhrase(), row, col);
    }
    if (this.resolving) {
      for (const block of this.blocks.slice(firstNewBlock)) this.resolving.arrivedIds.add(block.id);
    }
    if (this.chainFriendlyDrops) this.improveDroppedRow(firstNewBlock);
    this.invalidateChainPreviews();
    // 行の追加は既存ブロックを移動・削除しないため、入力中の対象を
    // 継続する。candidateIds は追加前に作られたID集合のままなので、
    // 新しい行のブロックが途中の候補へ紛れ込むこともない。
    this.emit({ type: "rowDropped" });
    this.updateDanger();
  }

  private markToppedOut(): void {
    if (this.toppedOut) return;
    this.toppedOut = true;
    this.emit({ type: "toppedOut" });
  }

  private pushBlock(
    kind: Block["kind"],
    attribute: Attribute | null,
    phrase: JapanesePhrase,
    row: number,
    col: number,
  ): void {
    this.blocks.push({
      id: this.nextBlockId++,
      kind,
      attribute,
      phraseId: phrase.id,
      displayText: phrase.displayText,
      readingKana: phrase.readingKana,
      row,
      col,
    });
  }

  private pickRowAttribute(previous: readonly (Attribute | null)[]): Attribute {
    const shuffled = this.rng.shuffle(ATTRIBUTES);
    for (const attr of shuffled) {
      let run = 1;
      for (let i = previous.length - 1; i >= 0 && previous[i] === attr; i--) {
        run += 1;
      }
      if (run < 4) return attr;
    }
    return shuffled[0]!;
  }

  /** 元の行と候補2行だけを比較。既存ブロックや入力中の言葉は変えない。 */
  private improveDroppedRow(firstNewBlock: number): void {
    const added = this.blocks.slice(firstNewBlock);
    const existing = this.blocks.slice(0, firstNewBlock);
    // 一度の落下だけで無制限に最適化しない。小さな選択肢を増やす補助に留める。
    const quality = (): number => {
      let depth = 0;
      let opportunities = 0;
      for (const block of this.blocks) {
        if (block.kind !== "normal") continue;
        const preview = this.predictChain(block, this.config.visibleRows + 2);
        depth = Math.max(depth, preview.predictedDepth);
        if (preview.predictedDepth >= 2) opportunities++;
      }
      return depth * 100 + Math.min(opportunities, 99);
    };
    let best = added.map(b => b.attribute);
    let bestQuality = quality();
    for (let attempt = 0; attempt < 2; attempt++) {
      this.blocks = [...existing];
      const attributes: (Attribute | null)[] = [];
      for (const block of added) {
        if (block.kind === "normal") {
          block.attribute = this.pickChainFriendlyAttribute(block.row, block.col, attributes);
        }
        attributes.push(block.attribute);
        this.blocks.push(block);
      }
      const candidateQuality = quality();
      if (candidateQuality > bestQuality) {
        bestQuality = candidateQuality;
        best = added.map(b => b.attribute);
      }
    }
    added.forEach((block, i) => { block.attribute = best[i]!; });
  }

  /**
   * 色を確定させるのではなく重み付けする。小グループを育て、1段違いの
   * 同色を落下後につなげやすくする。巨大な同色塊や横一色には寄せない。
   * 特殊ブロック・語句・落下周期・入力対象には触れない。
   */
  private pickChainFriendlyAttribute(row: number, col: number, previous: readonly (Attribute | null)[]): Attribute {
    const weighted = ATTRIBUTES.map((attribute) => {
      let run = 1;
      for (let i = previous.length - 1; i >= 0 && previous[i] === attribute; i--) run++;
      if (run >= 4) return { attribute, weight: 0 };
      const probe: Block = {
        id: -1, kind: "normal", attribute, row, col,
        phraseId: "", displayText: "", readingKana: "",
      };
      const size = findGroup([...this.blocks, probe], probe, this.config.columns, this.config.visibleRows).length;
      // 全色に機会を残しつつ、2〜4個のまとまりを作りやすくする。
      let weight = size >= 2 && size <= 4 ? 4 : size > 5 ? 0.5 : 1;
      // 下の1個を消すとつながる縦/横の段差。起点を選ぶ楽しさを残す。
      const bridge = this.blocks.some((b) => b.kind === "normal" && b.attribute === attribute && (
        (b.col === col && b.row === row - 2) ||
        (Math.abs(b.col - col) === 1 && b.row === row - 1)
      ));
      if (bridge && size <= 4) weight += 3;
      return { attribute, weight };
    });
    let roll = this.rng.next() * weighted.reduce((sum, item) => sum + item.weight, 0);
    for (const item of weighted) {
      roll -= item.weight;
      if (roll < 0) return item.attribute;
    }
    return weighted.find((item) => item.weight > 0)!.attribute;
  }

  private generateInitialBoard(rows: number, includeSpecials: boolean): void {
    const { columns, visibleRows } = this.config;
    const cellCount = rows * columns;
    const specialSlots = new Map<number, "bomb" | "prism">();
    if (includeSpecials && cellCount >= 2) {
      const bombSlot = this.rng.int(cellCount);
      let prismSlot = this.rng.int(cellCount - 1);
      if (prismSlot >= bombSlot) prismSlot += 1;
      specialSlots.set(bombSlot, "bomb");
      specialSlots.set(prismSlot, "prism");
    }

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const phrase = this.pickPhrase();
        const specialKind = specialSlots.get(row * columns + col);
        if (specialKind) {
          this.pushBlock(specialKind, null, phrase, row, col);
          continue;
        }
        const block: Block = {
          id: this.nextBlockId++,
          kind: "normal",
          attribute: "fire",
          phraseId: phrase.id,
          displayText: phrase.displayText,
          readingKana: phrase.readingKana,
          row,
          col,
        };
        const shuffled = this.rng.shuffle(ATTRIBUTES);
        let chosen: Attribute = shuffled[0]!;
        for (const attr of shuffled) {
          block.attribute = attr;
          const group = findGroup([...this.blocks, block], block, columns, visibleRows);
          if (group.length < this.config.chain.autoClearMin) {
            chosen = attr;
            break;
          }
        }
        block.attribute = chosen;
        this.blocks.push(block);
      }
    }
    this.invalidateChainPreviews();
  }

  private pickPhrase(forceTier?: PhraseTier): JapanesePhrase {
    const usedIds = new Set(this.blocks.map((b) => b.phraseId));
    const usedFirstKeys = new Set(
      this.blocks.map((b) => this.firstKeyOf(b.phraseId, b.readingKana)),
    );
    const tier = forceTier ?? this.pickTier();

    let pool = this.phrasePool.filter((p) => p.tier === tier && !usedIds.has(p.id));
    if (pool.length === 0) {
      pool = this.phrasePool.filter((p) => !usedIds.has(p.id));
    }
    if (pool.length === 0) {
      pool = [...this.phrasePool];
    }

    const freshPool = pool.filter((phrase) => !this.recentPhraseIds.includes(phrase.id));
    if (freshPool.length > 0) pool = freshPool;

    const choose = (phrase: JapanesePhrase): JapanesePhrase => {
      this.recentPhraseIds.push(phrase.id);
      if (this.recentPhraseIds.length > 24) this.recentPhraseIds.shift();
      return phrase;
    };

    // ランダムな開始位置から全候補を1周し、入力列が別ブロックの完成形と
    // 前方一致する語を除外する。「か」と「かき」のような組み合わせで、
    // 長い方を狙っても短い方が先に消えてしまう干渉を防ぐ(D-065)。
    const start = this.rng.int(pool.length);
    let safeFallback: JapanesePhrase | null = null;
    let safeCandidatesChecked = 0;
    for (let offset = 0; offset < pool.length; offset++) {
      const candidate = pool[(start + offset) % pool.length]!;
      if (this.hasTypingConflict(candidate.readingKana)) continue;
      if (safeFallback === null) safeFallback = candidate;
      const first = this.firstKeyOf(candidate.id, candidate.readingKana);
      if (!usedFirstKeys.has(first)) return choose(candidate);
      // 盤面に使える先頭キーは有限なので、全プールを走査してまで重複を
      // 避けようとしない。入力完成形の衝突回避は維持したまま、候補探索を抑える。
      safeCandidatesChecked += 1;
      if (safeCandidatesChecked >= 12) return choose(safeFallback);
    }
    return choose(safeFallback ?? pool[start]!);
  }

  private pickGarbagePhrase(): JapanesePhrase {
    const usedIds = new Set(this.blocks.map((b) => b.phraseId));
    const pool = this.garbagePool.filter((p) => !usedIds.has(p.id));
    const candidates = pool.length > 0 ? pool : this.garbagePool;
    const freshCandidates = candidates.filter((phrase) => !this.recentPhraseIds.includes(phrase.id));
    const preferred = freshCandidates.length > 0 ? freshCandidates : candidates;
    const start = this.rng.int(preferred.length);
    for (let offset = 0; offset < preferred.length; offset++) {
      const candidate = preferred[(start + offset) % preferred.length]!;
      if (!this.hasTypingConflict(candidate.readingKana)) return this.rememberPhrase(candidate);
    }
    return this.rememberPhrase(preferred[start]!);
  }

  private rememberPhrase(phrase: JapanesePhrase): JapanesePhrase {
    this.recentPhraseIds.push(phrase.id);
    if (this.recentPhraseIds.length > 24) this.recentPhraseIds.shift();
    return phrase;
  }

  private hasTypingConflict(readingKana: string): boolean {
    return this.blocks.some((block) =>
      TypingAutomaton.hasCompletionPrefixConflict(readingKana, block.readingKana),
    );
  }

  private pickTier(): PhraseTier {
    const ratio = this.config.tierRatio;
    const r = this.rng.next();
    if (r < ratio.micro) return "micro";
    if (r < ratio.micro + ratio.short) return "short";
    if (r < ratio.micro + ratio.short + ratio.standard) return "standard";
    return "long";
  }

  private firstKeyOf(phraseId: string, readingKana: string): string {
    let key = this.firstKeyCache.get(phraseId);
    if (key === undefined) {
      key = new TypingAutomaton(readingKana).getCanonicalRomaji().charAt(0);
      this.firstKeyCache.set(phraseId, key);
    }
    return key;
  }

  // ------------------------------------------------------------------
  // CHAIN VISION(読み取り専用の盤面予測)
  // ------------------------------------------------------------------

  private invalidateChainPreviews(): void {
    this.chainPreviewCache = null;
  }

  /** Chain Visionの結果を返す。呼び出しは乱数・スコア・ゲージを一切変更しない。 */
  getChainPreviews(): ChainPreview[] {
    if (!this.enableChainVision) return [];
    // 盤面の変更箇所では invalidateChainPreviews() を必ず呼ぶため、キャッシュヒット時に
    // 60ブロック分の署名作成やsortを繰り返さない。返却値はコピーして外部からキャッシュを
    // 書き換えられないようにする。
    if (this.chainPreviewCache !== null) {
      return this.chainPreviewCache.previews.map((preview) => ({ ...preview }));
    }

    const rows = this.config.visibleRows + 2;
    const previews: ChainPreview[] = [];
    for (const block of this.blocks) {
      if (block.kind === "garbage") continue;
      const preview = this.predictChain(block, rows);
      // Chain Visionは「次に作れる連鎖」を示すための機能なので、通常ブロックの
      // 単独消去(predictedDepth=0)は候補に含めない。3個以上の直接消去は
      // predictedDepth=1、ボム／プリズムも最初の特殊効果を1段目として
      // predictedDepth=1になる。特殊ブロックを候補から外すと、見どころである
      // 一手の判断を隠してしまうため、ここでは通常どおり残す。
      if (preview.predictedDepth >= 1) previews.push(preview);
    }

    const kindPriority: Record<ChainPreview["kind"], number> = {
      normal: 0,
      bomb: 1,
      prism: 2,
    };
    previews.sort(
      (a, b) =>
        b.predictedDepth - a.predictedDepth ||
        b.predictedClearedCount - a.predictedClearedCount ||
        b.directGroupSize - a.directGroupSize ||
        kindPriority[b.kind] - kindPriority[a.kind] ||
        a.row - b.row ||
        a.col - b.col ||
        a.blockId - b.blockId,
    );

    const top = previews.slice(0, 3);
    this.chainPreviewCache = { previews: top };
    return top.map((preview) => ({ ...preview }));
  }

  private predictChain(origin: Block, rows: number): ChainPreview {
    const columns = this.config.columns;
    let blocks = this.blocks.map((block) => ({ ...block }));
    const trigger = blocks.find((block) => block.id === origin.id)!;
    let direct: Block[];
    let predictedDepth: number;

    if (trigger.kind === "bomb") {
      direct = blocks.filter(
        (block) =>
          Math.abs(block.row - trigger.row) <= 1 && Math.abs(block.col - trigger.col) <= 1,
      );
      predictedDepth = 1;
    } else if (trigger.kind === "prism") {
      const counts = new Map<Attribute, number>();
      for (const block of blocks) {
        if (block.attribute !== null) {
          counts.set(block.attribute, (counts.get(block.attribute) ?? 0) + 1);
        }
      }
      let best: Attribute | null = null;
      let bestCount = 0;
      for (const attribute of ATTRIBUTES) {
        const count = counts.get(attribute) ?? 0;
        if (count > bestCount) {
          best = attribute;
          bestCount = count;
        }
      }
      direct = blocks.filter(
        (block) => block.id === trigger.id || (best !== null && block.attribute === best),
      );
      predictedDepth = 1;
    } else {
      const group = findGroup(blocks, trigger, columns, rows);
      direct = group.length >= this.config.chain.directClearMin ? group : [trigger];
      predictedDepth = group.length >= this.config.chain.directClearMin ? 1 : 0;
    }

    const directWithGarbage =
      trigger.kind === "normal"
        ? [...direct, ...findAdjacentGarbage(blocks, direct, columns, rows)]
        : direct;
    const directGroupSize = direct.length;
    const firstClearing = this.uniqueBlocks(directWithGarbage);
    let predictedClearedCount = firstClearing.length;
    blocks = blocks.filter((block) => !firstClearing.some((cleared) => cleared.id === block.id));
    applyGravity(blocks, columns);

    while (predictedDepth < this.config.chain.maxSteps) {
      const groups = findAutoGroups(blocks, this.config.chain.autoClearMin, columns, rows);
      if (groups.length === 0) break;
      const auto = this.uniqueBlocks([
        ...groups.flat(),
        ...findAdjacentGarbage(blocks, groups.flat(), columns, rows),
      ]);
      if (auto.length === 0) break;
      predictedDepth += 1;
      predictedClearedCount += auto.length;
      blocks = blocks.filter((block) => !auto.some((cleared) => cleared.id === block.id));
      applyGravity(blocks, columns);
    }

    return {
      blockId: origin.id,
      kind: origin.kind as Exclude<Block["kind"], "garbage">,
      attribute: origin.attribute,
      row: origin.row,
      col: origin.col,
      predictedDepth,
      directGroupSize,
      predictedClearedCount,
    };
  }

  private uniqueBlocks(blocks: readonly Block[]): Block[] {
    const seen = new Set<number>();
    const unique: Block[] = [];
    for (const block of blocks) {
      if (seen.has(block.id)) continue;
      seen.add(block.id);
      unique.push(block);
    }
    return unique;
  }

  // ------------------------------------------------------------------
  // 状態出力
  // ------------------------------------------------------------------

  private updateDanger(): void {
    const nowDanger = this.dangerEnabled && highestRow(this.blocks) >= this.config.dangerRow;
    if (nowDanger !== this.danger) {
      this.danger = nowDanger;
      this.emit({ type: "dangerChanged", danger: nowDanger });
    }
  }

  /** 進行中の連鎖を即時解決する(試合終了時) */
  flushResolving(): void {
    let guard = 0;
    while (this.resolving && guard < 200) {
      this.stepResolving();
      guard += 1;
    }
  }

  getSnapshot(): PlayerSnapshot {
    const clearingIds = new Set(
      this.resolving && this.resolving.stage !== "hitstop"
        ? this.resolving.clearingBlocks.map((b) => b.id)
        : [],
    );
    const chargedIds = new Set(this.chargedIds);
    const views: BlockView[] = this.blocks.map((block) => {
      let state: BlockView["state"] = "idle";
      if (clearingIds.has(block.id)) state = "clearing";
      else if (chargedIds.has(block.id)) state = "charged";
      else if (block.id === this.lockedId) state = "locked";
      else if (this.candidateIds?.has(block.id)) state = "candidate";
      const automaton =
        state === "locked" || state === "candidate" ? this.automatons.get(block.id) : undefined;
      return {
        id: block.id,
        kind: block.kind,
        attribute: block.attribute,
        displayText: block.displayText,
        row: block.row,
        col: block.col,
        state,
        progress: automaton ? automaton.getProgress() : 0,
      };
    });

    const lockedAutomaton = this.lockedId !== null ? this.automatons.get(this.lockedId) : undefined;
    const anyCandidate =
      this.candidateIds && this.candidateIds.size > 0
        ? this.automatons.get([...this.candidateIds][0]!)
        : undefined;
    const lockedBlock = this.blocks.find((b) => b.id === this.lockedId);

    return {
      score: this.score,
      blocks: views,
      lockedBlockId: this.lockedId,
      candidateBlockIds: this.candidateIds ? [...this.candidateIds] : [],
      targetDisplayText: lockedBlock?.displayText ?? null,
      typedRomaji: lockedAutomaton?.getTypedRomaji() ?? anyCandidate?.getTypedRomaji() ?? "",
      remainingRomaji: lockedAutomaton?.getRemainingRomaji() ?? "",
      resolving: this.resolving !== null,
      currentChain: this.resolving?.chainDepth ?? 0,
      maxChain: this.maxChain,
      kpm: this.elapsedMs >= 1000 ? (this.correctKeys / (this.elapsedMs / 1000)) * 60 : 0,
      accuracy:
        this.correctKeys + this.wrongKeys === 0
          ? 1
          : this.correctKeys / (this.correctKeys + this.wrongKeys),
      danger: this.danger,
      toppedOut: this.toppedOut,
      risePressure: Math.min(
        1,
        Math.max(0, 1 - this.riseTimerMs / this.currentRiseInterval()),
      ),
      riseWarningActive: this.riseWarningIssued,
      riseMsLeft: Math.max(0, this.riseTimerMs),
      // 既存UI向けのgaugeは従来どおり0〜1に固定し、生値はburstChargeで公開する。
      gauge: Math.min(1, this.gauge / this.config.special.gaugeMax),
      burstReady: this.burstReady,
      perfectStreak: this.perfectStreak,
      incomingGarbage: this.pendingIncoming,
      garbageSentTotal: this.garbageSentTotal,
      bigChainImpact:
        this.resolving !== null &&
        this.resolving.stage === "hitstop" &&
        this.resolving.chainDepth >= this.config.chain.bigChainDepth,
      feverActive: this.feverActive,
      feverMsLeft: this.feverMsLeft,
      feverDurationMs: this.config.fever.durationMs,
      chainPreviews: this.getChainPreviews(),
      burstOverchargeEnabled: this.enableBurstOvercharge,
      burstCharge: this.gauge,
      burstTier: this.getCurrentBurstTier(),
      feverTriggerChainDepth: this.config.fever.triggerChainDepth,
      feverScoreMultiplier: this.config.fever.scoreMultiplier,
    };
  }

  getSummary(): PlayerSummary {
    const seconds = Math.max(1, this.elapsedMs / 1000);
    return {
      score: this.score,
      maxChain: this.maxChain,
      kpm: Math.round((this.correctKeys / seconds) * 60),
      accuracy:
        this.correctKeys + this.wrongKeys === 0
          ? 1
          : this.correctKeys / (this.correctKeys + this.wrongKeys),
      phraseCount: this.phraseCount,
      perfectPhraseCount: this.perfectPhraseCount,
      correctKeyCount: this.correctKeys,
      incorrectKeyCount: this.wrongKeys,
      garbageSent: this.garbageSentTotal,
      burstCount: this.burstCount,
      clutchClearCount: this.clutchClearCount,
      maxBurstTier: this.maxBurstTier,
      analysis: this.computeAnalysis(),
    };
  }

  /**
   * 打鍵ログからタイピング分析を集計する(D-048)。
   * キーごとのミス率・平均打鍵間隔を計算し、苦手なキーを抽出する。
   */
  private computeAnalysis(): TypingAnalysis {
    const total = this.keyLog.length;
    const correct = this.keyLog.filter((e) => e.correct).length;
    const incorrect = total - correct;

    const correctIntervals: number[] = [];
    let prevCorrectAt: number | null = null;

    const perKey = new Map<string, { correct: number; incorrect: number; intervals: number[] }>();
    for (const e of this.keyLog) {
      const stat = perKey.get(e.key) ?? { correct: 0, incorrect: 0, intervals: [] };
      if (e.correct) {
        stat.correct += 1;
        if (prevCorrectAt !== null) {
          const interval = e.atMs - prevCorrectAt;
          stat.intervals.push(interval);
          correctIntervals.push(interval);
        }
        prevCorrectAt = e.atMs;
      } else {
        stat.incorrect += 1;
      }
      perKey.set(e.key, stat);
    }

    const average = (values: number[]): number =>
      values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;

    const keyStats: KeyStat[] = [...perKey.entries()]
      .map(([key, s]) => ({
        key,
        correct: s.correct,
        incorrect: s.incorrect,
        missRate: s.correct + s.incorrect === 0 ? 0 : s.incorrect / (s.correct + s.incorrect),
        avgIntervalMs: average(s.intervals),
      }))
      .sort((a, b) => a.key.localeCompare(b.key));

    const MIN_ATTEMPTS_FOR_WEAK = 3;
    const weakKeys = [...keyStats]
      .filter((k) => k.correct + k.incorrect >= MIN_ATTEMPTS_FOR_WEAK && k.incorrect > 0)
      .sort((a, b) => b.missRate - a.missRate || b.avgIntervalMs - a.avgIntervalMs)
      .slice(0, 8);

    // 前半/後半(D-049): 経過時間の中間点で打鍵ログを二分し、疲れ・急ぎによる崩れを検出する
    const segment = (events: readonly { key: string; correct: boolean; atMs: number }[]): PaceSegment => {
      const segCorrect = events.filter((e) => e.correct);
      const segIntervals: number[] = [];
      for (let i = 1; i < segCorrect.length; i++) {
        segIntervals.push(segCorrect[i]!.atMs - segCorrect[i - 1]!.atMs);
      }
      return {
        keystrokes: events.length,
        accuracy: events.length === 0 ? 1 : segCorrect.length / events.length,
        avgIntervalMs: average(segIntervals),
      };
    };
    const allTimes = this.keyLog.map((e) => e.atMs);
    const minMs = allTimes.length === 0 ? 0 : Math.min(...allTimes);
    const maxMs = allTimes.length === 0 ? 0 : Math.max(...allTimes);
    const midMs = (minMs + maxMs) / 2;
    const firstHalf = segment(this.keyLog.filter((e) => e.atMs <= midMs));
    const secondHalf = segment(this.keyLog.filter((e) => e.atMs > midMs));

    // 手・指ごとの集計(D-049: 個別キーより上位の単位で苦手を示す)
    const handAgg = new Map<"left" | "right", { correct: number; incorrect: number }>();
    const fingerAgg = new Map<string, { correct: number; incorrect: number }>();
    for (const k of keyStats) {
      const hand = handOfKey(k.key);
      if (hand) {
        const h = handAgg.get(hand) ?? { correct: 0, incorrect: 0 };
        h.correct += k.correct;
        h.incorrect += k.incorrect;
        handAgg.set(hand, h);
      }
      const finger = FINGER_OF_KEY[k.key];
      if (finger) {
        const f = fingerAgg.get(finger) ?? { correct: 0, incorrect: 0 };
        f.correct += k.correct;
        f.incorrect += k.incorrect;
        fingerAgg.set(finger, f);
      }
    }
    const handStats: HandStat[] = (["left", "right"] as const).map((hand) => {
      const h = handAgg.get(hand) ?? { correct: 0, incorrect: 0 };
      const attempts = h.correct + h.incorrect;
      return { hand, correct: h.correct, incorrect: h.incorrect, missRate: attempts === 0 ? 0 : h.incorrect / attempts };
    });
    const fingerStats: FingerStat[] = FINGER_ORDER.map((finger) => {
      const f = fingerAgg.get(finger) ?? { correct: 0, incorrect: 0 };
      const attempts = f.correct + f.incorrect;
      return {
        finger,
        label: FINGER_LABELS[finger]!,
        correct: f.correct,
        incorrect: f.incorrect,
        missRate: attempts === 0 ? 0 : f.incorrect / attempts,
      };
    });

    return {
      totalKeystrokes: total,
      correctKeystrokes: correct,
      incorrectKeystrokes: incorrect,
      accuracy: total === 0 ? 1 : correct / total,
      averageIntervalMs: average(correctIntervals),
      keyStats,
      weakKeys,
      firstHalf,
      secondHalf,
      handStats,
      fingerStats,
    };
  }

  /** CPU ドライバ用の読み取り専用ビュー */
  getBlocksReadonly(): readonly Block[] {
    // 配列だけでなく要素も複製し、呼び出し側の誤変更で盤面やChain Visionの
    // キャッシュ整合性を壊せないようにする。
    return this.blocks.map((block) => ({ ...block }));
  }

  get isResolving(): boolean {
    return this.resolving !== null;
  }

  private emit(event: GameEvent): void {
    this.events.push(event);
  }
}

function toClearedInfo(block: Block): ClearedBlockInfo {
  return {
    id: block.id,
    row: block.row,
    col: block.col,
    attribute: block.attribute,
    kind: block.kind,
  };
}

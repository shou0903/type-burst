import { ATTRIBUTES } from "@type-burst/game-core";
import type {
  Attribute,
  BlockView,
  GameEvent,
  GamePhase,
  PlayerSnapshot,
} from "@type-burst/game-core";
import { GARBAGE_PHRASES, PHRASES } from "@type-burst/phrase-content";
import { popDelays } from "./popTiming";
import { LED, LedField, type Rgb } from "./ledField";
import {
  ATTRIBUTE_CAPS,
  INK,
  PRISM_COLORS,
  capFace,
  capStyle,
  paintCap,
  paintLegend,
  roundRect,
  shapePath,
  type CapGeometry,
} from "./keycap";

/** 表示文 → 読みがな。表示文は phrase-content の検証で一意が保証されている。 */
const READING_BY_TEXT: ReadonlyMap<string, string> = new Map(
  [...PHRASES, ...GARBAGE_PHRASES].map((p) => [p.displayText, p.readingKana]),
);
const HAS_KANJI = /[㐀-鿿々〆ヶ]/;

/** HUDの「いま打っている言葉」に添える読みがな。漢字を含まない・読みが無い場合は null */
export function readingOf(displayText: string): string | null {
  if (!HAS_KANJI.test(displayText)) return null;
  const reading = READING_BY_TEXT.get(displayText);
  return reading && reading !== displayText ? reading : null;
}

export const BOARD_COLS = 6;
export const BOARD_ROWS = 10;
const DANGER_ROW = 8;

export interface RendererOptions {
  cellW: number;
  cellH: number;
  pad: number;
  /** ブロックに文章を描くか(CPUミニ盤面では false) */
  drawText: boolean;
  /** カウントダウン・GO・終了などのオーバーレイを描くか */
  overlays: boolean;
  /**
   * アトラクト/ヒーロー用。盤面の外へはみ出しやすい大きな演出文字を、
   * 論理キャンバス内に収めて描く。通常のゲーム盤面では指定しない。
   */
  popupBounds?: boolean;
  /** 左右の余白。飛んでいくキーが枠の外へ出られるよう、描画面だけを広げる */
  bleed?: number;
  /** 初回フレームに、盤面を見ただけで操作が伝わるヒントを描く */
  demoCue?: boolean;
}

export const MAIN_RENDERER_OPTIONS: RendererOptions = {
  cellW: 110,
  cellH: 80,
  pad: 26,
  drawText: true,
  overlays: true,
  bleed: 70,
};

export const MINI_RENDERER_OPTIONS: RendererOptions = {
  cellW: 34,
  cellH: 24,
  pad: 8,
  drawText: false,
  overlays: false,
};

/**
 * モバイル・ランディングページの「アトラクトモード」用(D-057)。
 * 375px幅程度のスマホ画面に収まる小さめの盤面で、かつ実際の文章が読める
 * 大きさ(drawText: true)を両立させる。カウントダウン等のオーバーレイは
 * ループ演出と無関係なので出さない。
 */
export const ATTRACT_RENDERER_OPTIONS: RendererOptions = {
  cellW: 48,
  cellH: 38,
  pad: 8,
  drawText: true,
  overlays: false,
  popupBounds: true,
  demoCue: true,
};

/**
 * PC版ホーム画面のヒーロー用(D-084)。実際の盤面をファーストビューの主役として
 * 見せるため、モバイル用(ATTRACT_RENDERER_OPTIONS)より一回り大きい。
 * canvasは実寸で描くため、CSSの拡大縮小によるぼやけが起きない。
 */
export const HERO_RENDERER_OPTIONS: RendererOptions = {
  cellW: 62,
  cellH: 48,
  pad: 10,
  drawText: true,
  overlays: false,
  popupBounds: true,
  demoCue: true,
};

/**
 * PC版ホーム画面の中央「実際のゲーム画面」用(D-120)。ヒーローより大きく、
 * 文字が実際のプレイに近い大きさで読める。
 */
export const FEED_RENDERER_OPTIONS: RendererOptions = {
  cellW: 82,
  cellH: 60,
  pad: 20,
  drawText: true,
  overlays: false,
  popupBounds: true,
  demoCue: true,
};

export function canvasSize(opts: RendererOptions): { w: number; h: number } {
  return {
    w: BOARD_COLS * opts.cellW + opts.pad * 2,
    h: BOARD_ROWS * opts.cellH + opts.pad * 2,
  };
}

export interface FrameMeta {
  phase: GamePhase;
  countdownMsLeft: number;
  elapsedMs: number;
  /** 終了時の大テキスト("FINISH!" / "YOU WIN!" / "YOU LOSE…")。null なら非表示 */
  endText: string | null;
  endColor?: string;
}

/**
 * 盤面の配色(D-151)。白いキーボードの枠、濃紺の板、4色のキー。
 * ライム=「次に打つもの・押せる操作」、赤=危険、琥珀=フィーバー。
 */
const UI = {
  plate: "#0D1330",
  plateDeep: "#080C20",
  ink: INK,
  cobalt: "#1238E8",
  sky: "#7FA0FF",
  lime: "#C6F432",
  red: "#FF4A3D",
  amber: "#FFB020",
  white: "#FFFFFF",
} as const;

/** ブロックの言葉。Windows標準のUD書体を優先し、小さくても読み間違えにくくする */
const JP_FONT = '"BIZ UDPGothic", "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif';
/** れんさ・全消しなど、大きな出来事だけに使う極太の書体 */
const SHOUT_FONT = '"Dela Gothic One", "BIZ UDPGothic", "Hiragino Sans", "Yu Gothic", sans-serif';
/** 数字と英字。Barlow Condensed が読み込めない環境では細めの標準書体で代える */
const NUM_FONT = '"Barlow Condensed", "Arial Narrow", "Arial", sans-serif';
/** SHOUT_FONT で描く文字。Web フォントを必要な字だけ先に読み込む */
const SHOUT_TEXT = "れんさナイスごう神わ伝説!全消しフィーバー終了あふれた勝ち負け…くいじゃま相殺レベルノーミス連続";

/**
 * プリズムが消す色。game-core と同じく、盤面でいちばん多い属性(同数なら ATTRIBUTES の順で先)。
 * 見た目の予告だけに使い、消去の判定には使わない。
 */
export function prismTargetOf(blocks: readonly BlockView[]): Attribute | null {
  const counts = new Map<Attribute, number>();
  for (const block of blocks) {
    if (block.attribute !== null) counts.set(block.attribute, (counts.get(block.attribute) ?? 0) + 1);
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
  return best;
}

/**
 * 演出用の粒子。spark=速度方向に伸びる光の筋 / shard=かけら / star=ノーミスのきらめき。
 * spark と shard はキーの下に描き、これから打つ言葉を隠さない(D-151)。
 */
type ParticleKind = "shard" | "spark" | "star";

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  rot: number;
  spin: number;
  gravity: number;
  drag: number;
}

const MAX_PARTICLES = 700;

/** 外れて飛んでいくキー */
interface FlyingCap {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  spin: number;
  flip: number;
  flipSpeed: number;
  age: number;
  life: number;
}

const MAX_FLYING = 48;

interface Sprite {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
}

const SPRITE_MARGIN = 6;
const MAX_SPRITES = 220;

let boardFontsRequested = false;

/**
 * Canvas の文字は、DOM で使われていない Web フォントの読み込みを自動では始めない。
 * 盤面で使う書体を明示的に読み込み、届くまでは代わりの書体で描く。
 */
function loadBoardFonts(): void {
  if (boardFontsRequested || typeof document === "undefined" || !document.fonts) return;
  boardFontsRequested = true;
  for (const spec of ['italic 800 64px "Barlow Condensed"', '700 32px "Barlow Condensed"']) {
    document.fonts.load(spec).catch(() => undefined);
  }
  document.fonts.load('400 64px "Dela Gothic One"', SHOUT_TEXT).catch(() => undefined);
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

/** れんさの深さに応じた掛け声。4れんさから付ける */
export function chainShout(chain: number): string | null {
  if (chain >= 10) return "伝説!!";
  if (chain >= 7) return "神わざ!!";
  if (chain === 6) return "すごすぎ!";
  if (chain === 5) return "すごい!";
  if (chain === 4) return "ナイス!";
  return null;
}

interface Popup {
  kind: "score" | "chain" | "chip" | "shout";
  text: string;
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  color: string;
  bg?: string;
  chain?: number;
  numeric?: boolean;
  /** 同じ tag の表示は、新しいものに置き換える */
  tag?: string;
}

interface Vec {
  x: number;
  y: number;
}

interface TextLayout {
  size: number;
  lines: string[];
}

/**
 * Popup のアニメーション拡大率を安全な横幅に制限する。
 *
 * Canvas の実際の文字幅と分離した純粋関数にしておくことで、狭いアトラクト盤面でも
 * 「文字が切れない」という契約をテストできる。maxWidth/measureWidth が不正な場合は
 * 元の拡大率をそのまま返し、メインゲームの描画挙動を変えない。
 */
export function constrainPopupScale(
  measuredWidth: number,
  desiredScale: number,
  maxWidth: number,
): number {
  if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) return desiredScale;
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return desiredScale;
  if (!Number.isFinite(desiredScale) || desiredScale <= 0) return 0;
  return Math.min(desiredScale, maxWidth / measuredWidth);
}

/** アトラクト/ヒーロー popup 用の安全な論理横幅を返す */
export function popupSafeWidth(canvasWidth: number, outerScale = 1, margin = 12): number {
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0) return 0;
  const safeScale = Number.isFinite(outerScale) && outerScale > 0 ? outerScale : 1;
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : 0;
  return Math.max(0, (canvasWidth - safeMargin * 2) / safeScale);
}

/**
 * 盤面の Canvas 描画。ゲームロジックは持たず、Snapshot と GameEvent だけを見る。
 * メイン盤面・CPU ミニ盤面・ホームの自動プレイ・結果画面の再生で共通に使う。
 */
export class BoardRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly opts: RendererOptions;
  private readonly w: number;
  private readonly h: number;
  private readonly dpr: number;
  private readonly bleed: number;
  /** 110px幅のマスを1とした縮尺 */
  private readonly k: number;
  private readonly leds = new LedField(BOARD_COLS, BOARD_ROWS);
  private readonly ledCanvas: HTMLCanvasElement;
  private readonly ledCtx: CanvasRenderingContext2D;
  private readonly ledImage: ImageData;
  private readonly caseLayer: HTMLCanvasElement;
  private readonly shadeLayer: HTMLCanvasElement;
  private readonly sprites = new Map<string, Sprite>();
  /** 直近に描いた盤面のブロック。消えたキーを飛ばすときに見た目を引く */
  private lastBlocks = new Map<number, BlockView>();
  private displayPos = new Map<number, Vec>();
  private particles: Particle[] = [];
  private flying: FlyingCap[] = [];
  private popups: Popup[] = [];
  private flashAlpha = 0;
  private flashColor = "#ffffff";
  private pulseMs = 0;
  private level = 1;
  /** 盤面にプリズムがあるとき、それが消す色(毎フレーム計算) */
  private prismTarget: Attribute | null = null;
  private firstDraw = true;
  private textCache = new Map<string, TextLayout>();
  private rubyCache = new Map<string, { text: string; size: number } | null>();
  reducedMotion = false;
  highContrast = false;
  fontScale = 1;
  /** 漢字を含む1行ブロックの上に読みがなを小さく添える(表示のみ) */
  showFurigana = true;
  /** 正しい打鍵直後、狙っているキーを一瞬押し込む残り時間 */
  private pressMs = 0;
  /** ミス直後、狙っているキーを赤く光らせる残り時間 */
  private missMs = 0;
  private lockAge = 0;
  private lockedId: number | null = null;
  private clearStart = new Map<number, number>();
  /** 直前に打ち終えたブロックの位置。消えるときの波の起点にする */
  private popOrigins = new Map<number, { row: number; col: number }>();
  /** 順番に外れるのを待っているキー(D-149) */
  private pendingPops: { delay: number; id: number; row: number; col: number; color: Rgb; chain: number; push: Vec }[] = [];
  private landing = new Map<number, number>();
  private falling = new Set<number>();
  /** 全消しの色の輪 */
  private rings: { age: number; life: number } | null = null;
  private sweep: { age: number; life: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, opts: RendererOptions) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D コンテキストを取得できません");
    this.ctx = ctx;
    this.opts = opts;
    this.k = opts.cellW / 110;
    const { w, h } = canvasSize(opts);
    this.w = w;
    this.h = h;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.bleed = opts.bleed ?? 0;
    canvas.width = (w + this.bleed * 2) * this.dpr;
    canvas.height = h * this.dpr;
    canvas.style.width = `${w + this.bleed * 2}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, this.bleed * this.dpr, 0);

    this.ledCanvas = document.createElement("canvas");
    this.ledCanvas.width = this.leds.width;
    this.ledCanvas.height = this.leds.height;
    this.ledCtx = this.ledCanvas.getContext("2d")!;
    this.ledImage = this.ledCtx.createImageData(this.leds.width, this.leds.height);
    this.caseLayer = this.paintLayer((c) => this.paintCase(c));
    this.shadeLayer = this.paintLayer((c) => this.paintShade(c));
    loadBoardFonts();
  }

  private paintLayer(paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
    const layer = document.createElement("canvas");
    layer.width = this.w * this.dpr;
    layer.height = this.h * this.dpr;
    const ctx = layer.getContext("2d")!;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    paint(ctx);
    return layer;
  }

  /**
   * 盤面の中身を丸ごと差し替えるとき(チュートリアルのステップ切り替え、再生のくり返し)に、
   * 前の盤面の余韻を持ち越さないためのリセット。
   */
  clearEffects(): void {
    this.particles = [];
    this.flying = [];
    this.popups = [];
    this.pendingPops = [];
    this.popOrigins.clear();
    this.flashAlpha = 0;
    this.lockedId = null;
    this.sweep = null;
    this.rings = null;
    this.landing.clear();
    this.falling.clear();
    this.leds.clear();
  }

  /** 次に描く盤面を、落下の動きなしでその場に置く */
  resetPositions(): void {
    this.displayPos.clear();
    this.clearStart.clear();
    this.lastBlocks.clear();
    this.firstDraw = true;
  }

  private cellX(col: number): number {
    return this.opts.pad + col * this.opts.cellW;
  }

  /** row 0 = 最下段 */
  private cellY(row: number): number {
    return this.opts.pad + (BOARD_ROWS - 1 - row) * this.opts.cellH;
  }

  // ------------------------------------------------------------------
  // イベント → 演出
  // ------------------------------------------------------------------

  onEvent(event: GameEvent): void {
    switch (event.type) {
      case "started":
        this.leds.wave(4.5, 2.5, LED.lime, 1, 14, 1.2);
        break;
      case "keyAccepted": {
        this.pressMs = 90;
        const block = this.lockedId === null ? undefined : this.lastBlocks.get(this.lockedId);
        if (block) {
          this.leds.pulse(block.row, block.col, LED.lime, 1);
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            this.leds.pulse(block.row + dr, block.col + dc, LED.lime, 0.45);
          }
        }
        break;
      }
      case "keyRejected":
        this.missMs = 200;
        break;
      case "targetLocked": {
        this.lockedId = event.blockId;
        this.lockAge = 0;
        const block = this.lastBlocks.get(event.blockId);
        if (block) this.leds.wave(block.row, block.col, LED.lime, 0.55, 9, 0.6);
        break;
      }
      case "blocksCleared":
        this.onCleared(event);
        break;
      case "phraseCompleted": {
        const done = this.lastBlocks.get(event.blockId);
        if (done) this.popOrigins.set(event.blockId, { row: done.row, col: done.col });
        if (event.perfect && !this.reducedMotion) {
          const pos = this.displayPos.get(event.blockId);
          if (pos) this.spawnSparkles(pos.x + this.opts.cellW / 2, pos.y + this.opts.cellH / 2);
        }
        // 毎回出すと盤面がうるさくなる。連続数はHUDにあるので、節目だけ知らせる
        if (event.perfect && this.opts.drawText && (event.streak === 3 || (event.streak >= 5 && event.streak % 5 === 0))) {
          this.chip(`ノーミス ${event.streak}連続`, 0.17, UI.lime, UI.ink, 1000, "perfect");
        }
        break;
      }
      case "rowDropped":
        this.leds.pulseRow(BOARD_ROWS - 1, LED.white, 0.8);
        break;
      case "burstFired":
        if (!this.reducedMotion) {
          this.flash(UI.lime, 0.5);
          this.sweep = { age: 0, life: 620 };
          for (let col = 0; col < BOARD_COLS; col += 2) this.leds.wave(0, col, LED.lime, 1.2, 16, 1.1);
        }
        this.shout("TYPE BURST!!", 0.4, UI.lime, 1150, 92, true);
        break;
      case "garbageLanded":
        this.chip(`じゃま +${event.count}`, 0.13, UI.red, UI.white, 900);
        break;
      case "garbageCancelled":
        this.chip(`相殺 ${event.count}`, 0.13, UI.lime, UI.ink, 800);
        break;
      case "allClear":
        if (!this.reducedMotion) {
          this.flash(UI.white, 0.3);
          this.leds.wave(4.5, 2.5, LED.white, 1.2, 12, 1.4);
          this.rings = { age: 0, life: 1000 };
          this.spawnConfetti();
        }
        this.shout("全消し!", 0.42, UI.white, 1300, 84, false);
        this.chip(`+${event.bonus.toLocaleString("en-US")}`, 0.54, UI.lime, UI.ink, 1300, undefined, true);
        break;
      case "feverStarted":
        if (!this.reducedMotion) {
          this.flash(UI.amber, 0.45);
          [LED.amber, LED.red, LED.amber].forEach((color, i) => this.leds.wave(4.5, 2.5, color, 1.4, 8 + i * 4, 1.1));
        }
        this.shout("フィーバー!!", 0.42, UI.amber, 1200, 68, false);
        break;
      case "feverEnded":
        this.chip("フィーバー終了", 0.3, UI.ink, UI.amber, 800);
        break;
      case "levelUp":
        this.level = event.level;
        this.leds.wave(9, 2.5, LED.white, 0.9, 9, 1.2);
        this.chip(`レベル ${event.level}`, 0.24, UI.white, UI.ink, 1000, "level");
        break;
      case "toppedOut":
        this.shout("あふれた!", 0.45, UI.red, 1400, 76, false);
        break;
      default:
        break;
    }
  }

  private onCleared(event: Extract<GameEvent, { type: "blocksCleared" }>): void {
    if (event.blocks.length === 0) return;
    // 打ったキーから順に外れる。TYPE BURST は光の帯に合わせて下の段から。
    let origin: { row: number; col: number } | null = null;
    if (event.cause === "burst") {
      origin = { row: -20, col: 2.5 };
    } else if (event.cause !== "auto") {
      for (const b of event.blocks) origin = this.popOrigins.get(b.id) ?? origin;
    }
    const delays = popDelays(event.blocks, origin);
    const n = event.blocks.length;
    const midRow = event.blocks.reduce((sum, b) => sum + b.row, 0) / n;
    const midCol = event.blocks.reduce((sum, b) => sum + b.col, 0) / n;
    const chain = Math.max(1, event.chain);

    event.blocks.forEach((b, i) => {
      this.popOrigins.delete(b.id);
      const delay = this.reducedMotion ? 0 : delays[i] ?? 0;
      this.clearStart.set(b.id, this.pulseMs + delay);
      if (this.reducedMotion) return;
      this.pendingPops.push({
        delay,
        id: b.id,
        row: b.row,
        col: b.col,
        color: capStyle(b.kind, b.attribute).glow,
        chain,
        push: { x: b.col - midCol, y: midRow - b.row },
      });
    });

    if (!this.reducedMotion) {
      const first = event.blocks[0]!;
      const color = event.cause === "burst" ? LED.lime : capStyle(first.kind, first.attribute).glow;
      const from = origin && event.cause !== "burst" ? origin : { row: midRow, col: midCol };
      // ふだんの1〜2れんさは控えめに。伸びたときとの差をつける
      const strength = event.cause === "burst" || chain >= 3 ? 0.9 + Math.min(chain, 8) * 0.09 : chain === 2 ? 0.65 : 0.4;
      this.leds.wave(from.row, from.col, color, strength, 10 + Math.min(chain, 8), 0.8 + Math.min(chain, 8) * 0.07);
      if (chain >= 3) this.leds.wave(from.row, from.col, LED.white, 0.6, 7 + Math.min(chain, 8), 0.6);
      if (event.cause === "bomb") {
        this.flash(UI.amber, 0.26);
        this.leds.wave(from.row, from.col, LED.amber, 1.4, 18, 1.2);
      } else if (event.cause === "prism") {
        this.flash(UI.white, 0.26);
        [LED.red, LED.amber, LED.lime, LED.cobalt].forEach((c, i) => this.leds.wave(from.row, from.col, c, 1.3, 8 + i * 4, 0.9));
      } else if (chain >= 4) {
        this.flash(UI.white, Math.min(0.2, 0.03 * chain));
      }
    }

    if (!this.opts.drawText) return;
    const cx = this.cellX(midCol) + this.opts.cellW / 2;
    const cy = this.cellY(midRow) + this.opts.cellH / 2;
    if (event.scoreGained > 0) {
      this.popups.push({
        kind: "score",
        text: `+${event.scoreGained.toLocaleString("en-US")}`,
        x: cx,
        y: cy,
        age: 0,
        life: 800,
        size: Math.min(40, 24 + chain * 3),
        color: chain >= 4 ? UI.lime : UI.white,
        numeric: true,
      });
    }
    // 1れんさは毎回起きるので、大きな表示は2れんさから
    if (chain >= 2) {
      this.popups = this.popups.filter((p) => p.kind !== "chain");
      this.popups.push({
        kind: "chain",
        text: String(chain),
        chain,
        x: this.w / 2,
        y: this.h * 0.3,
        age: 0,
        life: 1000 + chain * 40,
        size: Math.min(96 + chain * 14, 200),
        color: chain >= 7 ? "#FF6A3D" : chain >= 4 ? UI.lime : UI.white,
        numeric: true,
      });
    }
  }

  private flash(color: string, alpha: number): void {
    this.flashColor = color;
    this.flashAlpha = Math.max(this.flashAlpha, alpha);
  }

  /** 短い知らせ。キーの面と同じ、角の丸い札 */
  private chip(text: string, yRatio: number, bg: string, color: string, life: number, tag?: string, numeric = false): void {
    if (!this.opts.drawText) return;
    if (tag) this.popups = this.popups.filter((p) => p.tag !== tag);
    this.popups.push({
      kind: "chip", text, x: this.w / 2, y: this.h * yRatio, age: 0, life,
      size: numeric ? 34 : 21, color, bg, tag, numeric,
    });
  }

  /** 盤面いっぱいに出す掛け声。TYPE BURST・フィーバー・全消し・あふれた だけに使う */
  private shout(text: string, yRatio: number, color: string, life: number, size: number, numeric: boolean): void {
    if (!this.opts.drawText) return;
    this.popups = this.popups.filter((p) => p.kind !== "shout" && p.kind !== "chain");
    this.popups.push({ kind: "shout", text, x: this.w / 2, y: this.h * yRatio, age: 0, life, size, color, numeric });
  }

  private pushParticle(p: Omit<Particle, "age">): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push({ ...p, age: 0 });
  }

  /** キーが1つ外れる: キー本体が跳ねて飛び、下のライトが光り、火花が散る */
  private popKey(pop: (typeof this.pendingPops)[number]): void {
    const { cellW, cellH } = this.opts;
    const small = !this.opts.drawText;
    const x = this.cellX(pop.col) + cellW / 2;
    const y = this.cellY(pop.row) + cellH / 2;
    this.leds.pulse(pop.row, pop.col, pop.color, 2.6);

    const block = this.lastBlocks.get(pop.id);
    if (block) {
      if (this.flying.length >= MAX_FLYING) this.flying.shift();
      const power = (1 + Math.min(pop.chain, 8) * 0.07) * this.k;
      const dir = pop.push.x + (Math.random() - 0.5) * 1.6;
      this.flying.push({
        sprite: this.capSprite(block),
        x,
        y,
        vx: (dir * 120 + (Math.random() - 0.5) * 120) * power,
        vy: -(430 + Math.random() * 260 + pop.push.y * -30) * power,
        rot: 0,
        spin: (dir >= 0 ? 1 : -1) * (2.5 + Math.random() * 5),
        flip: 0,
        flipSpeed: 6 + Math.random() * 7,
        age: 0,
        life: 620 + Math.random() * 160,
      });
    }
    const sparks = Math.round((small ? 3 : 9) * (1 + Math.min(pop.chain, 8) * 0.12));
    for (let i = 0; i < sparks; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (180 + Math.random() * 460) * this.k;
      this.pushParticle({
        kind: i % 3 === 0 ? "shard" : "spark", x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60 * this.k,
        life: 260 + Math.random() * 320,
        size: (i % 3 === 0 ? 3 + Math.random() * 4 : 1.6 + Math.random() * 1.8) * Math.max(0.5, this.k),
        color: Math.random() < 0.35 ? "#FFFFFF" : rgba(pop.color, 1),
        rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 18, gravity: 520 * this.k, drag: 2.2,
      });
    }
  }

  /** 全消しのごほうび。キーと同じ4色の紙吹雪が中央からはじける */
  private spawnConfetti(): void {
    const count = this.opts.drawText ? 90 : 24;
    const colors = [UI.red, UI.amber, UI.lime, "#3F8CFF", UI.white];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.3;
      const speed = (380 + Math.random() * 900) * this.k;
      this.pushParticle({
        kind: i % 5 === 0 ? "star" : "shard", x: this.w / 2, y: this.h * 0.42,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 160 * this.k,
        life: 900 + Math.random() * 500,
        size: (i % 5 === 0 ? 10 + Math.random() * 6 : 7 + Math.random() * 6) * Math.max(0.4, this.k),
        color: colors[i % colors.length]!,
        rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 14, gravity: 620 * this.k, drag: 1.8,
      });
    }
  }

  /** ノーミスで打ち切ったキーの周りに散るきらめき */
  private spawnSparkles(x: number, y: number): void {
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
      const speed = (130 + Math.random() * 90) * this.k;
      this.pushParticle({
        kind: "star", x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40 * this.k,
        life: 420 + Math.random() * 180,
        size: (6 + Math.random() * 5) * this.k,
        color: i % 2 === 0 ? UI.lime : UI.white,
        rot: 0, spin: 0, gravity: 60, drag: 2.4,
      });
    }
  }

  // ------------------------------------------------------------------
  // 描画
  // ------------------------------------------------------------------

  draw(snapshot: PlayerSnapshot, meta: FrameMeta, dtMs: number): void {
    const ctx = this.ctx;
    this.pulseMs += dtMs;
    this.prismTarget = snapshot.blocks.some((b) => b.kind === "prism") ? prismTargetOf(snapshot.blocks) : null;
    if (snapshot.lockedBlockId !== this.lockedId) {
      this.lockedId = snapshot.lockedBlockId;
      this.lockAge = 0;
    }
    this.lockAge += dtMs;

    // 設定をプレイ中に切り替えた場合も、直前に発生した運動演出を残さない。
    if (this.reducedMotion) {
      this.particles = [];
      this.flying = [];
      this.pendingPops = [];
      this.flashAlpha = 0;
      this.sweep = null;
      this.rings = null;
    }
    this.releasePendingPops(dtMs);

    this.leds.update(dtMs, {
      level: this.level,
      danger: snapshot.danger,
      fever: snapshot.feverActive,
      burstReady: snapshot.burstReady,
      reducedMotion: this.reducedMotion,
    });

    ctx.save();
    ctx.clearRect(-this.bleed, 0, this.w + this.bleed * 2, this.h);
    this.drawBase(snapshot);
    this.updateParticles(dtMs);
    this.drawParticles(false);
    this.drawDangerLine(snapshot);
    this.drawBlocks(snapshot, dtMs);
    this.drawSpecialPreview(snapshot);
    this.drawFlying(dtMs);
    this.drawParticles(true);
    this.drawSweep(dtMs);
    this.drawRings(dtMs);
    this.drawFlash(dtMs);
    this.drawIncomingWarning(snapshot);
    if (this.opts.demoCue && this.firstDraw) this.drawDemoCue();
    this.drawPopups(dtMs);
    if (this.opts.overlays) this.drawOverlay(meta);
    ctx.restore();

    this.lastBlocks.clear();
    for (const block of snapshot.blocks) this.lastBlocks.set(block.id, block);
    this.pressMs = Math.max(0, this.pressMs - dtMs);
    this.missMs = Math.max(0, this.missMs - dtMs);
    this.firstDraw = false;
  }

  private releasePendingPops(dtMs: number): void {
    if (this.pendingPops.length === 0) return;
    const waiting: typeof this.pendingPops = [];
    for (const pop of this.pendingPops) {
      pop.delay -= dtMs;
      if (pop.delay > 0) waiting.push(pop);
      else this.popKey(pop);
    }
    this.pendingPops = waiting;
  }

  private boardRect(): { x: number; y: number; w: number; h: number } {
    return {
      x: this.opts.pad,
      y: this.opts.pad,
      w: BOARD_COLS * this.opts.cellW,
      h: BOARD_ROWS * this.opts.cellH,
    };
  }

  /** 板のふち。マスの面より少し外まで広げる */
  private plateInset(): number {
    return Math.min(8, this.opts.pad * 0.35);
  }

  /** 白いキーボードの枠と、くぼんだ濃紺の板(最初に1度だけ描いて使い回す) */
  private paintCase(ctx: CanvasRenderingContext2D): void {
    const b = this.boardRect();
    const inset = this.plateInset();
    const outerR = Math.min(26, this.opts.pad * 1.05);
    const lip = Math.max(2, this.opts.pad * 0.28);

    roundRect(ctx, 0, 0, this.w, this.h, outerR);
    ctx.fillStyle = "#B4BDCD";
    ctx.fill();
    const shell = ctx.createLinearGradient(0, 0, 0, this.h);
    shell.addColorStop(0, "#FFFFFF");
    shell.addColorStop(1, "#E4E9F2");
    roundRect(ctx, 0, 0, this.w, this.h - lip, outerR);
    ctx.fillStyle = shell;
    ctx.fill();

    const px = b.x - inset;
    const py = b.y - inset;
    const pw = b.w + inset * 2;
    const ph = b.h + inset * 2;
    const plateR = Math.min(14, this.opts.pad * 0.6);
    roundRect(ctx, px - 1.5, py - 1.5, pw + 3, ph + 3, plateR + 1.5);
    ctx.fillStyle = "#9BA6BA";
    ctx.fill();
    roundRect(ctx, px, py, pw, ph, plateR);
    ctx.fillStyle = UI.plate;
    ctx.fill();
  }

  /** 光をおさえる暗い板。マス目は描かない(言葉より目立つため。D-151) */
  private paintShade(ctx: CanvasRenderingContext2D): void {
    const b = this.boardRect();
    const inset = this.plateInset();
    ctx.save();
    roundRect(ctx, b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2, Math.min(14, this.opts.pad * 0.6));
    ctx.clip();
    ctx.fillStyle = "rgba(9,13,36,0.62)";
    ctx.fillRect(0, 0, this.w, this.h);
    // 上のふちが板に落とす影
    const shade = ctx.createLinearGradient(0, b.y - inset, 0, b.y - inset + 26 * this.k);
    shade.addColorStop(0, "rgba(0,0,0,0.5)");
    shade.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, b.y - inset, this.w, 26 * this.k);
    ctx.restore();
  }

  private drawBase(snapshot: PlayerSnapshot): void {
    const ctx = this.ctx;
    const b = this.boardRect();
    const inset = this.plateInset();
    ctx.drawImage(this.caseLayer, 0, 0, this.w, this.h);

    // 光: 粗い格子の画像を引き伸ばし、なめらかににじませる
    this.ledImage.data.set(this.leds.pixels);
    this.ledCtx.putImageData(this.ledImage, 0, 0);
    ctx.save();
    roundRect(ctx, b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2, Math.min(14, this.opts.pad * 0.6));
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.ledCanvas, b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2);
    ctx.restore();
    ctx.drawImage(this.shadeLayer, 0, 0, this.w, this.h);

    // 枠のふちの光。TYPE BURST が打てるとき・フィーバー中・危険なときだけ灯る
    const width = Math.max(1.5, 4 * this.k);
    const x = b.x - inset - width / 2;
    const y = b.y - inset - width / 2;
    const w = b.w + inset * 2 + width;
    const h = b.h + inset * 2 + width;
    let stroke: string | null = null;
    if (snapshot.feverActive) {
      stroke = UI.amber;
    } else if (snapshot.burstReady) {
      stroke = UI.lime;
    } else if (snapshot.danger) {
      stroke = UI.red;
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      roundRect(ctx, x, y, w, h, Math.min(14, this.opts.pad * 0.6) + width / 2);
      ctx.stroke();
    }

    // 次の段がまもなく落ちる: 上端が琥珀色に光る
    if (snapshot.riseWarningActive) {
      const pulse = this.reducedMotion ? 0.7 : 0.55 + 0.35 * Math.sin(this.pulseMs / 80);
      const glow = ctx.createLinearGradient(0, b.y, 0, b.y + 34 * this.k);
      glow.addColorStop(0, `rgba(255,190,60,${pulse * 0.6})`);
      glow.addColorStop(1, "rgba(255,190,60,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(b.x, b.y, b.w, 34 * this.k);
    }
  }

  private drawDangerLine(snapshot: PlayerSnapshot): void {
    const ctx = this.ctx;
    const b = this.boardRect();
    const y = this.cellY(DANGER_ROW) + this.opts.cellH;
    ctx.save();
    ctx.globalAlpha = snapshot.danger ? 1 : 0.62;
    ctx.fillStyle = UI.red;
    ctx.fillRect(b.x, y - 1.2, b.w, Math.max(1.5, 2.6 * this.k));
    if (this.opts.drawText) {
      const label = "ここまで積もると終了";
      const fs = Math.max(9, Math.round(12 * this.k));
      ctx.font = `bold ${fs}px ${JP_FONT}`;
      const cw = ctx.measureText(label).width + fs * 1.4;
      const ch = Math.round(fs * 1.7);
      roundRect(ctx, b.x + 6 * this.k, y - ch - 2 * this.k, cw, ch, 5 * this.k);
      ctx.fillStyle = snapshot.danger ? UI.red : "rgba(120,22,16,0.95)";
      ctx.fill();
      ctx.fillStyle = UI.white;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, b.x + 6 * this.k + fs * 0.7, y - ch / 2 - 2 * this.k + 1);
    }
    ctx.restore();
  }

  private drawIncomingWarning(snapshot: PlayerSnapshot): void {
    if (snapshot.incomingGarbage <= 0) return;
    const ctx = this.ctx;
    const small = !this.opts.drawText;
    const size = small ? 10 : 16;
    const label = `▼ じゃま ${snapshot.incomingGarbage}`;
    ctx.save();
    ctx.globalAlpha = this.reducedMotion ? 1 : 0.75 + 0.25 * Math.sin(this.pulseMs / 110);
    ctx.font = `bold ${size}px ${JP_FONT}`;
    const ch = Math.round(size * 1.8);
    const cw = ctx.measureText(label).width + size * 1.3;
    const x = this.w - this.opts.pad - cw - 4;
    const y = this.opts.pad + 4;
    roundRect(ctx, x, y, cw, ch, size * 0.45);
    ctx.fillStyle = UI.red;
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = UI.white;
    ctx.fillText(label, x + cw / 2, y + ch / 2 + 1);
    ctx.restore();
  }

  private drawFlash(dtMs: number): void {
    if (this.flashAlpha <= 0.01) {
      this.flashAlpha = 0;
      return;
    }
    const ctx = this.ctx;
    const b = this.boardRect();
    const inset = this.plateInset();
    ctx.save();
    ctx.globalAlpha = this.flashAlpha;
    ctx.fillStyle = this.flashColor;
    roundRect(ctx, b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2, Math.min(14, this.opts.pad * 0.6));
    ctx.fill();
    ctx.restore();
    this.flashAlpha *= Math.exp(-dtMs / 100);
  }

  /** TYPE BURST: ライムの光の帯が盤面を下から上へ走り抜ける */
  /** 全消し: 4色の輪が1度だけ広がって消える */
  private drawRings(dtMs: number): void {
    if (!this.rings) return;
    this.rings.age += dtMs;
    const { age, life } = this.rings;
    if (age >= life) {
      this.rings = null;
      return;
    }
    const ctx = this.ctx;
    const b = this.boardRect();
    const inset = this.plateInset();
    ctx.save();
    roundRect(ctx, b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2, Math.min(14, this.opts.pad * 0.6));
    ctx.clip();
    [UI.red, UI.amber, UI.lime, "#3F8CFF"].forEach((color, i) => {
      const t = (age - i * 90) / (life - 270);
      if (t <= 0 || t >= 1) return;
      const out = 1 - (1 - t) ** 3;
      ctx.globalAlpha = (1 - t) ** 0.8;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, 26 * this.k * (1 - t));
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h * 0.42, out * this.h * 0.62, 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.restore();
  }

  private drawSweep(dtMs: number): void {
    if (!this.sweep) return;
    this.sweep.age += dtMs;
    const t = this.sweep.age / this.sweep.life;
    if (t >= 1) {
      this.sweep = null;
      return;
    }
    const ctx = this.ctx;
    const b = this.boardRect();
    const y = b.y + b.h * (1.1 - easeOutCubic(t) * 1.35);
    const band = b.h * 0.34;
    const grad = ctx.createLinearGradient(0, y - band * 0.25, 0, y + band);
    grad.addColorStop(0, "rgba(198,244,50,0)");
    grad.addColorStop(0.2, "rgba(245,255,200,0.95)");
    grad.addColorStop(0.35, "rgba(198,244,50,0.6)");
    grad.addColorStop(1, "rgba(198,244,50,0)");
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    ctx.globalAlpha = 1 - t * 0.6;
    ctx.fillStyle = grad;
    ctx.fillRect(b.x, y - band * 0.25, b.w, band * 1.25);
    ctx.restore();
  }

  /**
   * ボム・プリズムを狙っている間だけ、消える範囲を盤面に示す(D-119)。
   * ボム=まわり9マスを黄色の点線で囲む / プリズム=消える色のキーすべてに点線の枠。
   */
  private drawSpecialPreview(snapshot: PlayerSnapshot): void {
    if (!this.opts.drawText) return;
    const locked = snapshot.blocks.find((b) => b.state === "locked");
    if (!locked || (locked.kind !== "bomb" && locked.kind !== "prism")) return;
    const ctx = this.ctx;
    const { cellW, cellH } = this.opts;
    ctx.save();
    ctx.lineDashOffset = this.reducedMotion ? 0 : -this.pulseMs / 40;
    if (locked.kind === "bomb") {
      const c0 = Math.max(0, locked.col - 1);
      const c1 = Math.min(BOARD_COLS - 1, locked.col + 1);
      const r0 = Math.max(0, locked.row - 1);
      const r1 = Math.min(BOARD_ROWS - 1, locked.row + 1);
      roundRect(ctx, this.cellX(c0) + 1, this.cellY(r1) + 1, (c1 - c0 + 1) * cellW - 2, (r1 - r0 + 1) * cellH - 2, 14 * this.k);
      ctx.fillStyle = "rgba(255,176,32,0.16)";
      ctx.fill();
      ctx.strokeStyle = UI.amber;
      ctx.lineWidth = 4 * this.k;
      ctx.setLineDash([14 * this.k, 8 * this.k]);
      ctx.stroke();
    } else if (this.prismTarget) {
      ctx.strokeStyle = UI.white;
      ctx.lineWidth = 3.5 * this.k;
      ctx.setLineDash([9 * this.k, 6 * this.k]);
      for (const block of snapshot.blocks) {
        if (block.attribute !== this.prismTarget || block.state === "clearing") continue;
        roundRect(ctx, this.cellX(block.col) + 2, this.cellY(block.row) + 2, cellW - 4, cellH - 4, 13 * this.k);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawBlocks(snapshot: PlayerSnapshot, dtMs: number): void {
    const alive = new Set<number>();
    const smoothing = 1 - Math.exp(-dtMs / 52);
    let locked: { block: BlockView; pos: Vec } | null = null;

    for (const block of snapshot.blocks) {
      alive.add(block.id);
      const targetX = this.cellX(block.col);
      const targetY = this.cellY(block.row);
      let pos = this.displayPos.get(block.id);
      if (!pos) {
        // 初期描画は即座に配置、それ以降の新ブロックは盤面の上から降ってくる
        pos = this.firstDraw ? { x: targetX, y: targetY } : { x: targetX, y: -this.opts.cellH * 1.4 };
        this.displayPos.set(block.id, pos);
      }
      if (this.reducedMotion) {
        pos.x = targetX;
        pos.y = targetY;
      } else {
        pos.x += (targetX - pos.x) * smoothing;
        pos.y += (targetY - pos.y) * smoothing;
        // 落ちてきたキーがはまった瞬間に、沈み込みと光で重さを出す
        const dy = targetY - pos.y;
        if (dy > 6) {
          this.falling.add(block.id);
        } else if (this.falling.has(block.id) && Math.abs(dy) < 1.5) {
          this.falling.delete(block.id);
          pos.y = targetY;
          this.landing.set(block.id, 0);
          this.leds.pulse(block.row, block.col, capStyle(block.kind, block.attribute).glow, 1.1);
        }
      }
      // 狙っているキーは隣に隠れないよう最後に描く
      if (block.state === "locked") locked = { block, pos };
      else this.drawBlock(block, pos.x, pos.y, dtMs, snapshot);
    }
    if (locked) this.drawBlock(locked.block, locked.pos.x, locked.pos.y, dtMs, snapshot);

    for (const map of [this.displayPos, this.clearStart, this.landing]) {
      for (const id of map.keys()) if (!alive.has(id)) map.delete(id);
    }
    for (const id of this.falling) if (!alive.has(id)) this.falling.delete(id);
  }

  private geometry(x: number, y: number, lip = 12): CapGeometry {
    const gap = 5 * this.k;
    return {
      x: x + gap / 2,
      y: y + gap / 2,
      w: this.opts.cellW - gap,
      h: this.opts.cellH - gap,
      k: this.k,
      lip: lip * this.k,
    };
  }

  private drawBlock(block: BlockView, x: number, y: number, dtMs: number, snapshot: PlayerSnapshot): void {
    const ctx = this.ctx;
    const { cellW, cellH } = this.opts;
    if (block.state === "clearing") {
      const start = this.clearStart.get(block.id);
      const started = start === undefined || this.pulseMs >= start;
      if (started) {
        // 外れたキーは popKey が飛ばす。動きを減らす設定では、その場で薄くするだけ
        if (this.reducedMotion) {
          ctx.globalAlpha = 0.3;
          this.drawSprite(this.capSprite(block), x, y);
          ctx.globalAlpha = 1;
        }
        return;
      }
    }

    // はまった瞬間の沈み込みと、打鍵の押し込み。盤面全体は動かさない(D-105)
    let dy = 0;
    const land = this.landing.get(block.id);
    if (land !== undefined) {
      const t = land / 170;
      if (t >= 1) this.landing.delete(block.id);
      else {
        dy = 5 * this.k * Math.sin(Math.PI * t);
        this.landing.set(block.id, land + dtMs);
      }
    }

    if (block.state === "locked") {
      this.drawLockedCap(block, x, y + dy, snapshot);
      return;
    }
    this.drawSprite(this.capSprite(block), x, y + dy);
    const g = this.geometry(x, y + dy);
    const face = capFace(g);

    if (block.kind === "prism" && this.prismTarget && this.opts.drawText) {
      // プリズムの右上に「消える色」を出す
      const target = ATTRIBUTE_CAPS[this.prismTarget];
      ctx.beginPath();
      ctx.arc(face.x + face.w - 11 * this.k, face.y + 11 * this.k, 7.5 * this.k, 0, Math.PI * 2);
      ctx.fillStyle = target.face;
      ctx.fill();
      ctx.fillStyle = target.text;
      shapePath(ctx, target.shape, face.x + face.w - 11 * this.k, face.y + 11 * this.k, 4 * this.k);
      ctx.fill();
    }

    if (block.state === "charged" || block.state === "clearing") {
      // 打ち終わって、外れる順番を待っている。ライムで満たして「もう打てている」と伝える
      roundRect(ctx, face.x, face.y, face.w, face.h, 9 * this.k);
      ctx.globalAlpha = this.reducedMotion ? 0.42 : 0.36 + 0.14 * Math.sin(this.pulseMs / 45);
      ctx.fillStyle = UI.lime;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = UI.lime;
      ctx.lineWidth = 3.5 * this.k;
      roundRect(ctx, g.x, g.y, g.w, g.h, 11 * this.k);
      ctx.stroke();
    } else if (block.state === "candidate") {
      ctx.strokeStyle = UI.white;
      ctx.lineWidth = Math.max(1.5, 3 * this.k);
      roundRect(ctx, g.x + 1, g.y + 1, g.w - 2, g.h - 2, 10 * this.k);
      ctx.stroke();
      if (block.progress > 0) {
        const barH = 5 * this.k;
        const barX = g.x + 9 * this.k;
        const barW = g.w - 18 * this.k;
        const barY = g.y + g.h - barH - 3 * this.k;
        roundRect(ctx, barX, barY, barW, barH, barH / 2);
        ctx.fillStyle = "rgba(11,13,18,0.7)";
        ctx.fill();
        roundRect(ctx, barX, barY, Math.max(barH, barW * block.progress), barH, barH / 2);
        ctx.fillStyle = UI.white;
        ctx.fill();
      }
      this.drawMissTint(face);
    } else if (this.highContrast) {
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = 2;
      roundRect(ctx, x + 2, y + dy + 2, cellW - 4, cellH - 4, 11 * this.k);
      ctx.stroke();
    }
  }

  private drawMissTint(face: { x: number; y: number; w: number; h: number }): void {
    if (this.missMs <= 0) return;
    const ctx = this.ctx;
    ctx.globalAlpha = 0.6 * (this.missMs / 200);
    ctx.fillStyle = UI.red;
    roundRect(ctx, face.x, face.y, face.w, face.h, 9 * this.k);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /**
   * 狙っているキー。ライムの光に縁取られ、手前の側面にローマ字が出る。
   * 目を盤面から離さずに、次に押すキーが分かる(D-151)。
   */
  private drawLockedCap(block: BlockView, x: number, y: number, snapshot: PlayerSnapshot): void {
    const ctx = this.ctx;
    const { k } = this;
    const small = !this.opts.drawText;
    const enter = this.reducedMotion ? 1 : easeOutCubic(Math.min(1, this.lockAge / 160));
    const press = this.reducedMotion ? 0 : 3 * k * Math.sin(Math.PI * Math.min(1, 1 - this.pressMs / 90));
    const g = this.geometry(x, y, small ? 12 : 25);
    g.y += press;

    // 外から吸い付くライムの縁。墨の線をはさみ、黄色いキーの上でもはっきり見せる
    const off = (small ? 1 : 3) * 1 + (small ? 5 : 16) * k * (1 - enter);
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.65 * enter;
    roundRect(ctx, g.x - off - 2.5 * k, g.y - off - 2.5 * k, g.w + (off + 2.5 * k) * 2, g.h + (off + 2.5 * k) * 2, 15 * k);
    ctx.fillStyle = UI.lime;
    ctx.fill();
    ctx.restore();
    roundRect(ctx, g.x - 1.5, g.y - 1.5, g.w + 3, g.h + 3, 12 * k);
    ctx.fillStyle = UI.ink;
    ctx.fill();

    const face = paintCap(ctx, g, block.kind, block.attribute, !small);
    if (small) return;
    this.paintCapText(ctx, block, face, true);
    this.drawMissTint(face);

    const typed = snapshot.typedRomaji.toUpperCase();
    const rest = snapshot.remainingRomaji.toUpperCase();
    const lipY = face.y + face.h;
    const lipH = g.y + g.h - lipY;
    const fs = Math.round(21 * k);
    ctx.save();
    roundRect(ctx, g.x, g.y, g.w, g.h, 11 * k);
    ctx.clip();
    ctx.font = `700 ${fs}px ${NUM_FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const track = 1.3 * k;
    const widthOf = (text: string): number => [...text].reduce((sum, ch) => sum + ctx.measureText(ch).width + track, 0);
    const room = g.w - 18 * k;
    const total = widthOf(typed + rest);
    // 入り切らない長い言葉は、次の文字が左寄りに来るように送る
    const startX = total <= room
      ? g.x + (g.w - total) / 2
      : g.x + 9 * k - Math.max(0, Math.min(total - room, widthOf(typed) - room * 0.3));
    let tx = startX;
    const ty = lipY + lipH / 2 + 0.5;
    [...typed, ...rest].forEach((ch, i) => {
      const w = ctx.measureText(ch).width;
      ctx.fillStyle = i < typed.length ? "rgba(255,255,255,0.4)" : i === typed.length ? UI.lime : UI.white;
      ctx.fillText(ch, tx, ty);
      if (i === typed.length) ctx.fillRect(tx - 0.5, ty + fs * 0.42, w + 1, 2 * k);
      tx += w + track;
    });
    ctx.restore();
  }

  /** キーの本体と言葉。同じ見た目は画像にして使い回す */
  private capSprite(block: BlockView): Sprite {
    const key = `${block.kind}|${block.attribute}|${this.opts.drawText ? block.displayText : ""}|${this.fontScale}|${this.highContrast ? 1 : 0}|${this.showFurigana ? 1 : 0}`;
    const cached = this.sprites.get(key);
    if (cached) return cached;
    if (this.sprites.size >= MAX_SPRITES) {
      const oldest = this.sprites.keys().next().value;
      if (oldest !== undefined) this.sprites.delete(oldest);
    }
    const w = this.opts.cellW + SPRITE_MARGIN * 2;
    const h = this.opts.cellH + SPRITE_MARGIN * 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(w * this.dpr);
    canvas.height = Math.ceil(h * this.dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, SPRITE_MARGIN * this.dpr, SPRITE_MARGIN * this.dpr);
    const g = this.geometry(0, 0);
    // 板に落ちる影
    ctx.fillStyle = "rgba(2,4,14,0.5)";
    roundRect(ctx, g.x, g.y + 3 * this.k, g.w, g.h, 12 * this.k);
    ctx.fill();
    const face = paintCap(ctx, g, block.kind, block.attribute);
    if (this.opts.drawText) {
      this.paintCapText(ctx, block, face, false);
      // 印は手前の側面に刻む。面の言葉と重ならない
      const lipY = (face.y + face.h + g.y + g.h) / 2;
      if (block.kind !== "normal") {
        roundRect(ctx, g.x + g.w / 2 - 14 * this.k, face.y + face.h - 1 * this.k, 28 * this.k, g.lip + 1 * this.k, 5 * this.k);
        ctx.fillStyle = block.kind === "bomb" ? INK : "#FFFFFF";
        ctx.fill();
      }
      paintLegend(ctx, block.kind, block.attribute, g.x + g.w / 2, lipY, 4.4 * this.k);
    } else if (block.kind !== "normal") {
      paintLegend(ctx, block.kind, block.attribute, face.x + face.w / 2, face.y + face.h / 2, 3.2);
    }
    const sprite = { canvas, w, h };
    this.sprites.set(key, sprite);
    return sprite;
  }

  private drawSprite(sprite: Sprite, x: number, y: number): void {
    this.ctx.drawImage(sprite.canvas, x - SPRITE_MARGIN, y - SPRITE_MARGIN, sprite.w, sprite.h);
  }

  private paintCapText(
    ctx: CanvasRenderingContext2D,
    block: BlockView,
    face: { x: number; y: number; w: number; h: number },
    tight: boolean,
  ): void {
    const style = capStyle(block.kind, block.attribute);
    const darkText = style.text === INK;
    const cx = face.x + face.w / 2;
    const maxW = face.w - 8 * this.k;

    const layout = this.layoutText(block.displayText, maxW);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const line = (text: string, size: number, y: number, color: string): void => {
      ctx.font = `bold ${size}px ${JP_FONT}`;
      if (this.highContrast && !darkText) {
        ctx.lineWidth = Math.max(3, size / 6);
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(8,10,20,0.9)";
        ctx.strokeText(text, cx, y, maxW);
      }
      ctx.fillStyle = color;
      ctx.fillText(text, cx, y, maxW);
    };

    const mid = face.y + face.h / 2 + 1 * this.k;
    if (layout.lines.length === 1) {
      const ruby = this.furiganaFor(block.displayText, maxW);
      if (ruby) {
        const gap = tight ? 0 : 1.5 * this.k;
        const total = ruby.size + gap + layout.size;
        const top = mid - total / 2;
        line(ruby.text, ruby.size, top + ruby.size / 2, darkText ? "rgba(11,13,18,0.8)" : "rgba(255,255,255,0.92)");
        line(layout.lines[0]!, layout.size, top + ruby.size + gap + layout.size / 2 + 1, style.text);
      } else {
        line(layout.lines[0]!, layout.size, mid, style.text);
      }
      return;
    }
    const size = tight ? Math.min(layout.size, Math.floor((face.h - 6 * this.k) / 2.1)) : layout.size;
    const gap = size + (tight ? 1.5 : 3) * this.k;
    line(layout.lines[0]!, size, mid - gap / 2, style.text);
    line(layout.lines[1]!, size, mid + gap / 2, style.text);
  }

  /**
   * 読みがなの描画指定。漢字を含まない・読みが長すぎて潰れる場合は null。
   * 読みは入力判定に使う readingKana と同じものなので、表示と正解がずれない。
   */
  private furiganaFor(text: string, maxWidth: number): { text: string; size: number } | null {
    if (!this.showFurigana || !HAS_KANJI.test(text)) return null;
    const reading = READING_BY_TEXT.get(text);
    if (!reading || reading === text) return null;
    const key = `ruby:${text}`;
    const cached = this.rubyCache.get(key);
    if (cached !== undefined) return cached;
    const ctx = this.ctx;
    const prevFont = ctx.font;
    let result: { text: string; size: number } | null = null;
    const maxSize = Math.round(12 * this.fontScale);
    const minSize = Math.round(9 * this.fontScale);
    for (let size = maxSize; size >= minSize; size -= 1) {
      ctx.font = `bold ${size}px ${JP_FONT}`;
      // 最小サイズでは横方向に2割まで詰めて収める(fillText の maxWidth で圧縮)
      const limit = size === minSize ? maxWidth * 1.2 : maxWidth;
      if (ctx.measureText(reading).width <= limit) {
        result = { text: reading, size };
        break;
      }
    }
    ctx.font = prevFont;
    this.rubyCache.set(key, result);
    return result;
  }

  private layoutText(text: string, maxWidth: number): TextLayout {
    const cached = this.textCache.get(text);
    if (cached) return cached;
    const ctx = this.ctx;

    const fits = (t: string, size: number): boolean => {
      ctx.font = `bold ${size}px ${JP_FONT}`;
      return ctx.measureText(t).width <= maxWidth;
    };

    // 小さな盤面では、キーの面からはみ出さない大きさに抑える
    const maxSize = Math.round(Math.min(22, 30 * this.k) * this.fontScale);
    const minSize = Math.round(Math.min(14, 20 * this.k) * this.fontScale);
    let layout: TextLayout | null = null;
    for (let size = maxSize; size >= minSize; size -= 1) {
      if (fits(text, size)) {
        layout = { size, lines: [text] };
        break;
      }
    }
    if (!layout) {
      // 2行に分割
      const mid = Math.ceil(text.length / 2);
      const lines = [text.slice(0, mid), text.slice(mid)];
      let size = Math.floor(Math.min(18 * this.fontScale, 25 * this.k));
      const minTwoLine = Math.round(Math.min(10, 16 * this.k) * this.fontScale);
      while (size > minTwoLine && !(fits(lines[0]!, size) && fits(lines[1]!, size))) {
        size -= 1;
      }
      layout = { size, lines };
    }
    this.textCache.set(text, layout);
    return layout;
  }

  private drawFlying(dtMs: number): void {
    const ctx = this.ctx;
    const dt = dtMs / 1000;
    this.flying = this.flying.filter((c) => (c.age += dtMs) < c.life);
    for (const c of this.flying) {
      c.vy += 1500 * this.k * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.spin * dt;
      c.flip += c.flipSpeed * dt;
      const t = c.age / c.life;
      const scale = 1 - 0.45 * t;
      ctx.save();
      // 飛んだキーが、これから打つ言葉を長く隠さないよう早めに薄くする
      ctx.globalAlpha = t < 0.25 ? 1 : 1 - (t - 0.25) / 0.75;
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(scale, scale * (0.35 + 0.65 * Math.abs(Math.cos(c.flip))));
      ctx.drawImage(c.sprite.canvas, -c.sprite.w / 2, -c.sprite.h / 2, c.sprite.w, c.sprite.h);
      ctx.restore();
    }
  }

  private updateParticles(dtMs: number): void {
    const dt = dtMs / 1000;
    this.particles = this.particles.filter((p) => (p.age += dtMs) < p.life);
    for (const p of this.particles) {
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
    }
  }

  private drawParticles(above: boolean): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      if ((p.kind === "star") !== above) continue;
      const t = p.age / p.life;
      ctx.save();
      if (p.kind === "shard") {
        ctx.globalAlpha = t > 0.5 ? (1 - t) * 2 : 1;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      } else if (p.kind === "spark") {
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
        ctx.stroke();
      } else {
        const s = p.size * (t < 0.3 ? t / 0.3 : 1 - (t - 0.3) * 0.9);
        ctx.globalAlpha = 1 - t * 0.6;
        ctx.fillStyle = p.color;
        ctx.translate(p.x, p.y);
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const r = i % 2 === 0 ? s : s * 0.22;
          const a = (i * Math.PI) / 4;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------
  // 文字の演出
  // ------------------------------------------------------------------

  private drawPopups(dtMs: number): void {
    this.popups = this.popups.filter((p) => (p.age += dtMs) < p.life);
    for (const popup of this.popups) {
      if (popup.kind === "chain") this.drawChainPopup(popup);
      else if (popup.kind === "shout") this.drawShout(popup);
      else if (popup.kind === "chip") this.drawChip(popup);
      else this.drawScorePopup(popup);
    }
  }

  /** 小さな盤面では、はみ出さない縮尺に抑える */
  private fitScale(width: number, scale: number): number {
    const base = scale * (this.opts.popupBounds ? Math.max(0.5, this.k) : 1);
    return constrainPopupScale(width, base, popupSafeWidth(this.w, 1, this.opts.pad + 6));
  }

  private outlined(text: string, x: number, y: number, size: number, color: string): void {
    const ctx = this.ctx;
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(4, size / 7);
    ctx.strokeStyle = UI.plateDeep;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  private drawScorePopup(p: Popup): void {
    const ctx = this.ctx;
    const t = p.age / p.life;
    ctx.save();
    ctx.globalAlpha = this.reducedMotion ? 1 : t > 0.65 ? 1 - (t - 0.65) / 0.35 : 1;
    ctx.font = `italic 800 ${p.size}px ${NUM_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const pop = this.reducedMotion ? 1 : t < 0.12 ? 0.5 + (t / 0.12) * 0.7 : t < 0.22 ? 1.2 - ((t - 0.12) / 0.1) * 0.2 : 1;
    const half = ctx.measureText(p.text).width / 2 + 8;
    const x = Math.min(this.w - this.opts.pad - half, Math.max(this.opts.pad + half, p.x));
    ctx.translate(x, p.y - (this.reducedMotion ? 0 : easeOutCubic(t) * 46 * this.k));
    const scale = this.fitScale(half * 2, pop);
    ctx.scale(scale, scale);
    this.outlined(p.text, 0, 0, p.size, p.color);
    ctx.restore();
  }

  private drawChainPopup(p: Popup): void {
    const ctx = this.ctx;
    const t = p.age / p.life;
    const chain = p.chain ?? 1;
    const label = "れんさ";
    const shout = chainShout(chain);
    const labelSize = Math.round(p.size * 0.32);
    const numFont = `italic 800 ${p.size}px ${NUM_FONT}`;
    const labelFont = `400 ${labelSize}px ${SHOUT_FONT}`;
    ctx.save();
    ctx.font = numFont;
    const numW = ctx.measureText(p.text).width;
    ctx.font = labelFont;
    const labelW = ctx.measureText(label).width;
    const gap = p.size * 0.12;
    const total = numW + gap + labelW;

    const inMs = 130;
    const slam = this.reducedMotion ? 1 : p.age < inMs ? 2.1 - 1.18 * easeOutCubic(p.age / inMs) : p.age < 220 ? 0.92 + 0.08 * ((p.age - inMs) / 90) : 1;
    ctx.globalAlpha = this.reducedMotion ? 1 : t > 0.75 ? 1 - (t - 0.75) / 0.25 : Math.min(1, p.age / 50);
    ctx.translate(p.x, p.y);

    // 勢いを示す集中線。段が深いほど長く、本数も増える
    if (!this.reducedMotion && chain >= 3 && p.age < 420) {
      const a = 1 - p.age / 420;
      const rays = 14 + Math.min(chain, 10) * 2;
      ctx.save();
      ctx.globalAlpha = a * 0.75;
      ctx.fillStyle = p.color;
      const inner = total * 0.62 * this.fitScale(total, 1);
      const reach = (60 + chain * 14) * (1.2 - a * 0.7) * Math.max(0.5, this.k);
      for (let i = 0; i < rays; i++) {
        const angle = (i / rays) * Math.PI * 2 + chain;
        ctx.save();
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(inner, -3.5 * this.k);
        ctx.lineTo(inner + reach, 0);
        ctx.lineTo(inner, 3.5 * this.k);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    const scale = this.fitScale(total, slam);
    ctx.scale(scale, scale);
    ctx.rotate(-0.045);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = numFont;
    this.outlined(p.text, -total / 2, 0, p.size, p.color);
    ctx.font = labelFont;
    this.outlined(label, -total / 2 + numW + gap, p.size * 0.17, labelSize * 1.3, UI.white);
    if (shout) {
      const size = Math.round(labelSize * 0.92);
      ctx.font = `400 ${size}px ${SHOUT_FONT}`;
      ctx.textAlign = "center";
      const sw = ctx.measureText(shout).width + size;
      const sy = p.size * 0.62;
      roundRect(ctx, -sw / 2, sy - size * 0.75, sw, size * 1.5, size * 0.35);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.fillStyle = UI.ink;
      ctx.fillText(shout, 0, sy + 1);
    }
    ctx.restore();
  }

  private drawChip(p: Popup): void {
    const ctx = this.ctx;
    const t = p.age / p.life;
    const inT = this.reducedMotion ? 1 : easeOutCubic(Math.min(1, p.age / 140));
    ctx.save();
    ctx.globalAlpha = this.reducedMotion ? 1 : t > 0.8 ? 1 - (t - 0.8) / 0.2 : inT;
    ctx.font = p.numeric ? `italic 800 ${p.size}px ${NUM_FONT}` : `400 ${p.size}px ${SHOUT_FONT}`;
    const w = ctx.measureText(p.text).width + p.size * 1.3;
    const h = p.size * 1.75;
    ctx.translate(p.x, p.y + (1 - inT) * 14);
    const scale = this.fitScale(w, 1);
    ctx.scale(scale, scale);
    roundRect(ctx, -w / 2, -h / 2 + 3, w, h, p.size * 0.42);
    ctx.fillStyle = "rgba(4,6,18,0.55)";
    ctx.fill();
    roundRect(ctx, -w / 2, -h / 2, w, h, p.size * 0.42);
    ctx.fillStyle = p.bg ?? UI.white;
    ctx.fill();
    ctx.fillStyle = p.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(p.text, 0, p.numeric ? 2 : 1);
    ctx.restore();
  }

  private drawShout(p: Popup, still = false): void {
    const ctx = this.ctx;
    const t = p.age / p.life;
    const calm = this.reducedMotion || still;
    const inMs = 150;
    ctx.save();
    ctx.font = p.numeric ? `italic 800 ${p.size}px ${NUM_FONT}` : `400 ${p.size}px ${SHOUT_FONT}`;
    const textW = ctx.measureText(p.text).width;
    const slam = calm ? 1 : p.age < inMs ? 2.4 - 1.46 * easeOutCubic(p.age / inMs) : p.age < 260 ? 0.94 + 0.06 * ((p.age - inMs) / 110) : 1 + t * 0.03;
    const alpha = calm ? 1 : t > 0.8 ? 1 - (t - 0.8) / 0.2 : Math.min(1, p.age / 60);

    // 文字の後ろだけ暗く落とし、散らばったキーの上でも読めるようにする
    const b = this.boardRect();
    const bandH = p.size * 2.1 * Math.max(0.5, this.opts.popupBounds ? this.k : 1);
    const shade = ctx.createLinearGradient(0, p.y - bandH / 2, 0, p.y + bandH / 2);
    shade.addColorStop(0, "rgba(6,9,26,0)");
    shade.addColorStop(0.3, "rgba(6,9,26,0.86)");
    shade.addColorStop(0.7, "rgba(6,9,26,0.86)");
    shade.addColorStop(1, "rgba(6,9,26,0)");
    ctx.globalAlpha = alpha;
    ctx.fillStyle = shade;
    ctx.fillRect(b.x, p.y - bandH / 2, b.w, bandH);

    ctx.translate(p.x, p.y);
    const scale = this.fitScale(textW + p.size * 0.3, slam);
    ctx.scale(scale, scale);
    if (!calm) ctx.rotate(-0.035);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    this.outlined(p.text, 0, 2, p.size, p.color);
    ctx.restore();
  }

  /** 初回だけ表示する、ゲームの目的が瞬時に伝わる軽量な操作ヒント */
  private drawDemoCue(): void {
    this.drawChip({
      kind: "chip", text: "言葉を打つと消える", x: this.w / 2, y: this.h * 0.3, age: 200, life: 1000,
      size: 21, color: UI.ink, bg: UI.lime,
    });
  }

  private drawOverlay(meta: FrameMeta): void {
    const ctx = this.ctx;
    const cx = this.w / 2;
    const cy = this.h / 2;
    const b = this.boardRect();
    const veil = (alpha: number): void => {
      ctx.save();
      const inset = this.plateInset();
      roundRect(ctx, b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2, 14);
      ctx.fillStyle = `rgba(8,12,32,${alpha})`;
      ctx.fill();
      ctx.restore();
    };
    /** 大きなキーに文字を刻む。press は 0〜1 の沈み具合 */
    const bigKey = (text: string, w: number, h: number, press: number, lime: boolean, size: number): void => {
      const dy = 14 * press;
      const x = cx - w / 2;
      const y = cy - h / 2;
      roundRect(ctx, x, y + 14, w, h, 30);
      ctx.fillStyle = lime ? "#7FA800" : "#8E9AB2";
      ctx.fill();
      roundRect(ctx, x, y + dy, w, h, 30);
      const grad = ctx.createLinearGradient(0, y, 0, y + h);
      grad.addColorStop(0, lime ? "#DDFF6B" : "#FFFFFF");
      grad.addColorStop(1, lime ? "#BDEB24" : "#DCE3EF");
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.font = `italic 800 ${size}px ${NUM_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = UI.ink;
      ctx.fillText(text, cx, cy + dy + size * 0.05);
    };

    if (meta.phase === "countdown") {
      veil(0.72);
      const seconds = Math.max(1, Math.ceil(meta.countdownMsLeft / 1000));
      const frac = 1 - ((meta.countdownMsLeft % 1000) || 1000) / 1000;
      // 1秒ごとに、数字のキーが押し込まれて戻る
      const press = this.reducedMotion ? 0 : frac < 0.1 ? frac / 0.1 : Math.max(0, 1 - (frac - 0.1) / 0.25);
      bigKey(String(seconds), 190, 176, press, false, 150);
      this.drawChip({
        kind: "chip", text: "半角英数で、消したい言葉を打つ", x: cx, y: cy + 150, age: 200, life: 1000,
        size: 20, color: UI.ink, bg: UI.white,
      });
    } else if (meta.phase === "playing") {
      if (meta.elapsedMs < 600) {
        ctx.save();
        ctx.globalAlpha = this.reducedMotion ? 1 : 1 - (meta.elapsedMs / 600) ** 2;
        bigKey("GO!", 300, 150, this.reducedMotion ? 0 : Math.max(0, 1 - meta.elapsedMs / 200), true, 120);
        ctx.restore();
      }
    } else if (meta.phase === "ended" && meta.endText) {
      veil(0.5);
      this.drawShout({
        kind: "shout", text: meta.endText, x: cx, y: cy, age: 500, life: 1000, size: 88,
        color: meta.endColor ?? UI.white, numeric: false,
      }, true);
    }
  }
}

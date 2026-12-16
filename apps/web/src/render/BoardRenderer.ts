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
  /** 初回フレームに、盤面を見ただけで操作が伝わるヒントを描く */
  demoCue?: boolean;
}

export const MAIN_RENDERER_OPTIONS: RendererOptions = {
  cellW: 110,
  cellH: 80,
  pad: 18,
  drawText: true,
  overlays: true,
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
  pad: 12,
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
 * 盤面の配色(D-117)。サイト全体のF案(中継番組の画面)と同じ色を使う。
 * ライム=「次に打つもの・押せる操作」、コバルト=放送の地色、赤=危険。
 */
const UI = {
  /** 盤面の外枠(紙) */
  paper: "#FFFFFF",
  /** マスのある面 */
  board: "#F2F3F6",
  ink: "#0B0D12",
  cobalt: "#1238E8",
  cobaltLight: "#5C7CFF",
  lime: "#C6F432",
  red: "#FF4A3D",
  amber: "#FFB020",
  white: "#FFFFFF",
} as const;

const JP_FONT = '"Yu Gothic", "Hiragino Sans", "Meiryo", sans-serif';
/** 数字と英字。Barlow Condensed が読み込めない環境では細めの標準書体で代える */
const NUM_FONT = '"Barlow Condensed", "Arial Narrow", "Arial", sans-serif';

interface BlockStyle {
  fill: string;
  bright: string;
  dark: string;
  /** ブロック上の文字色。黄色だけ黒文字で読みやすくする */
  text: string;
}

interface AttributeStyle extends BlockStyle {
  shape: "triangle" | "circle" | "diamond" | "star";
}

// 白文字(黄色は黒文字)とのコントラストはすべて 4.5:1 以上
const ATTRIBUTE_STYLES: Record<Attribute, AttributeStyle> = {
  fire: { fill: "#D8341C", bright: "#FF7A5C", dark: "#9E220E", text: UI.white, shape: "triangle" },
  water: { fill: "#1E4BF0", bright: "#7A9BFF", dark: "#1232AE", text: UI.white, shape: "circle" },
  wind: { fill: "#08875C", bright: "#3FE0A4", dark: "#04603F", text: UI.white, shape: "diamond" },
  light: { fill: "#F5C21A", bright: "#FFE27A", dark: "#C08E06", text: UI.ink, shape: "star" },
};

/*
 * 特殊ブロック(D-119)。4色のブロックとも、お互いとも、明るさと模様で見分けられるようにする。
 * ボム=黒地+下端の黄と黒の警告しま / プリズム=白地+4色の枠 / じゃま=明るい灰色+斜線
 */
const GARBAGE_STYLE: BlockStyle = { fill: "#C5CAD3", bright: "#E4E7EC", dark: "#8A91A0", text: UI.ink };
const BOMB_STYLE: BlockStyle = { fill: "#16181F", bright: "#FFB020", dark: "#0B0D12", text: UI.white };
const PRISM_STYLE: BlockStyle = { fill: "#FFFFFF", bright: "#FFFFFF", dark: "#E1E4EA", text: UI.ink };
const PRISM_COLORS = ["#D8341C", "#1E4BF0", "#08875C", "#F5C21A"];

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
 * 演出用の粒子(D-116)。
 * shard=回転しながら落ちる破片 / spark=速度方向に伸びる光の筋(加算合成) /
 * glow=消えた位置にふくらむ光 / dust=着地の土ぼこり / star=ノーミス時のきらめき
 */
type ParticleKind = "shard" | "spark" | "glow" | "dust" | "star";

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

const MAX_PARTICLES = 900;

let boardFontsRequested = false;

/**
 * Canvas の文字は、DOM で使われていない Web フォントの読み込みを自動では始めない。
 * 盤面の数字用書体を明示的に読み込み、届くまでは代わりの書体で描く。
 */
function loadBoardFonts(): void {
  if (boardFontsRequested || typeof document === "undefined" || !document.fonts) return;
  boardFontsRequested = true;
  for (const spec of ['italic 800 64px "Barlow Condensed"', '700 32px "Barlow Condensed"']) {
    document.fonts.load(spec).catch(() => undefined);
  }
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

interface Popup {
  text: string;
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  color: string;
  stroke?: boolean;
  /** rise=浮き上がる / stamp=ハンコのように押される / fly=スコアへ飛んでいく */
  anim?: "rise" | "stamp" | "fly";
  /** 数字の右に添える語(「れんさ」など)。斜めの札に入れて描く */
  sub?: string;
  /** sub の札の地色と文字色 */
  subBg?: string;
  subFg?: string;
  /** 連鎖の勢いを示す集中線 */
  lines?: boolean;
  /** 数字・英字用の細長い書体で描く */
  numeric?: boolean;
  /**
   * text=文字だけ / chip=斜めの札(中継のテロップ) /
   * band=盤面を横切る帯(大きな出来事のときだけ)
   */
  look?: "text" | "chip" | "band";
  /** chip/band の地色 */
  bg?: string;
  /** 同じ tag の表示は、新しいものに置き換える */
  tag?: string;
}

interface Ring {
  x: number;
  y: number;
  r: number;
  vr: number;
  age: number;
  life: number;
  color: string;
  width: number;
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
 * メイン盤面と CPU ミニ盤面の両方で使う。
 */
export class BoardRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly opts: RendererOptions;
  private readonly w: number;
  private readonly h: number;
  /** 直近に描いた盤面でのマス位置 */
  private blockPos = new Map<number, { row: number; col: number }>();
  private displayPos = new Map<number, Vec>();
  private particles: Particle[] = [];
  private popups: Popup[] = [];
  private rings: Ring[] = [];
  private flashAlpha = 0;
  private flashColor = "#ffffff";
  private pulseMs = 0;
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
  /** 正しい打鍵直後、狙っているブロックを一瞬押し込む残り時間 */
  private pressMs = 0;
  /** ミス直後、狙っているブロックを赤く光らせる残り時間 */
  private missMs = 0;
  private tipSparkPending = false;
  private lockFx: { id: number; age: number } | null = null;
  private clearStart = new Map<number, number>();
  /** 直前に打ち終えたブロックの位置。消えるときの波の起点にする */
  private popOrigins = new Map<number, { row: number; col: number }>();
  /** 順番に弾けるのを待っている破片(D-149) */
  private pendingPops: {
    delay: number; x: number; y: number; attribute: Attribute | null; kind: BlockView["kind"]; chain: number;
  }[] = [];
  private landing = new Map<number, number>();
  private falling = new Set<number>();
  private sweep: { age: number; life: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, opts: RendererOptions) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D コンテキストを取得できません");
    this.ctx = ctx;
    this.opts = opts;
    const { w, h } = canvasSize(opts);
    this.w = w;
    this.h = h;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    loadBoardFonts();
  }

  /**
   * チュートリアルのステップ切り替え時など、盤面の中身を丸ごと差し替えるタイミングで
   * 前のステップの余韻(ALL CLEAR等のポップアップ・リング演出)が次のステップへ
   * 持ち越されないようにするためのリセット。
   */
  clearEffects(): void {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.pendingPops = [];
    this.popOrigins.clear();
    this.flashAlpha = 0;
    this.lockFx = null;
    this.sweep = null;
    this.landing.clear();
    this.falling.clear();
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
      case "keyAccepted":
        this.pressMs = 90;
        this.tipSparkPending = true;
        break;
      case "keyRejected":
        this.missMs = 180;
        break;
      case "targetLocked":
        this.lockFx = { id: event.blockId, age: 0 };
        break;
      case "blocksCleared": {
        let cx = 0;
        let cy = 0;
        // 打ったブロックから順に弾ける。TYPE BURST は光の帯に合わせて下の段から。
        let origin: { row: number; col: number } | null = null;
        if (event.cause === "burst") {
          origin = { row: -20, col: 2.5 };
        } else if (event.cause !== "auto") {
          for (const b of event.blocks) origin = this.popOrigins.get(b.id) ?? origin;
        }
        for (const b of event.blocks) this.popOrigins.delete(b.id);
        const delays = popDelays(event.blocks, origin);
        for (const [i, b] of event.blocks.entries()) {
          const x = this.cellX(b.col) + this.opts.cellW / 2;
          const y = this.cellY(b.row) + this.opts.cellH / 2;
          cx += x;
          cy += y;
          const delay = this.reducedMotion ? 0 : delays[i] ?? 0;
          this.clearStart.set(b.id, this.pulseMs + delay);
          if (delay <= 0) this.spawnExplosion(x, y, b.attribute, b.kind, event.chain);
          else this.pendingPops.push({ delay, x, y, attribute: b.attribute, kind: b.kind, chain: event.chain });
        }
        cx /= event.blocks.length;
        cy /= event.blocks.length;

        // 消えたまとまりの中心から、その色の衝撃波を広げる
        if (!this.reducedMotion && event.cause !== "burst") {
          const first = event.blocks[0];
          const ringColor = first?.attribute ? ATTRIBUTE_STYLES[first.attribute].fill : UI.ink;
          const k = this.opts.drawText ? 1 : 0.45;
          this.rings.push({
            x: cx,
            y: cy,
            r: 10 * k,
            vr: (360 + Math.min(event.chain, 8) * 60) * k,
            age: 0,
            life: 380,
            color: ringColor,
            width: (5 + Math.min(event.chain, 6)) * k,
          });
        }

        if (!this.reducedMotion && (event.cause === "bomb" || event.cause === "burst")) {
          this.rings.push({
            x: cx,
            y: cy,
            r: 8,
            vr: event.cause === "burst" ? 900 : 550,
            age: 0,
            life: 450,
            color: event.cause === "burst" ? UI.cobalt : UI.amber,
            width: event.cause === "burst" ? 10 : 6,
          });
        }
        if (!this.reducedMotion && event.cause === "prism") {
          for (let i = 0; i < PRISM_COLORS.length; i++) {
            this.rings.push({
              x: cx,
              y: cy,
              r: 6 + i * 10,
              vr: 480,
              age: 0,
              life: 500,
              color: PRISM_COLORS[i]!,
              width: 4,
            });
          }
        }

        // スコアポップ
        if (this.opts.drawText && event.scoreGained > 0) {
          this.popups.push({
            text: `+${event.scoreGained.toLocaleString("en-US")}`,
            x: cx,
            y: cy + 22,
            age: 0,
            life: 760,
            size: 28,
            color: UI.ink,
            anim: "fly",
            numeric: true,
          });
        }
        // れんさ表示: 大きな数字 + 斜めの札。4れんさからライム、7れんさから赤の札
        if (event.chain >= 1 && this.opts.drawText) {
          const size = Math.min(64 + event.chain * 12, 140);
          const hot = event.chain >= 7;
          const great = event.chain >= 4;
          // 前の段の表示が残っていると数字が重なるので、新しい段に置き換える
          this.popups = this.popups.filter((p) => p.sub !== "れんさ");
          this.popups.push({
            text: String(event.chain),
            sub: "れんさ",
            subBg: hot ? UI.red : great ? UI.lime : UI.cobalt,
            subFg: great && !hot ? UI.ink : UI.white,
            x: this.w / 2,
            y: this.h * 0.34,
            age: 0,
            life: 900,
            size,
            color: hot ? UI.red : great ? UI.cobalt : UI.ink,
            stroke: true,
            anim: "stamp",
            lines: event.chain >= 3,
            numeric: true,
          });
        }

        // 盤面自体は固定し、フラッシュ・リング・粒子・文字でヒット感を出す。
        // カメラ移動とズームは文字入力中の視覚ノイズになるため使用しない(D-105)。
        if (!this.reducedMotion) {
          if (event.cause === "burst") this.flash(UI.lime, 0.42);
          else if (event.cause === "bomb") this.flash(UI.amber, 0.3);
          else if (event.cause === "prism") this.flash("#bfa5ff", 0.32);
          else if (event.chain >= 2) this.flash(UI.cobalt, Math.min(0.22, 0.04 + event.chain * 0.025));

        }
        break;
      }
      case "phraseCompleted": {
        const done = this.blockPos.get(event.blockId);
        if (done) this.popOrigins.set(event.blockId, done);
        if (event.perfect && !this.reducedMotion) {
          const pos = this.displayPos.get(event.blockId);
          if (pos) this.spawnSparkles(pos.x + this.opts.cellW / 2, pos.y + this.opts.cellH / 2);
        }
        if (event.perfect && this.opts.drawText) {
          const text = event.streak >= 2 ? `ノーミス ${event.streak}連続` : "ノーミス!";
          this.popups = this.popups.filter((p) => p.tag !== "perfect");
          this.chip(text, this.h * 0.2, UI.lime, UI.ink, 550);
          this.popups[this.popups.length - 1]!.tag = "perfect";
        }
        break;
      }
      case "burstFired":
        if (!this.reducedMotion) {
          this.flash(UI.lime, 0.45);
          this.sweep = { age: 0, life: 560 };
        }
        if (this.opts.drawText) {
          this.band("TYPE BURST!!", this.h * 0.5, UI.lime, 1000, true);
        }
        break;
      case "garbageLanded":
        if (this.opts.drawText) {
          this.chip(`じゃま +${event.count}`, this.h * 0.14, UI.red, UI.white, 800);
        }
        break;
      case "garbageCancelled":
        if (this.opts.drawText) {
          this.chip(`相殺 ${event.count}!`, this.h * 0.14, UI.lime, UI.ink, 700);
        }
        break;
      case "allClear":
        if (!this.reducedMotion) {
          this.flash(UI.lime, 0.35);
          for (let i = 0; i < 3; i++) {
            this.rings.push({
              x: this.w / 2,
              y: this.h / 2,
              r: 10 + i * 24,
              vr: 700,
              age: 0,
              life: 600,
              color: i === 1 ? UI.ink : UI.cobalt,
              width: 6,
            });
          }
        }
        if (this.opts.drawText) {
          this.band("全消し!", this.h * 0.44, UI.lime, 1100, false);
          this.chip(`+${event.bonus.toLocaleString("en-US")}`, this.h * 0.56, UI.lime, UI.ink, 1100, true);
        }
        break;
      case "feverStarted":
        if (!this.reducedMotion) this.flash(UI.amber, 0.45);
        if (this.opts.drawText) {
          this.band("フィーバー!!", this.h * 0.42, UI.amber, 1000, false);
        }
        break;
      case "feverEnded":
        if (this.opts.drawText) {
          this.chip("フィーバー終了", this.h * 0.3, UI.ink, UI.amber, 700);
        }
        break;
      case "levelUp":
        if (this.opts.drawText) {
          this.chip(`レベル ${event.level}`, this.h * 0.26, UI.cobalt, UI.white, 900);
        }
        if (!this.reducedMotion) this.flash(UI.cobaltLight, 0.14);
        break;
      case "toppedOut":
        if (this.opts.drawText) {
          this.band("あふれた!", this.h / 2, UI.red, 1200, false);
        }
        break;
      default:
        break;
    }
  }

  private flash(color: string, alpha: number): void {
    this.flashColor = color;
    this.flashAlpha = Math.max(this.flashAlpha, alpha);
  }

  /** 中継のテロップのような斜めの札 */
  private chip(text: string, y: number, bg: string, fg: string, life: number, numeric = false): void {
    this.popups.push({
      text, x: this.w / 2, y, age: 0, life,
      size: numeric ? 30 : 22, color: fg, bg, look: "chip", numeric, stroke: false,
    });
  }

  /** 盤面を横切る帯。TYPE BURST・フィーバー・全消し・あふれた の4つだけに使う */
  private band(text: string, y: number, color: string, life: number, numeric: boolean): void {
    this.popups.push({
      text, x: this.w / 2, y, age: 0, life,
      size: numeric ? 64 : 46, color, bg: UI.ink, look: "band", numeric, stroke: false,
    });
  }

  private pushParticle(p: Omit<Particle, "age">): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.splice(0, this.particles.length - MAX_PARTICLES + 1);
    this.particles.push({ ...p, age: 0 });
  }

  private spawnExplosion(
    x: number,
    y: number,
    attribute: Attribute | null,
    kind: BlockView["kind"],
    chain = 1,
  ): void {
    // prefers-reduced-motion / 設定で動きを抑える場合、爆発の粒子は生成しない。
    // 連鎖やスコアの情報はポップアップ・HUDで残し、ランダムな視覚運動だけを省く。
    if (this.reducedMotion) return;

    let colors: string[];
    let core: string = UI.cobalt;
    if (kind === "bomb") colors = [UI.amber, "#D8341C", UI.ink];
    else if (kind === "prism") colors = PRISM_COLORS;
    else if (attribute) {
      colors = [ATTRIBUTE_STYLES[attribute].fill, ATTRIBUTE_STYLES[attribute].dark, ATTRIBUTE_STYLES[attribute].fill];
      core = ATTRIBUTE_STYLES[attribute].fill;
    } else colors = [GARBAGE_STYLE.dark, "#5B616E"];
    const pick = (): string => colors[Math.floor(Math.random() * colors.length)]!;

    const scale = this.opts.drawText ? 1 : 0.45;
    const boost = 1 + Math.min(Math.max(chain, 1), 8) * 0.12;

    // 消えた位置にふくらむ光
    this.pushParticle({
      kind: "glow", x, y, vx: 0, vy: 0, life: 280, size: this.opts.cellW * 0.6, color: core,
      rot: 0, spin: 0, gravity: 0, drag: 0,
    });
    // 回転しながら落ちる破片
    const shards = Math.round(12 * scale * boost);
    for (let i = 0; i < shards; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (90 + Math.random() * 300) * scale * boost;
      this.pushParticle({
        kind: "shard", x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 120 * scale,
        life: 520 + Math.random() * 380,
        size: (4 + Math.random() * 6) * scale,
        color: pick(),
        rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 18, gravity: 820, drag: 0.6,
      });
    }
    // 速度方向に伸びる光の筋
    const sparks = Math.round(9 * scale * boost);
    for (let i = 0; i < sparks; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (320 + Math.random() * 420) * scale * boost;
      this.pushParticle({
        kind: "spark", x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 220 + Math.random() * 200,
        size: (1.6 + Math.random() * 1.6) * scale,
        color: Math.random() < 0.3 ? UI.ink : pick(),
        rot: 0, spin: 0, gravity: 120, drag: 3.2,
      });
    }
  }

  /** ノーミスで打ち切ったブロックの周りに散るきらめき */
  private spawnSparkles(x: number, y: number): void {
    const scale = this.opts.drawText ? 1 : 0.45;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
      const speed = (110 + Math.random() * 90) * scale;
      this.pushParticle({
        kind: "star", x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40 * scale,
        life: 520 + Math.random() * 200,
        size: (7 + Math.random() * 5) * scale,
        color: i % 2 === 0 ? UI.cobalt : UI.ink,
        rot: 0, spin: 0, gravity: 60, drag: 2.4,
      });
    }
  }

  /** 新しいブロックや落下したブロックが積もったときの土ぼこり */
  private spawnDust(x: number, y: number): void {
    const scale = this.opts.drawText ? 1 : 0.45;
    for (let i = 0; i < 4; i++) {
      const dir = i < 2 ? -1 : 1;
      this.pushParticle({
        kind: "dust",
        x: x + dir * this.opts.cellW * 0.3, y,
        vx: dir * (30 + Math.random() * 60) * scale,
        vy: -(10 + Math.random() * 30) * scale,
        life: 300 + Math.random() * 160,
        size: (2.5 + Math.random() * 2.5) * scale,
        color: "rgba(11,13,18,0.5)",
        rot: 0, spin: 0, gravity: 40, drag: 3,
      });
    }
  }

  // ------------------------------------------------------------------
  // 描画
  // ------------------------------------------------------------------

  draw(snapshot: PlayerSnapshot, meta: FrameMeta, dtMs: number): void {
    const ctx = this.ctx;
    this.pulseMs += dtMs;
    ctx.save();
    ctx.clearRect(0, 0, this.w, this.h);

    // 設定をプレイ中に切り替えた場合も、直前に発生した運動演出を残さない。
    // ポップアップは静的な情報として描き続けるため、ここでは消さない。
    if (this.reducedMotion) {
      this.particles = [];
      this.rings = [];
      this.pendingPops = [];
      this.flashAlpha = 0;
    }

    this.releasePendingPops(dtMs);
    this.drawBackground(snapshot);
    this.drawBlocks(snapshot, dtMs);
    this.pressMs = Math.max(0, this.pressMs - dtMs);
    this.missMs = Math.max(0, this.missMs - dtMs);
    this.tipSparkPending = false;
    this.drawLockFx(dtMs);
    this.drawDangerLine(snapshot);
    if (this.opts.demoCue && this.firstDraw) this.drawDemoCue();
    this.updateAndDrawParticles(dtMs);
    this.updateAndDrawRings(dtMs);
    this.updateAndDrawPopups(dtMs);
    this.drawDangerVignette(snapshot);
    this.drawBigChainVignette(snapshot);
    this.drawFeverOverlay(snapshot);
    this.drawIncomingWarning(snapshot);
    this.drawSweep(dtMs);
    this.drawFlash(dtMs);
    if (this.opts.overlays) this.drawOverlay(meta);

    ctx.restore();
    this.firstDraw = false;
  }

  private releasePendingPops(dtMs: number): void {
    if (this.pendingPops.length === 0) return;
    const waiting: typeof this.pendingPops = [];
    for (const pop of this.pendingPops) {
      pop.delay -= dtMs;
      if (pop.delay > 0) waiting.push(pop);
      else this.spawnExplosion(pop.x, pop.y, pop.attribute, pop.kind, pop.chain);
    }
    this.pendingPops = waiting;
  }

  /** 初回だけ表示する、ゲームの目的が瞬時に伝わる軽量な操作ヒント */
  private drawDemoCue(): void {
    const ctx = this.ctx;
    const label = "言葉を打つと消える";
    const height = Math.min(30, Math.max(24, this.opts.cellH * 0.72));
    const size = Math.round(Math.max(12, Math.min(15, height * 0.5)));
    ctx.save();
    ctx.font = `900 ${size}px ${JP_FONT}`;
    const width = Math.min(this.w - this.opts.pad * 2, ctx.measureText(label).width + height * 1.4);
    const x = (this.w - width) / 2;
    const y = Math.max(this.opts.pad + 4, Math.min(this.h - height - this.opts.pad, this.h * 0.48));
    slantRect(ctx, x, y, width, height, height * 0.35);
    ctx.fillStyle = UI.lime;
    ctx.fill();
    ctx.strokeStyle = UI.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = UI.ink;
    ctx.fillText(label, this.w / 2, y + height / 2 + 1);
    ctx.restore();
  }

  /** 盤面の内側の左上・幅・高さ */
  private boardRect(): { x: number; y: number; w: number; h: number } {
    return {
      x: this.opts.pad,
      y: this.opts.pad,
      w: BOARD_COLS * this.opts.cellW,
      h: BOARD_ROWS * this.opts.cellH,
    };
  }

  private drawBackground(snapshot: PlayerSnapshot): void {
    const ctx = this.ctx;
    const small = !this.opts.drawText;
    const b = this.boardRect();
    ctx.fillStyle = UI.paper;
    ctx.fillRect(0, 0, this.w, this.h);
    // マスのある面をわずかに灰色にして、枠の外と区別する
    ctx.fillStyle = UI.board;
    ctx.fillRect(b.x, b.y, b.w, b.h);

    // 列の境目はごく薄い線、交点には中継画面の基準点のような小さな十字
    ctx.fillStyle = "rgba(11,13,18,0.045)";
    for (let c = 1; c < BOARD_COLS; c++) {
      ctx.fillRect(b.x + c * this.opts.cellW - 0.5, b.y, 1, b.h);
    }
    const m = small ? 2 : 4;
    ctx.strokeStyle = "rgba(11,13,18,0.2)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= BOARD_COLS; c++) {
      for (let r = 0; r <= BOARD_ROWS; r++) {
        const x = b.x + c * this.opts.cellW;
        const y = b.y + r * this.opts.cellH;
        ctx.moveTo(x - m, y);
        ctx.lineTo(x + m, y);
        ctx.moveTo(x, y - m);
        ctx.lineTo(x, y + m);
      }
    }
    ctx.stroke();

    // 行上昇の予告: 盤面の下端が琥珀色に脈打つ
    if (snapshot.riseWarningActive) {
      const pulse = this.reducedMotion ? 0.75 : 0.5 + 0.4 * Math.sin(this.pulseMs / 90);
      const glowH = small ? 8 : 26;
      const grad = ctx.createLinearGradient(0, b.y + b.h - glowH, 0, b.y + b.h);
      grad.addColorStop(0, "rgba(255,176,32,0)");
      grad.addColorStop(1, `rgba(255,176,32,${0.3 * pulse})`);
      ctx.fillStyle = grad;
      ctx.fillRect(b.x, b.y + b.h - glowH, b.w, glowH);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = UI.amber;
      ctx.fillRect(b.x, b.y + b.h + (small ? 1 : 3), b.w, small ? 2 : 4);
      ctx.globalAlpha = 1;
    }

    // 盤面の四隅のかぎ括弧。ふだんはコバルト、TYPE BURST が打てるときはライム、
    // フィーバー中は琥珀↔赤。動きを減らす設定でも色の変化は残す。
    let frame: string = UI.cobalt;
    let alpha = 1;
    let fullFrame = 0;
    if (snapshot.feverActive) {
      const mix = this.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(this.pulseMs / 130);
      frame = mix > 0.5 ? UI.red : UI.amber;
      alpha = this.reducedMotion ? 1 : 0.65 + 0.35 * Math.sin(this.pulseMs / 85);
      fullFrame = small ? 2 : 4;
    } else if (snapshot.burstReady) {
      // 白地ではライムの細線が見えにくいので、太い帯にして四隅を墨で締める
      frame = UI.lime;
      alpha = this.reducedMotion ? 1 : 0.7 + 0.3 * Math.sin(this.pulseMs / 160);
      fullFrame = small ? 2 : 6;
    }
    const compact = this.opts.cellW < 90;
    const off = small ? 3 : Math.min(8, Math.round(this.opts.pad * 0.45));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = frame;
    if (fullFrame > 0) {
      ctx.lineWidth = fullFrame;
      ctx.strokeRect(b.x - off, b.y - off, b.w + off * 2, b.h + off * 2);
    }
    ctx.globalAlpha = 1;
    if (snapshot.burstReady && !snapshot.feverActive) ctx.strokeStyle = UI.ink;
    cornerMarks(ctx, b.x - off, b.y - off, b.w + off * 2, b.h + off * 2, small ? 8 : compact ? 14 : 24, small ? 2 : compact ? 3 : 4);
    ctx.restore();
  }

  private drawDangerLine(snapshot: PlayerSnapshot): void {
    const ctx = this.ctx;
    const b = this.boardRect();
    const y = this.cellY(DANGER_ROW) + this.opts.cellH;
    ctx.save();
    // 危険なときは、線より上を赤い斜線で塗る
    if (snapshot.danger) {
      const a = this.reducedMotion ? 0.12 : 0.1 + 0.06 * Math.sin(this.pulseMs / 140);
      ctx.save();
      ctx.beginPath();
      ctx.rect(b.x, b.y, b.w, y - b.y);
      ctx.clip();
      ctx.strokeStyle = `rgba(255,74,61,${a})`;
      ctx.lineWidth = this.opts.drawText ? 6 : 3;
      const step = this.opts.drawText ? 18 : 9;
      ctx.beginPath();
      for (let x = b.x - (y - b.y); x < b.x + b.w; x += step) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + (y - b.y), b.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = snapshot.danger ? UI.red : "rgba(255,74,61,0.5)";
    ctx.fillRect(b.x, y - 1, b.w, 2);
    if (this.opts.drawText) {
      const label = "ここまで積もると終了";
      const compactLabel = this.opts.cellW < 90;
      const fs = compactLabel ? 10 : 12;
      ctx.font = `900 ${fs}px ${JP_FONT}`;
      const cw = ctx.measureText(label).width + fs * 1.8;
      const ch = Math.round(fs * 1.6);
      ctx.globalAlpha = snapshot.danger ? 1 : 0.72;
      slantRect(ctx, b.x, y - ch, cw, ch, ch * 0.32, "right");
      ctx.fillStyle = UI.red;
      ctx.fill();
      ctx.fillStyle = UI.white;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, b.x + fs * 0.55, y - ch / 2 + 1);
    }
    ctx.restore();
  }

  private drawDangerVignette(snapshot: PlayerSnapshot): void {
    if (!snapshot.danger || this.reducedMotion) return;
    const ctx = this.ctx;
    const alpha = 0.16 + 0.1 * Math.sin(this.pulseMs / 140);
    const grad = ctx.createRadialGradient(
      this.w / 2,
      this.h / 2,
      Math.min(this.w, this.h) * 0.42,
      this.w / 2,
      this.h / 2,
      Math.max(this.w, this.h) * 0.72,
    );
    grad.addColorStop(0, "rgba(255,74,61,0)");
    grad.addColorStop(1, `rgba(255,74,61,${alpha})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  /** 大連鎖スローモー(D-051): 拡張ヒットストップ中だけ縁をコバルトに絞り、注目を中央へ集める */
  private drawBigChainVignette(snapshot: PlayerSnapshot): void {
    if (!snapshot.bigChainImpact || this.reducedMotion) return;
    const ctx = this.ctx;
    const pulse = 0.34 + 0.14 * Math.sin(this.pulseMs / 55);
    const grad = ctx.createRadialGradient(
      this.w / 2,
      this.h / 2,
      Math.min(this.w, this.h) * 0.26,
      this.w / 2,
      this.h / 2,
      Math.max(this.w, this.h) * 0.65,
    );
    grad.addColorStop(0, "rgba(92,124,255,0)");
    grad.addColorStop(1, `rgba(92,124,255,${pulse})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  /** フィーバータイム(D-052): 盤面全体にごく薄い暖色のティントをかける */
  private drawFeverOverlay(snapshot: PlayerSnapshot): void {
    if (!snapshot.feverActive) return;
    const ctx = this.ctx;
    const alpha = this.reducedMotion ? 0.06 : 0.06 + 0.04 * Math.sin(this.pulseMs / 200);
    ctx.fillStyle = `rgba(255, 150, 40, ${alpha})`;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  private drawIncomingWarning(snapshot: PlayerSnapshot): void {
    if (snapshot.incomingGarbage <= 0) return;
    const ctx = this.ctx;
    const small = !this.opts.drawText;
    const blink = this.reducedMotion ? 1 : 0.7 + 0.3 * Math.sin(this.pulseMs / 110);
    const size = small ? 10 : 15;
    const label = `▼ じゃま ${snapshot.incomingGarbage}`;
    ctx.save();
    ctx.globalAlpha = blink;
    ctx.font = `900 ${size}px ${JP_FONT}`;
    const ch = Math.round(size * 1.6);
    const cw = ctx.measureText(label).width + size * 1.4;
    const x = this.w - this.opts.pad - cw;
    const y = this.opts.pad + 2;
    slantRect(ctx, x, y, cw, ch, ch * 0.35);
    ctx.fillStyle = UI.red;
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = UI.white;
    ctx.fillText(label, x + cw / 2, y + ch / 2 + 1);
    ctx.restore();
  }

  private drawFlash(dtMs: number): void {
    if (this.reducedMotion) {
      this.flashAlpha = 0;
      return;
    }
    if (this.flashAlpha <= 0.01) {
      this.flashAlpha = 0;
      return;
    }
    const ctx = this.ctx;
    ctx.globalAlpha = this.flashAlpha;
    ctx.fillStyle = this.flashColor;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalAlpha = 1;
    this.flashAlpha *= Math.exp(-dtMs / 110);
  }

  /**
   * ボム・プリズムを狙っている間だけ、消える範囲を盤面に示す(D-119)。
   * ボム=まわり9マスを黄色の点線で囲む / プリズム=消える色のブロックすべてに点線の枠。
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
      const x = this.cellX(c0) + 1;
      const y = this.cellY(r1) + 1;
      const w = (c1 - c0 + 1) * cellW - 2;
      const h = (r1 - r0 + 1) * cellH - 2;
      ctx.fillStyle = "rgba(255,176,32,0.16)";
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = UI.ink;
      ctx.lineWidth = 6;
      ctx.setLineDash([14, 8]);
      ctx.strokeRect(x, y, w, h);
      ctx.strokeStyle = UI.amber;
      ctx.lineWidth = 3.5;
      ctx.strokeRect(x, y, w, h);
    } else if (this.prismTarget) {
      for (const block of snapshot.blocks) {
        if (block.attribute !== this.prismTarget || block.state === "clearing") continue;
        const x = this.cellX(block.col) + 1;
        const y = this.cellY(block.row) + 1;
        ctx.setLineDash([]);
        ctx.strokeStyle = UI.white;
        ctx.lineWidth = 5;
        ctx.strokeRect(x, y, cellW - 2, cellH - 2);
        ctx.setLineDash([9, 6]);
        ctx.strokeStyle = UI.ink;
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x, y, cellW - 2, cellH - 2);
      }
    }
    ctx.restore();
  }

  private drawBlocks(snapshot: PlayerSnapshot, dtMs: number): void {
    const alive = new Set<number>();
    const smoothing = 1 - Math.exp(-dtMs / 55);
    this.prismTarget = snapshot.blocks.some((b) => b.kind === "prism") ? prismTargetOf(snapshot.blocks) : null;

    this.blockPos.clear();
    for (const block of snapshot.blocks) {
      alive.add(block.id);
      this.blockPos.set(block.id, { row: block.row, col: block.col });
      const targetX = this.cellX(block.col);
      const targetY = this.cellY(block.row);
      let pos = this.displayPos.get(block.id);
      if (!pos) {
        // 初期描画は即座に配置、それ以降の新ブロックは盤面の上から降ってくる
        pos = this.firstDraw
          ? { x: targetX, y: targetY }
          : { x: targetX, y: -this.opts.cellH * 1.4 };
        this.displayPos.set(block.id, pos);
      }
      if (this.reducedMotion) {
        pos.x = targetX;
        pos.y = targetY;
      } else {
        pos.x += (targetX - pos.x) * smoothing;
        pos.y += (targetY - pos.y) * smoothing;
        // 落ちてきたブロックが積もった瞬間に、つぶれと土ぼこりで重さを出す
        const dy = targetY - pos.y;
        if (dy > 6) {
          this.falling.add(block.id);
        } else if (this.falling.has(block.id) && Math.abs(dy) < 1.5) {
          this.falling.delete(block.id);
          pos.y = targetY;
          this.landing.set(block.id, 0);
          this.spawnDust(targetX + this.opts.cellW / 2, targetY + this.opts.cellH - 3);
        }
      }
      this.drawBlockWithFx(block, pos.x, pos.y, dtMs);
    }
    this.drawSpecialPreview(snapshot);

    for (const id of this.displayPos.keys()) {
      if (!alive.has(id)) this.displayPos.delete(id);
    }
    for (const id of this.clearStart.keys()) {
      if (!alive.has(id)) this.clearStart.delete(id);
    }
    for (const id of this.landing.keys()) {
      if (!alive.has(id)) this.landing.delete(id);
    }
    for (const id of this.falling) {
      if (!alive.has(id)) this.falling.delete(id);
    }
  }

  /** 着地のつぶれ・打鍵の押し込みをブロック単位で掛ける(盤面全体は動かさない, D-105) */
  private drawBlockWithFx(block: BlockView, x: number, y: number, dtMs: number): void {
    let sx = 1;
    let sy = 1;
    let anchorBottom = false;
    const land = this.landing.get(block.id);
    if (land !== undefined) {
      const t = land / 150;
      if (t >= 1) {
        this.landing.delete(block.id);
      } else {
        const k = Math.sin(Math.PI * t);
        sy = 1 - 0.14 * k;
        sx = 1 + 0.07 * k;
        anchorBottom = true;
        this.landing.set(block.id, land + dtMs);
      }
    }
    if (block.state === "locked" && this.pressMs > 0 && !this.reducedMotion) {
      const k = Math.sin(Math.PI * (1 - this.pressMs / 90));
      sx *= 1 - 0.045 * k;
      sy *= 1 - 0.06 * k;
    }
    if (sx === 1 && sy === 1) {
      this.drawBlock(block, x, y);
      return;
    }
    const ctx = this.ctx;
    const cx = x + this.opts.cellW / 2;
    const cy = anchorBottom ? y + this.opts.cellH - 3 : y + this.opts.cellH / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, sy);
    ctx.translate(-cx, -cy);
    this.drawBlock(block, x, y);
    ctx.restore();
  }

  /** 狙いが1つに決まった瞬間、ライムのかぎ括弧が外から吸い付く */
  private drawLockFx(dtMs: number): void {
    if (!this.lockFx) return;
    if (this.reducedMotion) {
      this.lockFx = null;
      return;
    }
    this.lockFx.age += dtMs;
    const t = this.lockFx.age / 200;
    const pos = this.displayPos.get(this.lockFx.id);
    if (t >= 1 || !pos) {
      this.lockFx = null;
      return;
    }
    const ctx = this.ctx;
    const small = !this.opts.drawText;
    const w = this.opts.cellW - 6;
    const h = this.opts.cellH - 6;
    const off = (small ? 3 : 6) + (small ? 8 : 20) * (1 - easeOutCubic(t));
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.65 * easeOutCubic(t);
    ctx.strokeStyle = UI.ink;
    cornerMarks(ctx, pos.x + 3 - off, pos.y + 3 - off, w + off * 2, h + off * 2, small ? 5 : 12, small ? 2 : 3);
    // 吸い付いた瞬間にブロック全体をライムで一瞬照らす
    ctx.globalAlpha = 0.28 * (1 - t);
    ctx.fillStyle = UI.lime;
    ctx.fillRect(pos.x + 3, pos.y + 3, w, h);
    ctx.restore();
  }

  /** TYPE BURST: ライムの光の帯が盤面を下から上へ走り抜ける */
  private drawSweep(dtMs: number): void {
    if (!this.sweep) return;
    if (this.reducedMotion) {
      this.sweep = null;
      return;
    }
    this.sweep.age += dtMs;
    const t = this.sweep.age / this.sweep.life;
    if (t >= 1) {
      this.sweep = null;
      return;
    }
    const ctx = this.ctx;
    const y = this.h * (1.1 - easeOutCubic(t) * 1.3);
    const band = this.h * 0.28;
    const grad = ctx.createLinearGradient(0, y - band, 0, y + band * 0.3);
    grad.addColorStop(0, "rgba(198,244,50,0)");
    grad.addColorStop(0.75, "rgba(198,244,50,0.8)");
    grad.addColorStop(1, "rgba(198,244,50,0)");
    ctx.save();
    ctx.globalAlpha = 1 - t * 0.8;
    ctx.fillStyle = grad;
    ctx.fillRect(0, y - band, this.w, band * 1.3);
    ctx.restore();
  }

  private blockStyle(block: BlockView): BlockStyle {
    if (block.kind === "bomb") return BOMB_STYLE;
    if (block.kind === "prism") return PRISM_STYLE;
    if (block.kind === "garbage" || block.attribute === null) return GARBAGE_STYLE;
    return ATTRIBUTE_STYLES[block.attribute];
  }

  /**
   * ブロックは角の立った平らな板(D-117)。下端に濃い帯で厚みを出し、
   * 左上の斜めの札に属性の形を入れる。狙っているブロックはライムで囲む。
   */
  private drawBlock(block: BlockView, x: number, y: number): void {
    const ctx = this.ctx;
    const style = this.blockStyle(block);
    const small = !this.opts.drawText;
    const w = this.opts.cellW - 6;
    const h = this.opts.cellH - 6;
    const bx = x + 3;
    const by = y + 3;
    const radius = small ? 2 : 3;
    const base = small ? 2 : 5;

    ctx.save();

    if (block.state === "clearing" && this.pulseMs >= (this.clearStart.get(block.id) ?? 0)) {
      // 白く光りながらふくらんで弾ける。始まった時刻をブロックごとに覚えておく
      let start = this.clearStart.get(block.id);
      if (start === undefined) {
        start = this.pulseMs;
        this.clearStart.set(block.id, start);
      }
      const t = this.reducedMotion ? 0 : Math.min(1, (this.pulseMs - start) / 200);
      const grow = this.reducedMotion ? 2 : 2 + 9 * easeOutCubic(t);
      // 白地の盤面でも弾けたのが分かるよう、白い板を墨の線で縁取り、外側に属性色の線を重ねる
      ctx.globalAlpha = 0.95 * (1 - t * 0.75);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(bx - grow, by - grow, w + grow * 2, h + grow * 2);
      ctx.strokeStyle = UI.ink;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx - grow, by - grow, w + grow * 2, h + grow * 2);
      if (!this.reducedMotion) {
        ctx.globalAlpha = (1 - t) * 0.9;
        ctx.strokeStyle = style.fill;
        ctx.lineWidth = 4;
        ctx.strokeRect(bx - grow - 4, by - grow - 4, w + grow * 2 + 8, h + grow * 2 + 8);
      }
      ctx.restore();
      return;
    }

    // 本体(平らな塗り)
    roundRect(ctx, bx, by, w, h, radius);
    ctx.fillStyle = style.fill;
    ctx.fill();

    ctx.save();
    roundRect(ctx, bx, by, w, h, radius);
    ctx.clip();
    if (block.kind === "garbage") {
      // じゃまブロックは色のない灰色に斜線で「ふさがれている」ことを示す
      ctx.strokeStyle = "rgba(11,13,18,0.13)";
      ctx.lineWidth = small ? 2 : 4;
      const step = small ? 6 : 12;
      ctx.beginPath();
      for (let sx = bx - h; sx < bx + w; sx += step) {
        ctx.moveTo(sx, by + h);
        ctx.lineTo(sx + h, by);
      }
      ctx.stroke();
    }
    if (block.kind === "bomb") {
      // ボムは下端に黄と黒の警告しま
      const band = small ? 4 : 9;
      ctx.fillStyle = UI.amber;
      ctx.fillRect(bx, by + h - band, w, band);
      ctx.fillStyle = UI.ink;
      const step = small ? 6 : 12;
      for (let sx = bx - band; sx < bx + w; sx += step) {
        ctx.beginPath();
        ctx.moveTo(sx, by + h);
        ctx.lineTo(sx + step / 2, by + h);
        ctx.lineTo(sx + step / 2 + band, by + h - band);
        ctx.lineTo(sx + band, by + h - band);
        ctx.closePath();
        ctx.fill();
      }
    } else if (block.kind === "prism") {
      // プリズムは白地に4色の枠
      const lw = small ? 2.5 : 5;
      const gradient = ctx.createLinearGradient(bx, by, bx + w, by + h);
      PRISM_COLORS.forEach((c, i) => gradient.addColorStop(i / (PRISM_COLORS.length - 1), c));
      ctx.strokeStyle = gradient;
      ctx.lineWidth = lw;
      roundRect(ctx, bx + lw / 2, by + lw / 2, w - lw, h - lw, radius);
      ctx.stroke();
    } else {
      // 上端の光と下端の厚み
      ctx.fillStyle = block.attribute === "light" ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.2)";
      ctx.fillRect(bx, by, w, small ? 1 : 1.5);
      ctx.fillStyle = style.dark;
      ctx.fillRect(bx, by + h - base, w, base);
    }
    ctx.restore();
    // 白地の上で黄色いブロックの輪郭が溶けないよう、すべてのブロックに薄い墨の縁を付ける
    ctx.strokeStyle = "rgba(11,13,18,0.22)";
    ctx.lineWidth = 1;
    roundRect(ctx, bx + 0.5, by + 0.5, w - 1, h - 1, radius);
    ctx.stroke();

    // 属性の札(左上の斜めの板)と形
    if (small) {
      ctx.globalAlpha = 0.85;
      this.drawIcon(block, bx + 5, by + 5, 2.6, style.text === UI.ink ? UI.ink : UI.white);
      ctx.globalAlpha = 1;
    } else {
      ctx.save();
      roundRect(ctx, bx, by, w, h, radius);
      ctx.clip();
      const k = Math.min(1, this.opts.cellW / 110);
      // 特殊ブロックの札は少し大きくして、属性の札と区別する
      const special = block.kind === "bomb" || block.kind === "prism";
      const tabW = (special ? 32 : 27) * k;
      const tabH = (special ? 19 : 16) * k;
      slantRect(ctx, bx, by, tabW, tabH, 6 * k, "right");
      ctx.fillStyle = block.kind === "bomb" ? UI.amber : block.kind === "prism" ? UI.ink : style.dark;
      ctx.fill();
      // プリズムは右上に「消える色」の札を出す
      if (block.kind === "prism" && this.prismTarget) {
        const target = ATTRIBUTE_STYLES[this.prismTarget];
        const sw = 30 * k;
        slantRect(ctx, bx + w - sw, by, sw, tabH, 6 * k, "left");
        ctx.fillStyle = target.fill;
        ctx.fill();
        ctx.strokeStyle = UI.ink;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
      const iconColor = block.kind === "bomb" ? UI.ink : style.text === UI.ink && block.kind !== "prism" ? UI.ink : UI.white;
      this.drawIcon(block, bx + (special ? 12.5 : 10.5) * k, by + (special ? 9.5 : 8) * k, (special ? 5.4 : 4.6) * k, iconColor);
      if (block.kind === "prism" && this.prismTarget) {
        const target = ATTRIBUTE_STYLES[this.prismTarget];
        this.drawShape(target.shape, bx + w - 13 * k, by + 9.5 * k, 4.6 * k, target.text);
      }
    }

    // 状態ごとの縁取り
    if (block.state === "locked") {
      // 墨・ライム・墨の三重の縁。白地の上でも黄色いブロックの上でも狙いがはっきり見える
      ctx.strokeStyle = UI.ink;
      ctx.lineWidth = small ? 3 : 4;
      roundRect(ctx, bx + 0.5, by + 0.5, w - 1, h - 1, radius);
      ctx.stroke();
      ctx.strokeStyle = UI.lime;
      ctx.lineWidth = small ? 2 : 4;
      roundRect(ctx, bx - 2, by - 2, w + 4, h + 4, radius + 1);
      ctx.stroke();
      ctx.strokeStyle = UI.ink;
      ctx.lineWidth = small ? 1 : 1.5;
      roundRect(ctx, bx - 4.5, by - 4.5, w + 9, h + 9, radius + 2);
      ctx.stroke();
      const off = small ? 4 : 8;
      cornerMarks(ctx, bx - off, by - off, w + off * 2, h + off * 2, small ? 5 : 12, small ? 2 : 3);
    } else if (block.state === "charged") {
      // 打ち終わって、弾ける順番を待っている。ライムで満たして「もう打てている」と伝える
      const pulse = this.reducedMotion ? 0.4 : 0.34 + 0.14 * Math.sin(this.pulseMs / 45);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = UI.lime;
      roundRect(ctx, bx, by, w, h, radius);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = UI.lime;
      ctx.lineWidth = small ? 2 : 4;
      roundRect(ctx, bx - 1, by - 1, w + 2, h + 2, radius);
      ctx.stroke();
      ctx.strokeStyle = UI.ink;
      ctx.lineWidth = small ? 1 : 1.5;
      roundRect(ctx, bx - 3.5, by - 3.5, w + 7, h + 7, radius + 1);
      ctx.stroke();
    } else if (block.state === "candidate") {
      ctx.strokeStyle = "rgba(255,255,255,0.95)";
      ctx.lineWidth = 2;
      roundRect(ctx, bx + 1, by + 1, w - 2, h - 2, radius);
      ctx.stroke();
    } else if (this.highContrast) {
      // High Contrast: 未選択ブロックの縁も常にはっきり見せる
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 2;
      roundRect(ctx, bx + 1, by + 1, w - 2, h - 2, radius);
      ctx.stroke();
    }

    if (this.opts.drawText) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const layout = this.layoutText(block.displayText, w - 14);
      ctx.font = `bold ${layout.size}px ${JP_FONT}`;
      const darkText = style.text === UI.ink;

      const drawLine = (line: string, ly: number): void => {
        if (this.highContrast && !darkText) {
          // 縁取りでブロック色に関わらず視認性を確保する
          ctx.lineWidth = Math.max(3, layout.size / 6);
          ctx.strokeStyle = "rgba(8,10,20,0.9)";
          ctx.strokeText(line, bx + w / 2, ly, w - 10);
        }
        ctx.fillStyle = style.text;
        ctx.fillText(line, bx + w / 2, ly, w - 10);
      };

      if (layout.lines.length === 1) {
        const ruby = this.furiganaFor(block.displayText, w - 16);
        if (ruby) {
          drawLine(layout.lines[0]!, by + h / 2 + 7);
          ctx.font = `bold ${ruby.size}px ${JP_FONT}`;
          const ry = by + h / 2 + 7 - layout.size / 2 - ruby.size / 2 - 2;
          if (this.highContrast && !darkText) {
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(8,10,20,0.9)";
            ctx.strokeText(ruby.text, bx + w / 2, ry, w - 16);
          }
          ctx.fillStyle = darkText ? "rgba(11,13,18,0.78)" : "rgba(255,255,255,0.86)";
          ctx.fillText(ruby.text, bx + w / 2, ry, w - 16);
        } else {
          drawLine(layout.lines[0]!, by + h / 2);
        }
      } else {
        const lineGap = layout.size + 3;
        drawLine(layout.lines[0]!, by + h / 2 - lineGap / 2 + 1);
        drawLine(layout.lines[1]!, by + h / 2 + lineGap / 2 + 1);
      }

      // 打った分だけ下端の帯がライムで埋まる
      if ((block.state === "locked" || block.state === "candidate") && block.progress > 0) {
        const barH = base + 1;
        ctx.fillStyle = "rgba(11,13,18,0.75)";
        ctx.fillRect(bx, by + h - barH, w, barH);
        ctx.fillStyle = block.state === "locked" ? UI.lime : "rgba(255,255,255,0.85)";
        ctx.fillRect(bx, by + h - barH, w * block.progress, barH);
        if (block.state === "locked" && this.tipSparkPending && !this.reducedMotion) {
          const tipX = bx + w * block.progress;
          const tipY = by + h - barH / 2;
          for (let i = 0; i < 5; i++) {
            const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
            const speed = 120 + Math.random() * 180;
            this.pushParticle({
              kind: "spark", x: tipX, y: tipY,
              vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
              life: 160 + Math.random() * 120, size: 1.6, color: i % 2 === 0 ? UI.lime : "#ffffff",
              rot: 0, spin: 0, gravity: 300, drag: 3,
            });
          }
        }
      }
    }

    if (this.missMs > 0 && (block.state === "locked" || block.state === "candidate")) {
      ctx.globalAlpha = 0.55 * (this.missMs / 180);
      ctx.fillStyle = UI.red;
      roundRect(ctx, bx, by, w, h, radius);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private drawIcon(block: BlockView, x: number, y: number, r: number, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    if (block.kind === "garbage") {
      // 錠前
      ctx.strokeStyle = color;
      ctx.lineWidth = r * 0.4;
      ctx.beginPath();
      ctx.arc(x, y - r * 0.35, r * 0.65, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillRect(x - r, y - r * 0.2, r * 2, r * 1.5);
      ctx.restore();
      return;
    }
    if (block.kind === "bomb") {
      // ボム: 球 + 導火線の火花
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y + r * 0.2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = r * 0.35;
      ctx.beginPath();
      ctx.moveTo(x + r * 0.4, y - r * 0.4);
      ctx.lineTo(x + r, y - r);
      ctx.stroke();
      ctx.fillStyle = UI.red;
      ctx.beginPath();
      ctx.arc(x + r * 1.1, y - r * 1.1, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (block.kind === "prism") {
      // 虹の菱形
      const grad = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
      grad.addColorStop(0, PRISM_COLORS[0]!);
      grad.addColorStop(0.5, PRISM_COLORS[3]!);
      grad.addColorStop(1, PRISM_COLORS[1]!);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x, y - r * 1.2);
      ctx.lineTo(x + r * 1.2, y);
      ctx.lineTo(x, y + r * 1.2);
      ctx.lineTo(x - r * 1.2, y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.restore();
    this.drawShape(block.attribute ? ATTRIBUTE_STYLES[block.attribute].shape : "circle", x, y, r, color);
  }

  /** 属性の形(▲●◆★) */
  private drawShape(shape: AttributeStyle["shape"], x: number, y: number, r: number, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    switch (shape) {
      case "triangle":
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y + r * 0.85);
        ctx.lineTo(x - r, y + r * 0.85);
        break;
      case "circle":
        ctx.arc(x, y, r * 0.9, 0, Math.PI * 2);
        break;
      case "diamond":
        ctx.moveTo(x, y - r * 1.1);
        ctx.lineTo(x + r * 1.1, y);
        ctx.lineTo(x, y + r * 1.1);
        ctx.lineTo(x - r * 1.1, y);
        break;
      case "star": {
        for (let i = 0; i < 10; i++) {
          const radius = i % 2 === 0 ? r * 1.25 : r * 0.5;
          const angle = (Math.PI / 5) * i - Math.PI / 2;
          const px = x + Math.cos(angle) * radius;
          const py = y + Math.sin(angle) * radius;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        break;
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** 1行で入り切らなければ2行に分けて、できるだけ大きな文字で描く */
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

    const maxSize = Math.round(22 * this.fontScale);
    const minSize = Math.round(14 * this.fontScale);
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
      let size = Math.round(18 * this.fontScale);
      const minTwoLine = Math.round(10 * this.fontScale);
      while (size > minTwoLine && !(fits(lines[0]!, size) && fits(lines[1]!, size))) {
        size -= 1;
      }
      layout = { size, lines };
    }
    this.textCache.set(text, layout);
    return layout;
  }

  private updateAndDrawParticles(dtMs: number): void {
    if (this.reducedMotion) {
      this.particles = [];
      return;
    }
    const ctx = this.ctx;
    const dt = dtMs / 1000;
    const next: Particle[] = [];
    for (const p of this.particles) {
      p.age += dtMs;
      if (p.age >= p.life) continue;
      const t = p.age / p.life;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      ctx.save();
      switch (p.kind) {
        case "shard": {
          ctx.globalAlpha = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size * 0.35, p.size, p.size * 0.7);
          break;
        }
        case "spark": {
          ctx.globalAlpha = 1 - t;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
          ctx.stroke();
          break;
        }
        case "glow": {
          const r = p.size * (0.5 + easeOutCubic(t) * 0.9);
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          grad.addColorStop(0, p.color);
          grad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.globalAlpha = (1 - t) * 0.35;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case "dust": {
          ctx.globalAlpha = (1 - t) * 0.5;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (1 + t), 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case "star": {
          const s = p.size * (t < 0.3 ? t / 0.3 : 1 - (t - 0.3) * 0.8);
          ctx.globalAlpha = 1 - t * 0.6;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p.x - s, p.y);
          ctx.lineTo(p.x + s, p.y);
          ctx.moveTo(p.x, p.y - s);
          ctx.lineTo(p.x, p.y + s);
          ctx.stroke();
          break;
        }
      }
      ctx.restore();
      next.push(p);
    }
    this.particles = next;
  }

  /** 衝撃波はブロックと同じ四角で広げる */
  private updateAndDrawRings(dtMs: number): void {
    if (this.reducedMotion) {
      this.rings = [];
      return;
    }
    const ctx = this.ctx;
    const next: Ring[] = [];
    for (const ring of this.rings) {
      ring.age += dtMs;
      if (ring.age >= ring.life) continue;
      ring.r += (ring.vr * dtMs) / 1000;
      const t = ring.age / ring.life;
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = ring.width * (1 - t * 0.6);
      const half = ring.r * 0.86;
      ctx.strokeRect(ring.x - half, ring.y - half * 0.78, half * 2, half * 1.56);
      next.push(ring);
    }
    ctx.globalAlpha = 1;
    this.rings = next;
  }

  private popupFont(popup: Popup, size = popup.size): string {
    return popup.numeric
      ? `italic 800 ${size}px ${NUM_FONT}`
      : `900 ${size}px ${JP_FONT}`;
  }

  private updateAndDrawPopups(dtMs: number): void {
    const ctx = this.ctx;
    const next: Popup[] = [];
    for (const popup of this.popups) {
      popup.age += dtMs;
      if (popup.age >= popup.life) continue;
      const t = popup.age / popup.life;
      const look = popup.look ?? "text";
      if (look === "band") {
        this.drawBandPopup(popup, t);
        next.push(popup);
        continue;
      }
      // reduced-motion 時はポップアップをその場に固定し、拡大・浮上・フェードを
      // 行わない。イベントの内容自体は短時間そのまま表示して情報を残す。
      const anim = popup.anim ?? "rise";
      let animationScale: number;
      if (this.reducedMotion) animationScale = 1;
      else if (anim === "stamp") {
        // 大きく出て、一度沈んでから少し戻る(ハンコを押す動き)
        animationScale =
          t < 0.1 ? 1.9 - 0.98 * (t / 0.1) : t < 0.18 ? 0.92 + 0.12 * ((t - 0.1) / 0.08) : 1.04 - 0.04 * Math.min(1, (t - 0.18) / 0.1);
      } else if (look === "chip") {
        animationScale = t < 0.1 ? 0.8 + (t / 0.1) * 0.2 : 1;
      } else {
        animationScale = t < 0.15 ? 0.6 + (t / 0.15) * 0.55 : 1.15 - t * 0.15;
      }
      const font = this.popupFont(popup);
      const subSize = Math.round(Math.max(14, popup.size * 0.3));
      const subFont = `900 ${subSize}px ${JP_FONT}`;
      const subH = Math.round(subSize * 1.55);
      // 斜体の数字は右へはみ出すので、札との間を広めに取る
      const subGap = Math.round(popup.size * (popup.numeric ? 0.2 : 0.08)) + 4;

      ctx.font = font;
      const mainW = ctx.measureText(popup.text).width;
      let subW = 0;
      if (popup.sub) {
        ctx.font = subFont;
        subW = ctx.measureText(popup.sub).width + subSize * 1.3;
      }
      const chipH = Math.round(popup.size * 1.55);
      const totalW = look === "chip" ? mainW + chipH * 1.1 : mainW + (popup.sub ? subGap + subW : 0);

      // Attract/Heroの小さなCanvasでは、大きな演出文字が枠から切れないよう制限する。
      let scale = animationScale;
      let popupX = popup.x;
      let popupY = this.reducedMotion || anim === "stamp" ? popup.y : popup.y - t * (anim === "fly" ? 70 : look === "chip" ? 16 : 30);
      if (anim === "fly" && !this.reducedMotion) popupX += easeOutCubic(t) * 24;
      if (this.opts.popupBounds) {
        const margin = Math.max(12, this.opts.pad + 4);
        const availableWidth = popupSafeWidth(this.w, 1, margin);
        // Leave a few logical pixels for the stroke and shadow. The resulting scale includes
        // the animation overshoot, so it remains inside the viewport at its largest frame.
        const visualSafety = 24;
        scale = constrainPopupScale(totalW, animationScale, Math.max(24, availableWidth - visualSafety));

        const halfWidth = (totalW * scale + visualSafety) / 2;
        popupX = Math.min(this.w - margin - halfWidth, Math.max(margin + halfWidth, popupX));
        const halfHeight = Math.max(12, popup.size * scale * 0.65);
        popupY = Math.min(this.h - margin - halfHeight, Math.max(margin + halfHeight, popupY));
      }
      ctx.save();
      ctx.globalAlpha = this.reducedMotion ? 1 : t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
      ctx.translate(popupX, popupY);

      // 連鎖の勢いを示す集中線(最初の一瞬だけ)
      if (popup.lines && !this.reducedMotion && t < 0.45) {
        const a = (0.45 - t) / 0.45;
        ctx.save();
        ctx.globalAlpha = a * 0.6;
        ctx.strokeStyle = popup.subBg ?? popup.color;
        ctx.lineWidth = 3;
        ctx.lineCap = "butt";
        const r1 = popup.size * 0.7;
        const r2 = r1 + 26 + 60 * (1 - a);
        for (let i = 0; i < 16; i++) {
          const ang = (i / 16) * Math.PI * 2 + 0.1;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * r1 * 1.6, Math.sin(ang) * r1 * 0.8);
          ctx.lineTo(Math.cos(ang) * r2 * 1.6, Math.sin(ang) * r2 * 0.8);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.scale(scale, scale);
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";

      if (look === "chip") {
        const cw = totalW;
        slantRect(ctx, -cw / 2, -chipH / 2, cw, chipH, chipH * 0.35);
        ctx.fillStyle = popup.bg ?? UI.cobalt;
        ctx.fill();
        if (popup.bg === UI.ink || popup.bg === UI.lime) {
          // 墨の札は文字色で、ライムの札は墨で縁取り、白地の上でも形を保つ
          ctx.strokeStyle = popup.bg === UI.ink ? popup.color : UI.ink;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.font = font;
        ctx.fillStyle = popup.color;
        ctx.textAlign = "center";
        ctx.fillText(popup.text, 0, popup.numeric ? 2 : 1);
        ctx.restore();
        next.push(popup);
        continue;
      }

      const left = -totalW / 2;
      ctx.font = font;
      if (popup.stroke !== false) {
        ctx.lineWidth = Math.max(4, popup.size / 9);
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#ffffff";
        ctx.strokeText(popup.text, left, 0);
      }
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.text, left, 0);
      if (popup.sub) {
        // 「れんさ」は数字の右下に斜めの札で添える
        const sx = left + mainW + subGap;
        const sy = popup.size * 0.18 - subH / 2;
        slantRect(ctx, sx, sy, subW, subH, subH * 0.35);
        ctx.fillStyle = popup.subBg ?? UI.cobalt;
        ctx.fill();
        if (popup.subBg === UI.lime) {
          ctx.strokeStyle = UI.ink;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.font = subFont;
        ctx.fillStyle = popup.subFg ?? UI.white;
        ctx.textAlign = "center";
        ctx.fillText(popup.sub, sx + subW / 2, sy + subH / 2 + 1);
      }
      ctx.restore();
      next.push(popup);
    }
    this.popups = next;
  }

  /**
   * 盤面を横切る帯。左から差し込まれ、最後は右へ抜ける(中継の速報テロップ)。
   * 動きを減らす設定では、その場に出して消すだけにする。
   */
  private drawBandPopup(popup: Popup, t: number): void {
    const ctx = this.ctx;
    const bandH = Math.round(popup.size * 1.55);
    const top = Math.max(0, Math.min(this.h - bandH, popup.y - bandH / 2));
    let from = 0;
    let to = this.w;
    if (!this.reducedMotion) {
      if (t < 0.12) to = this.w * easeOutCubic(t / 0.12);
      else if (t > 0.84) from = this.w * easeOutCubic((t - 0.84) / 0.16);
    }
    if (to - from < 1) return;
    const accent = Math.max(10, this.w * 0.045);
    ctx.save();
    ctx.beginPath();
    ctx.rect(from, top - 2, to - from, bandH + 4);
    ctx.clip();
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = popup.bg ?? UI.ink;
    ctx.fillRect(0, top, this.w, bandH);
    ctx.globalAlpha = 1;
    ctx.fillStyle = popup.color;
    ctx.fillRect(0, top - 2, this.w, 2);
    ctx.fillRect(0, top + bandH, this.w, 2);
    slantRect(ctx, -accent * 0.4, top, accent * 1.4, bandH, bandH * 0.3, "right");
    ctx.fill();
    slantRect(ctx, this.w - accent, top, accent * 1.4, bandH, bandH * 0.3, "left");
    ctx.fill();

    const font = this.popupFont(popup);
    ctx.font = font;
    const textW = ctx.measureText(popup.text).width;
    const maxW = this.w - accent * 2 - 24;
    const pop = this.reducedMotion ? 1 : t < 0.12 ? 1.18 - 0.18 * (t / 0.12) : 1;
    const scale = Math.min(pop, maxW / Math.max(1, textW));
    ctx.translate(this.w / 2, top + bandH / 2);
    ctx.scale(scale, scale);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = popup.color;
    ctx.fillText(popup.text, 0, popup.numeric ? 3 : 1);
    ctx.restore();
  }

  private drawOverlay(meta: FrameMeta): void {
    const ctx = this.ctx;
    if (meta.phase === "countdown") {
      // 中継の「本番前」。明るい幕に墨の大きな数字
      ctx.fillStyle = "rgba(236,238,241,0.9)";
      ctx.fillRect(0, 0, this.w, this.h);
      const seconds = Math.max(1, Math.ceil(meta.countdownMsLeft / 1000));
      const frac = 1 - ((meta.countdownMsLeft % 1000) || 1000) / 1000;
      const scale = this.reducedMotion ? 1 : 1 + frac * 0.2;
      ctx.save();
      ctx.translate(this.w / 2, this.h / 2);
      ctx.scale(scale, scale);
      ctx.font = `italic 800 160px ${NUM_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = UI.ink;
      ctx.fillText(String(seconds), 0, 4);
      ctx.restore();
      // 1秒ごとに縮むライムの帯
      const barW = Math.max(10, 120 * (1 - frac));
      slantRect(ctx, this.w / 2 - 60, this.h / 2 + 78, barW, 10, 4);
      ctx.fillStyle = UI.lime;
      ctx.fill();
      ctx.strokeStyle = UI.ink;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.font = `bold 16px ${JP_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#2A2E36";
      ctx.fillText("キーボードの英数入力モードで待機", this.w / 2, this.h / 2 + 118);
    } else if (meta.phase === "playing") {
      if (meta.elapsedMs < 650) {
        ctx.save();
        ctx.globalAlpha = this.reducedMotion ? 1 : 1 - meta.elapsedMs / 650;
        const cw = 280;
        const ch = 128;
        slantRect(ctx, (this.w - cw) / 2, (this.h - ch) / 2, cw, ch, 40);
        ctx.fillStyle = UI.lime;
        ctx.fill();
        ctx.strokeStyle = UI.ink;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.font = `italic 800 110px ${NUM_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = UI.ink;
        ctx.fillText("GO!", this.w / 2, this.h / 2 + 6);
        ctx.restore();
      }
    } else if (meta.phase === "ended" && meta.endText) {
      ctx.fillStyle = "rgba(236,238,241,0.6)";
      ctx.fillRect(0, 0, this.w, this.h);
      const color = meta.endColor ?? "#ffffff";
      const ascii = /^[ -~…]+$/.test(meta.endText);
      this.drawBandPopup(
        {
          text: meta.endText, x: this.w / 2, y: this.h / 2, age: 0, life: 1,
          size: ascii ? 72 : 52, color, bg: UI.ink, look: "band", numeric: ascii,
        },
        0.5,
      );
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * サイトのボタンや順位の札と同じ、斜めに切った四角の経路を作る。
 * both=左右とも斜め / right=右端だけ斜め / left=左端だけ斜め
 */
function slantRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  s: number,
  edges: "both" | "right" | "left" = "both",
): void {
  const leftCut = edges === "right" ? 0 : s;
  const rightCut = edges === "left" ? 0 : s;
  ctx.beginPath();
  ctx.moveTo(x + leftCut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - rightCut, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

/** 四隅のかぎ括弧。色は呼び出し側の strokeStyle を使う */
function cornerMarks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  lineWidth: number,
): void {
  const l = Math.min(len, w / 2, h / 2);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  ctx.beginPath();
  ctx.moveTo(x, y + l);
  ctx.lineTo(x, y);
  ctx.lineTo(x + l, y);
  ctx.moveTo(x + w - l, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + l);
  ctx.moveTo(x + w, y + h - l);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - l, y + h);
  ctx.moveTo(x + l, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - l);
  ctx.stroke();
}

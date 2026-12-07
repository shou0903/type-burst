/**
 * SNS共有カード(1200x630)の描画。
 *
 * 設計方針(D-091、見た目はD-120で新デザインへ):
 * - OG画像はサーバーではなく「クライアントのcanvasで描いてアップロード」する。
 *   @vercel/og(Satori)方式だと日本語フォントを数MB同梱する必要があり、
 *   ニックネームなど任意の日本語を確実に描ける保証がない。クライアントで描けば
 *   ページが読み込んだ書体(Murecho・Barlow Condensed)やOSの書体がそのまま使える。
 * - 生成はユーザーが共有を押した時だけ。全リザルトで生成・保存すると
 *   Redisの容量が無駄に膨らむ。
 * - 見た目はサイトと同じ「中継番組の画面」。明るい地・墨の帯・コバルト・ライム。
 *   角は丸めず、斜めに切るのは札だけ。ライムは主役の数字の下線と、サイトのURLだけに使う。
 */

export type ShareAccent = "fire" | "water" | "wind" | "light";

export interface ShareStat {
  label: string;
  value: string;
}

export interface ShareCardData {
  /** 右上の札に出すモード名(サバイバル・CPU対戦など) */
  eyebrow: string;
  /** モード名の右に添える条件(難易度・日付など) */
  eyebrowSub: string;
  /** 条件の札の色(難易度に対応する属性色) */
  accent: ShareAccent;
  /** 左のコバルトの板に出す見出しと値(ランク・順位・勝敗) */
  badgeLabel: string;
  badgeValue: string;
  /** 主役の数値 */
  headline: string;
  headlineLabel: string;
  /** 下段に並べる指標(2〜4個) */
  stats: ShareStat[];
  nickname: string | null;
}

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;

/** 盤面のブロックと同じ属性色(BoardRenderer と揃える) */
const ACCENTS: Record<ShareAccent, { fill: string; text: string }> = {
  fire: { fill: "#D8341C", text: "#FFFFFF" },
  water: { fill: "#1E4BF0", text: "#FFFFFF" },
  wind: { fill: "#08875C", text: "#FFFFFF" },
  light: { fill: "#F5C21A", text: "#0B0D12" },
};

const STAGE = "#ECEEF1";
const PAPER = "#FFFFFF";
const INK = "#0B0D12";
const LABEL = "#5B616E";
const LINE = "rgba(11, 13, 18, 0.12)";
const COBALT = "#1238E8";
const COBALT_SOFT = "#C9D3FB";
const LIME = "#C6F432";

const JP = '"Murecho", "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif';
/** 数字用。日本語の字(「位」「日」など)は Murecho へ落ちる */
const NUM = `"Barlow Condensed", "Arial Narrow", ${JP}`;

const PAD = 48;
const HEADER_H = 88;
const CARD_TOP = 124;
const CARD_BOTTOM = 516;
const BADGE_RIGHT = 352;
const CONTENT_X = 400;
const CONTENT_RIGHT = SHARE_CARD_WIDTH - PAD - 40;
const FOOTER_TOP = 558;
const NICKNAME_MAX_WIDTH = 360;
const ICON_SRC = "/icon-512.png";

/**
 * 描く前に書体とアイコンを読み込む。カードは開いた瞬間に見せたいので、
 * 間に合わなければ待たずに代わりの書体で描く(最大 timeoutMs)。
 */
export async function prepareShareCard(
  data: ShareCardData,
  timeoutMs = 1500,
): Promise<{ icon: HTMLImageElement | null }> {
  const sample = [
    data.eyebrow,
    data.eyebrowSub,
    data.badgeLabel,
    data.badgeValue,
    data.headlineLabel,
    data.nickname ?? "",
    ...data.stats.flatMap((stat) => [stat.label, stat.value]),
    "TYPE BURST 無料・登録なしで遊べる日本語タイピング",
  ].join("");

  const fonts =
    typeof document !== "undefined" && document.fonts
      ? Promise.all([
          document.fonts.load('700 52px "Barlow Condensed"', "0123456789,.:%"),
          document.fonts.load('italic 800 44px "Barlow Condensed"', "TYPE BURST"),
          document.fonts.load('700 24px "Murecho"', sample),
          document.fonts.load('900 24px "Murecho"', sample),
        ]).catch(() => undefined)
      : Promise.resolve(undefined);

  const icon = new Promise<HTMLImageElement | null>((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = ICON_SRC;
  });

  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
  const [, loadedIcon] = await Promise.race([
    Promise.all([fonts, icon]),
    timeout.then(() => [undefined, null] as const),
  ]);
  return { icon: loadedIcon ?? null };
}

export function drawShareCard(
  canvas: HTMLCanvasElement,
  data: ShareCardData,
  icon: CanvasImageSource | null = null,
): void {
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2Dコンテキストを取得できませんでした");

  ctx.fillStyle = STAGE;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);
  ctx.textBaseline = "alphabetic";

  drawHeader(ctx, data, icon);
  drawCard(ctx);
  drawBadge(ctx, data);
  drawHeadline(ctx, data);
  drawStats(ctx, data);
  drawFooter(ctx);
}

// ------------------------------------------------------------------
// 各パーツ
// ------------------------------------------------------------------

/** 墨の帯: アイコンとロゴ、右にモードと条件の札 */
function drawHeader(
  ctx: CanvasRenderingContext2D,
  data: ShareCardData,
  icon: CanvasImageSource | null,
): void {
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, HEADER_H);

  let x = PAD;
  if (icon) {
    ctx.drawImage(icon, x, 18, 52, 52);
    x += 52 + 16;
  }
  ctx.font = `italic 800 46px ${NUM}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("TYPE BURST", x, 61);

  // 右から: 条件(属性色) → モード(コバルト)
  const accent = ACCENTS[data.accent];
  ctx.font = `900 24px ${JP}`;
  const subW = ctx.measureText(data.eyebrowSub).width + 48;
  const subX = SHARE_CARD_WIDTH - PAD - subW;
  slantRect(ctx, subX, 22, subW, 44, 10);
  ctx.fillStyle = accent.fill;
  ctx.fill();
  ctx.fillStyle = accent.text;
  ctx.textAlign = "center";
  ctx.fillText(data.eyebrowSub, subX + subW / 2, 53);

  const modeW = ctx.measureText(data.eyebrow).width + 48;
  const modeX = subX - modeW + 4;
  slantRect(ctx, modeX, 22, modeW, 44, 10);
  ctx.fillStyle = COBALT;
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(data.eyebrow, modeX + modeW / 2, 53);
  ctx.textAlign = "left";
}

/** 白い板と、四隅のコバルトのかぎ括弧(サイトの映像枠と同じ) */
function drawCard(ctx: CanvasRenderingContext2D): void {
  const left = PAD;
  const right = SHARE_CARD_WIDTH - PAD;
  ctx.fillStyle = PAPER;
  ctx.fillRect(left, CARD_TOP, right - left, CARD_BOTTOM - CARD_TOP);

  const o = 10;
  const len = 24;
  const w = 4;
  ctx.fillStyle = COBALT;
  for (const [cx, cy, dx, dy] of [
    [left - o, CARD_TOP - o, 1, 1],
    [right + o, CARD_TOP - o, -1, 1],
    [left - o, CARD_BOTTOM + o, 1, -1],
    [right + o, CARD_BOTTOM + o, -1, -1],
  ] as const) {
    ctx.fillRect(dx > 0 ? cx : cx - len, dy > 0 ? cy : cy - w, len, w);
    ctx.fillRect(dx > 0 ? cx : cx - w, dy > 0 ? cy : cy - len, w, len);
  }
}

/** 左のコバルトの板: ランク・順位・勝敗 */
function drawBadge(ctx: CanvasRenderingContext2D, data: ShareCardData): void {
  ctx.beginPath();
  ctx.moveTo(PAD, CARD_TOP);
  ctx.lineTo(BADGE_RIGHT, CARD_TOP);
  ctx.lineTo(BADGE_RIGHT - 28, CARD_BOTTOM);
  ctx.lineTo(PAD, CARD_BOTTOM);
  ctx.closePath();
  ctx.fillStyle = COBALT;
  ctx.fill();

  ctx.font = `700 26px ${JP}`;
  ctx.fillStyle = COBALT_SOFT;
  ctx.fillText(data.badgeLabel, PAD + 36, CARD_TOP + 64);

  // 英数字だけなら細長い数字書体で大きく、日本語を含むなら和文書体で収める
  const ascii = /^[\x20-\x7E]+$/.test(data.badgeValue);
  const maxWidth = BADGE_RIGHT - PAD - 84;
  let size = ascii ? 196 : 112;
  const family = ascii ? `italic 800 SIZEpx ${NUM}` : `900 SIZEpx ${JP}`;
  ctx.font = family.replace("SIZE", String(size));
  while (ctx.measureText(data.badgeValue).width > maxWidth && size > 40) {
    size -= 4;
    ctx.font = family.replace("SIZE", String(size));
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(data.badgeValue, PAD + 32, CARD_BOTTOM - 72);
}

/** 主役の数字と、その下のライムの線 */
function drawHeadline(ctx: CanvasRenderingContext2D, data: ShareCardData): void {
  ctx.font = `700 26px ${JP}`;
  ctx.fillStyle = LABEL;
  ctx.fillText(data.headlineLabel, CONTENT_X, CARD_TOP + 64);

  if (data.nickname) {
    ctx.font = `900 28px ${JP}`;
    ctx.fillStyle = INK;
    ctx.textAlign = "right";
    ctx.fillText(clip(ctx, data.nickname, NICKNAME_MAX_WIDTH), CONTENT_RIGHT, CARD_TOP + 64);
    ctx.textAlign = "left";
  }

  // 桁が増えても右端を割らないよう自動で縮める
  const maxWidth = CONTENT_RIGHT - CONTENT_X;
  let size = 176;
  ctx.font = `700 ${size}px ${NUM}`;
  while (ctx.measureText(data.headline).width > maxWidth && size > 72) {
    size -= 4;
    ctx.font = `700 ${size}px ${NUM}`;
  }
  const width = ctx.measureText(data.headline).width;
  ctx.fillStyle = INK;
  ctx.fillText(data.headline, CONTENT_X - 4, CARD_TOP + 222);

  ctx.fillStyle = LIME;
  ctx.fillRect(CONTENT_X, CARD_TOP + 244, Math.max(width, 120), 14);
}

/** 下段の指標。細い線で区切り、ラベルは小さく、値は数字書体で */
function drawStats(ctx: CanvasRenderingContext2D, data: ShareCardData): void {
  const stats = data.stats.slice(0, 4);
  if (stats.length === 0) return;
  const top = CARD_TOP + 284;
  ctx.fillStyle = LINE;
  ctx.fillRect(CONTENT_X, top, CONTENT_RIGHT - CONTENT_X, 2);

  const cellWidth = (CONTENT_RIGHT - CONTENT_X) / stats.length;
  stats.forEach((stat, index) => {
    const x = CONTENT_X + cellWidth * index + (index > 0 ? 24 : 0);
    if (index > 0) {
      ctx.fillStyle = LINE;
      ctx.fillRect(CONTENT_X + cellWidth * index, top + 20, 2, 68);
    }
    ctx.font = `700 20px ${JP}`;
    ctx.fillStyle = LABEL;
    ctx.fillText(clip(ctx, stat.label, cellWidth - 28), x, top + 44);
    ctx.font = `700 50px ${NUM}`;
    ctx.fillStyle = INK;
    ctx.fillText(clip(ctx, stat.value, cellWidth - 28), x, top + 94);
  });
}

/** 墨の帯: ライムの札にサイトのURL、右に一言 */
function drawFooter(ctx: CanvasRenderingContext2D): void {
  const h = SHARE_CARD_HEIGHT - FOOTER_TOP;
  ctx.fillStyle = INK;
  ctx.fillRect(0, FOOTER_TOP, SHARE_CARD_WIDTH, h);

  ctx.font = `700 34px ${NUM}`;
  const url = "type-burst.com";
  const chipW = ctx.measureText(url).width + PAD + 40;
  ctx.beginPath();
  ctx.moveTo(0, FOOTER_TOP);
  ctx.lineTo(chipW, FOOTER_TOP);
  ctx.lineTo(chipW - 16, SHARE_CARD_HEIGHT);
  ctx.lineTo(0, SHARE_CARD_HEIGHT);
  ctx.closePath();
  ctx.fillStyle = LIME;
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.fillText(url, PAD, FOOTER_TOP + 48);

  ctx.font = `700 22px ${JP}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "right";
  ctx.fillText("無料・登録なしで遊べる日本語タイピング", SHARE_CARD_WIDTH - PAD, FOOTER_TOP + 45);
  ctx.textAlign = "left";
}

// ------------------------------------------------------------------
// 描画ヘルパー
// ------------------------------------------------------------------

/** 左右の辺を斜めに切った札の形 */
function slantRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  slant: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + slant, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - slant, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

function clip(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let result = text;
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
}

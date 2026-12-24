import type { Attribute, BlockKind } from "@type-burst/game-core";

/**
 * キーキャップの絵(D-151)。ブロックを、指で押せる本物のキーの形で描く。
 * ここは形と色だけを持つ。状態(狙っている・消えた)の扱いは BoardRenderer。
 */

export type AttributeShape = "triangle" | "circle" | "diamond" | "star";

export interface CapStyle {
  /** 指が触れる面の、上側と下側の色 */
  faceTop: string;
  face: string;
  /** 側面の、上側と下側の色 */
  side: string;
  sideDark: string;
  text: string;
  /** キーの下の光に使う色 */
  glow: readonly [number, number, number];
}

export const INK = "#0B0D12";

// 白文字(黄色は黒文字)と面の色のコントラストは、下側・上側とも 4.5:1 以上
export const ATTRIBUTE_CAPS: Record<Attribute, CapStyle & { shape: AttributeShape }> = {
  fire: { faceTop: "#DE3A21", face: "#CF2C14", side: "#A81F0C", sideDark: "#6E1105", text: "#FFFFFF", glow: [255, 74, 44], shape: "triangle" },
  water: { faceTop: "#2B5CFF", face: "#1C49EC", side: "#1535B8", sideDark: "#0B1F78", text: "#FFFFFF", glow: [60, 120, 255], shape: "circle" },
  wind: { faceTop: "#0A8A5D", face: "#067A51", side: "#045C3C", sideDark: "#023A26", text: "#FFFFFF", glow: [30, 235, 150], shape: "diamond" },
  light: { faceTop: "#FFD83D", face: "#F9C510", side: "#D09A00", sideDark: "#8C6500", text: INK, glow: [255, 205, 40], shape: "star" },
};

const GARBAGE_CAP: CapStyle = { faceTop: "#D3D8E1", face: "#C2C8D3", side: "#959DAC", sideDark: "#616979", text: INK, glow: [190, 200, 220] };
const BOMB_CAP: CapStyle = { faceTop: "#2A2D38", face: "#1A1C25", side: "#FFB020", sideDark: "#B87400", text: "#FFFFFF", glow: [255, 170, 30] };
const PRISM_CAP: CapStyle = { faceTop: "#FFFFFF", face: "#F1F4FA", side: "#FFFFFF", sideDark: "#C9D0DE", text: INK, glow: [235, 242, 255] };

export const PRISM_COLORS = ["#DE3A21", "#F9C510", "#0A8A5D", "#2B5CFF"] as const;

export function capStyle(kind: BlockKind, attribute: Attribute | null): CapStyle {
  if (kind === "bomb") return BOMB_CAP;
  if (kind === "prism") return PRISM_CAP;
  if (kind === "garbage" || attribute === null) return GARBAGE_CAP;
  return ATTRIBUTE_CAPS[attribute];
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export interface CapFace {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CapGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 110px幅を1とした縮尺 */
  k: number;
  /** 手前の側面の高さ。狙っているキーではここにローマ字を出すため広げる */
  lip: number;
}

export function capFace(g: CapGeometry): CapFace {
  const inset = 5 * g.k;
  const top = 2.5 * g.k;
  return { x: g.x + inset, y: g.y + top, w: g.w - inset * 2, h: g.h - top - g.lip };
}

/** 文字を除いたキーの本体を描き、文字を置ける面を返す */
export function paintCap(
  ctx: CanvasRenderingContext2D,
  g: CapGeometry,
  kind: BlockKind,
  attribute: Attribute | null,
  /** 手前の側面を黒くする(ローマ字を読みやすくするため) */
  darkLip = false,
): CapFace {
  const style = capStyle(kind, attribute);
  const { k } = g;
  const face = capFace(g);
  const outerR = 11 * k;
  const faceR = 9 * k;

  // 側面
  roundRect(ctx, g.x, g.y, g.w, g.h, outerR);
  if (darkLip) {
    ctx.fillStyle = INK;
  } else {
    const side = ctx.createLinearGradient(0, g.y, 0, g.y + g.h);
    side.addColorStop(0, style.side);
    side.addColorStop(0.72, style.side);
    side.addColorStop(1, style.sideDark);
    ctx.fillStyle = side;
  }
  ctx.fill();

  if (!darkLip && kind === "bomb") {
    // ボム: 側面が黄と黒の警告しま
    ctx.save();
    roundRect(ctx, g.x, g.y, g.w, g.h, outerR);
    ctx.clip();
    ctx.fillStyle = INK;
    const step = 13 * k;
    for (let sx = g.x - g.h; sx < g.x + g.w; sx += step * 2) {
      ctx.beginPath();
      ctx.moveTo(sx, g.y + g.h);
      ctx.lineTo(sx + step, g.y + g.h);
      ctx.lineTo(sx + step + g.h, g.y);
      ctx.lineTo(sx + g.h, g.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (!darkLip && kind === "prism") {
    // プリズム: 側面が4色
    const rainbow = ctx.createLinearGradient(g.x, 0, g.x + g.w, 0);
    PRISM_COLORS.forEach((c, i) => rainbow.addColorStop(i / (PRISM_COLORS.length - 1), c));
    roundRect(ctx, g.x, g.y, g.w, g.h, outerR);
    ctx.fillStyle = rainbow;
    ctx.fill();
  }

  // 指が触れる面。上がわずかに明るく、左右は指に沿ってくぼんで見えるよう陰影を付ける
  const grad = ctx.createLinearGradient(0, face.y, 0, face.y + face.h);
  grad.addColorStop(0, style.faceTop);
  grad.addColorStop(1, style.face);
  roundRect(ctx, face.x, face.y, face.w, face.h, faceR);
  ctx.fillStyle = grad;
  ctx.fill();
  const dish = ctx.createLinearGradient(face.x, 0, face.x + face.w, 0);
  dish.addColorStop(0, "rgba(0,0,0,0.13)");
  dish.addColorStop(0.18, "rgba(0,0,0,0)");
  dish.addColorStop(0.86, "rgba(255,255,255,0)");
  dish.addColorStop(1, "rgba(255,255,255,0.12)");
  ctx.fillStyle = dish;
  ctx.fill();

  if (kind === "garbage") {
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = "rgba(11,13,18,0.09)";
    ctx.lineWidth = 5 * k;
    ctx.beginPath();
    for (let sx = face.x - face.h; sx < face.x + face.w; sx += 14 * k) {
      ctx.moveTo(sx, face.y + face.h);
      ctx.lineTo(sx + face.h, face.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 面の上のふちに落ちる光
  ctx.save();
  roundRect(ctx, face.x, face.y, face.w, face.h, faceR);
  ctx.clip();
  ctx.strokeStyle = attribute === "light" || kind === "prism" || kind === "garbage" ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.42)";
  ctx.lineWidth = Math.max(1, 2.4 * k);
  roundRect(ctx, face.x, face.y + 0.4 * k, face.w, face.h + 10, faceR);
  ctx.stroke();
  ctx.restore();

  return face;
}

/** キーの左上に入れる印。色が見分けにくくても、形で4色を区別できる */
export function paintLegend(
  ctx: CanvasRenderingContext2D,
  kind: BlockKind,
  attribute: Attribute | null,
  x: number,
  y: number,
  r: number,
): void {
  const style = capStyle(kind, attribute);
  ctx.save();
  ctx.fillStyle = kind === "bomb" ? "#FFB020" : style.text;
  ctx.strokeStyle = ctx.fillStyle;
  if (kind === "garbage") {
    ctx.lineWidth = r * 0.45;
    ctx.beginPath();
    ctx.arc(x, y - r * 0.35, r * 0.62, Math.PI, 0);
    ctx.stroke();
    ctx.fillRect(x - r, y - r * 0.2, r * 2, r * 1.4);
  } else if (kind === "bomb") {
    ctx.beginPath();
    ctx.arc(x, y + r * 0.2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = r * 0.4;
    ctx.beginPath();
    ctx.moveTo(x + r * 0.5, y - r * 0.5);
    ctx.lineTo(x + r * 1.15, y - r * 1.15);
    ctx.stroke();
  } else if (kind === "prism") {
    PRISM_COLORS.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, r * 1.15, (i * Math.PI) / 2 - Math.PI / 2, ((i + 1) * Math.PI) / 2 - Math.PI / 2);
      ctx.closePath();
      ctx.fill();
    });
  } else if (attribute) {
    shapePath(ctx, ATTRIBUTE_CAPS[attribute].shape, x, y, r);
    ctx.fill();
  }
  ctx.restore();
}

export function shapePath(ctx: CanvasRenderingContext2D, shape: AttributeShape, x: number, y: number, r: number): void {
  ctx.beginPath();
  if (shape === "triangle") {
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y + r * 0.85);
    ctx.lineTo(x - r, y + r * 0.85);
  } else if (shape === "circle") {
    ctx.arc(x, y, r * 0.92, 0, Math.PI * 2);
  } else if (shape === "diamond") {
    ctx.moveTo(x, y - r * 1.12);
    ctx.lineTo(x + r * 1.12, y);
    ctx.lineTo(x, y + r * 1.12);
    ctx.lineTo(x - r * 1.12, y);
  } else {
    for (let i = 0; i < 10; i++) {
      const radius = i % 2 === 0 ? r * 1.25 : r * 0.54;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
}

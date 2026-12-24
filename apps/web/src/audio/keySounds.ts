/**
 * キースイッチの音の合成(D-151)。録音は使わず、本物のスイッチの音の成り立ちを真似て作る。
 *  - 底打ち: 指で押し切ったキーが板に当たる低い「コトッ」
 *  - 接点:   軸ごとに違う、短く高い「カチッ」
 *  - 戻り:   指を離したキーが上に当たる、軽い音
 * 同じ波形の繰り返しは機械的に聞こえるので、少しずつ違う音を複数用意して順ぐりに使う。
 */

export const SWITCH_TYPES = ["linear", "tactile", "clicky"] as const;
export type SwitchType = (typeof SWITCH_TYPES)[number];

export const SWITCH_LABELS: Record<SwitchType, { name: string; note: string }> = {
  linear: { name: "コトコト", note: "低くてやわらかい" },
  tactile: { name: "カタカタ", note: "軽くて歯切れがいい" },
  clicky: { name: "カチカチ", note: "高くてはっきり" },
};

export function isSwitchType(value: unknown): value is SwitchType {
  return (SWITCH_TYPES as readonly unknown[]).includes(value);
}

interface Mode {
  /** 共鳴の高さ(Hz)・減衰(ms)・大きさ */
  freq: number;
  decayMs: number;
  gain: number;
}

interface SwitchRecipe {
  /** 底打ちの共鳴 */
  body: readonly Mode[];
  /** 当たった瞬間のざらつき。cutoff が低いほどこもる */
  impact: { gain: number; decayMs: number; cutoff: number };
  /** 接点の「カチッ」。底打ちより少し早く鳴る */
  click: { gain: number; freq: number; decayMs: number } | null;
}

const RECIPES: Record<SwitchType, SwitchRecipe> = {
  linear: {
    body: [
      { freq: 185, decayMs: 26, gain: 0.8 },
      { freq: 410, decayMs: 15, gain: 0.45 },
      { freq: 980, decayMs: 8, gain: 0.2 },
    ],
    impact: { gain: 0.5, decayMs: 5, cutoff: 0.2 },
    click: null,
  },
  tactile: {
    body: [
      { freq: 260, decayMs: 19, gain: 0.6 },
      { freq: 720, decayMs: 12, gain: 0.42 },
      { freq: 1750, decayMs: 7, gain: 0.26 },
    ],
    impact: { gain: 0.6, decayMs: 5, cutoff: 0.42 },
    click: { gain: 0.16, freq: 2700, decayMs: 3 },
  },
  clicky: {
    body: [
      { freq: 300, decayMs: 16, gain: 0.45 },
      { freq: 1150, decayMs: 9, gain: 0.3 },
      { freq: 2600, decayMs: 6, gain: 0.24 },
    ],
    impact: { gain: 0.45, decayMs: 4, cutoff: 0.6 },
    click: { gain: 0.6, freq: 4300, decayMs: 5 },
  },
};

/** 再現できる乱数。同じ設定なら毎回同じ音になる */
function mulberry(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1打ぶんの波形(-1〜1、最大0.9にそろえる)。release=true は指を離したときの音 */
export function renderKeySound(type: SwitchType, variant: number, sampleRate: number, release = false): Float32Array {
  const recipe = RECIPES[type];
  const random = mulberry(variant * 97 + (release ? 13 : 0) + SWITCH_TYPES.indexOf(type) * 1009);
  const length = Math.floor(sampleRate * (release ? 0.05 : 0.11));
  const out = new Float32Array(length);
  const wobble = (amount: number): number => 1 + (random() - 0.5) * amount;
  const pitch = wobble(0.09) * (release ? 1.55 : 1);
  const decay = release ? 0.55 : 1;
  const hitAt = Math.floor(sampleRate * (recipe.click && !release ? 0.007 * wobble(0.4) : 0));

  for (const mode of recipe.body) {
    const freq = mode.freq * pitch * wobble(0.05);
    const tau = (mode.decayMs * decay * wobble(0.15) * sampleRate) / 1000;
    const gain = mode.gain * wobble(0.2) * (release && mode.freq < 500 ? 0.35 : 1);
    for (let i = hitAt; i < length; i++) {
      const t = i - hitAt;
      out[i]! += Math.sin((2 * Math.PI * freq * t) / sampleRate) * gain * Math.exp(-t / tau);
    }
  }
  let low = 0;
  const impactTau = (recipe.impact.decayMs * decay * sampleRate) / 1000;
  for (let i = hitAt; i < length; i++) {
    low += (random() * 2 - 1 - low) * recipe.impact.cutoff;
    out[i]! += low * recipe.impact.gain * Math.exp(-(i - hitAt) / impactTau);
  }
  if (recipe.click) {
    const tau = (recipe.click.decayMs * sampleRate) / 1000;
    const freq = recipe.click.freq * wobble(0.08);
    for (let i = 0; i < length; i++) {
      out[i]! +=
        (Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.7 + (random() * 2 - 1) * 0.3) *
        recipe.click.gain * (release ? 0.7 : 1) * Math.exp(-i / tau);
    }
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const fade = Math.floor(sampleRate * 0.004);
  for (let i = 0; i < length; i++) {
    out[i]! *= (0.9 / (peak || 1)) * Math.min(1, (length - 1 - i) / fade, (i + 1) / 8);
  }
  return out;
}

/**
 * キーの下のライト(D-151)。盤面をキーボードに見立て、消した場所から光の波を走らせる。
 *
 * 盤面全体を粗い格子(1マス = SUB×SUB 点)で計算し、小さな画像にしてから引き伸ばして描く。
 * 光がなめらかに広がって見え、計算も1フレームあたり数千点で済む。
 * ゲームの判定には関わらない。見た目だけに使う。
 */

export const LED_SUB = 6;

export type Rgb = readonly [number, number, number];

export const LED = {
  cobalt: [40, 90, 255],
  lime: [190, 255, 40],
  red: [255, 58, 40],
  amber: [255, 170, 30],
  white: [235, 242, 255],
} as const satisfies Record<string, Rgb>;

/** レベルが上がるごとに、ふだんの光の色が移り変わる。長く続けた手応えを色で見せる */
const LEVEL_COLORS: readonly (readonly [Rgb, Rgb])[] = [
  [[30, 80, 255], [20, 160, 255]],
  [[0, 150, 255], [0, 220, 190]],
  [[0, 200, 140], [120, 230, 60]],
  [[120, 90, 255], [230, 70, 220]],
  [[255, 60, 160], [255, 120, 60]],
  [[255, 150, 30], [255, 70, 50]],
];

export function levelColors(level: number): readonly [Rgb, Rgb] {
  const index = Math.max(0, Math.floor(level) - 1) % LEVEL_COLORS.length;
  return LEVEL_COLORS[index]!;
}

interface Wave {
  x: number;
  y: number;
  color: Rgb;
  strength: number;
  /** 1秒に広がるマス数 */
  speed: number;
  width: number;
  age: number;
  life: number;
}

export interface LedState {
  level: number;
  danger: boolean;
  fever: boolean;
  burstReady: boolean;
  reducedMotion: boolean;
}

const MAX_WAVES = 12;

export class LedField {
  readonly width: number;
  readonly height: number;
  /** RGBA。明るさは不透明度で表す */
  readonly pixels: Uint8ClampedArray;
  private waves: Wave[] = [];
  /** マスごとの点灯。1マス3値(RGB) */
  private readonly cells: Float32Array;
  private timeMs = 0;

  constructor(private readonly cols: number, private readonly rows: number) {
    this.width = cols * LED_SUB;
    this.height = rows * LED_SUB;
    this.pixels = new Uint8ClampedArray(this.width * this.height * 4);
    this.cells = new Float32Array(cols * rows * 3);
  }

  clear(): void {
    this.waves = [];
    this.cells.fill(0);
  }

  /** row は 0 = 最下段。マスの中心から光の輪を広げる */
  wave(row: number, col: number, color: Rgb, strength: number, speed = 11, width = 0.9): void {
    if (this.waves.length >= MAX_WAVES) this.waves.shift();
    this.waves.push({
      x: col + 0.5,
      y: this.rows - row - 0.5,
      color,
      strength,
      speed,
      width,
      age: 0,
      life: (13 / speed) * 1000,
    });
  }

  /** 1マスを光らせる。すぐに消えていく */
  pulse(row: number, col: number, color: Rgb, strength = 1): void {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return;
    const i = ((this.rows - 1 - row) * this.cols + col) * 3;
    for (let k = 0; k < 3; k++) {
      this.cells[i + k] = Math.max(this.cells[i + k]!, color[k]! * strength);
    }
  }

  pulseRow(row: number, color: Rgb, strength: number): void {
    for (let col = 0; col < this.cols; col++) this.pulse(row, col, color, strength);
  }

  update(dtMs: number, state: LedState): void {
    this.timeMs += dtMs;
    if (state.reducedMotion) this.clear();
    const decay = Math.exp(-dtMs / 230);
    for (let i = 0; i < this.cells.length; i++) this.cells[i]! *= decay;
    this.waves = this.waves.filter((w) => (w.age += dtMs) < w.life);

    const t = state.reducedMotion ? 0 : this.timeMs / 1000;
    const [a, b] = levelColors(state.level);
    const live = this.waves.map((w) => ({
      x: w.x,
      y: w.y,
      r: (w.age / 1000) * w.speed,
      gain: w.strength * (1 - w.age / w.life),
      width: w.width + (w.age / 1000) * 0.5,
      color: w.color,
    }));
    const dangerPulse = state.danger ? 0.3 + (state.reducedMotion ? 0 : 0.18 * Math.sin(t * 7)) : 0;

    let p = 0;
    for (let py = 0; py < this.height; py++) {
      const y = (py + 0.5) / LED_SUB;
      const cy = Math.min(this.rows - 1, Math.max(0, y - 0.5));
      const r0 = Math.floor(cy);
      const r1 = Math.min(this.rows - 1, r0 + 1);
      const fy = cy - r0;
      for (let px = 0; px < this.width; px++) {
        const x = (px + 0.5) / LED_SUB;
        // ふだんの光: 2色がゆっくり流れる
        const mix = 0.5 + 0.5 * Math.sin(x * 0.7 + y * 0.45 - t * 0.25);
        const base = 0.2 + 0.04 * Math.sin(x * 0.9 - y * 0.6 + t * 0.3);
        let r = (a[0] * mix + b[0] * (1 - mix)) * base;
        let g = (a[1] * mix + b[1] * (1 - mix)) * base;
        let bl = (a[2] * mix + b[2] * (1 - mix)) * base;

        if (state.fever) {
          // ふちから琥珀色の光がにじむ。流れる模様は目が疲れるので入れない
          const edge = Math.min(x, this.cols - x, y, this.rows - y);
          const k = 1.25 * Math.exp(-edge / 0.55);
          r = r * (1 - Math.min(1, k)) + LED.amber[0] * k;
          g = g * (1 - Math.min(1, k)) + LED.amber[1] * k;
          bl = bl * (1 - Math.min(1, k)) + LED.amber[2] * k;
        } else if (state.burstReady) {
          // 下側が静かに灯る。くり返し動かさない
          const k = 0.42 * Math.max(0, y / this.rows - 0.35);
          r += LED.lime[0] * k;
          g += LED.lime[1] * k;
          bl += LED.lime[2] * k;
        }
        if (dangerPulse > 0) {
          const k = dangerPulse * Math.max(0.25, 1.25 - y * 0.16);
          r = r * (1 - k) + 255 * k * 1.3;
          g *= 1 - k;
          bl *= 1 - k;
        }

        // となりのマスとなめらかにつなぐ。四角い跡を残さない
        const cx = Math.min(this.cols - 1, Math.max(0, x - 0.5));
        const c0 = Math.floor(cx);
        const fx = cx - c0;
        const c1 = Math.min(this.cols - 1, c0 + 1);
        const i00 = (r0 * this.cols + c0) * 3;
        const i01 = (r0 * this.cols + c1) * 3;
        const i10 = (r1 * this.cols + c0) * 3;
        const i11 = (r1 * this.cols + c1) * 3;
        const w00 = (1 - fx) * (1 - fy);
        const w01 = fx * (1 - fy);
        const w10 = (1 - fx) * fy;
        const w11 = fx * fy;
        const cells = this.cells;
        r += cells[i00]! * w00 + cells[i01]! * w01 + cells[i10]! * w10 + cells[i11]! * w11;
        g += cells[i00 + 1]! * w00 + cells[i01 + 1]! * w01 + cells[i10 + 1]! * w10 + cells[i11 + 1]! * w11;
        bl += cells[i00 + 2]! * w00 + cells[i01 + 2]! * w01 + cells[i10 + 2]! * w10 + cells[i11 + 2]! * w11;

        for (const w of live) {
          const d = (Math.hypot(x - w.x, y - w.y) - w.r) / w.width;
          if (d > 2.2 || d < -2.2) continue;
          const k = w.gain * Math.exp(-d * d);
          r += w.color[0] * k;
          g += w.color[1] * k;
          bl += w.color[2] * k;
        }

        const peak = Math.max(r, g, bl, 1);
        const norm = 255 / peak;
        this.pixels[p] = r * norm;
        this.pixels[p + 1] = g * norm;
        this.pixels[p + 2] = bl * norm;
        this.pixels[p + 3] = Math.min(255, peak);
        p += 4;
      }
    }
  }
}

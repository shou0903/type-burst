import type { BurstTier } from "@type-burst/game-core";
import { popSpacingMs } from "../render/popTiming";
import { renderKeySound, type SwitchType } from "./keySounds";

/**
 * Web Audio API による効果音シンセ。外部音源ファイルとループBGMは使わない(D-052)。
 * AudioContext はユーザー操作後に初期化する(ブラウザの自動再生制限対応)。
 *
 * D-116 で音作りを全面的に見直した:
 *  - 出力段にコンプレッサーを置き、大連鎖やバーストで音が重なっても割れないようにする
 *  - 連鎖・バースト・ファンファーレだけに短い残響(生成インパルス)を送り、打鍵音は乾いたまま
 *  - すべての音に数msのアタックを付けてクリックノイズを消す
 *  - 打鍵音は「1語の中で正しく打ち進めるほど音程が上がる」ため、入力の勢いが耳で分かる
 *  - 連鎖音は段数ごとに和音が音階を上がり、深い連鎖ほど華やかになる
 *
 * D-151 で「キーボードを打つ音」に作り替えた:
 *  - 打鍵音は本物のスイッチの構造から合成し、3種類から選べる(keySounds.ts)
 *  - 打ったキーと消えたキーは、盤面の左右の位置から聞こえる
 *  - キーが外れる音は「ポンッ」と抜ける音。れんさは鐘の和音が一段ずつ上がり、4段目から低音が加わる
 */

const KEY_VARIANTS = 6;

/** C メジャー・ペンタトニック(C D E G A)を複数オクターブ並べた周波数表 */
const PENTATONIC: readonly number[] = (() => {
  const steps = [0, 2, 4, 7, 9];
  const out: number[] = [];
  for (let octave = 0; octave < 4; octave++) {
    for (const s of steps) out.push(261.63 * 2 ** (octave + s / 12));
  }
  return out;
})();

interface ToneOptions {
  type?: OscillatorType;
  gain?: number;
  endFreq?: number;
  delayMs?: number;
  attackMs?: number;
  /** 残響へ送る量(0〜1) */
  reverb?: number;
  detune?: number;
  /** 左右の位置(-1=左 〜 1=右) */
  pan?: number;
}

interface NoiseOptions {
  delayMs?: number;
  filter?: BiquadFilterType;
  freq?: number;
  endFreq?: number;
  q?: number;
  reverb?: number;
  attackMs?: number;
  pan?: number;
}

/**
 * れんさ1〜10段目の和音(ハ長調)。段が進むほど明るく高くなり、
 * 4・7・10段目で大きく開けて「ここまで来た」と感じる並びにする。
 */
const CHAIN_CHORDS: readonly (readonly number[])[] = [
  [60, 64, 67],
  [62, 65, 69],
  [64, 67, 71],
  [65, 69, 72, 76],
  [67, 71, 74, 79],
  [69, 72, 76, 81],
  [72, 76, 79, 84],
  [74, 77, 81, 86],
  [76, 79, 83, 88],
  [72, 79, 84, 88, 91],
];
const CHAIN_BASS: readonly number[] = [36, 38, 40, 41, 43, 45, 48, 38, 40, 36];

function midi(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

/** 盤面の列(0〜5)を左右の位置に直す。端でも片耳だけにはしない */
function panOf(col: number | undefined): number {
  return col === undefined ? 0 : Math.max(-1, Math.min(1, (col - 2.5) / 2.5)) * 0.55;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private dry: GainNode | null = null;
  private wet: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  /** 現在の語の中で連続して正しく打ったキー数。打鍵音の音程に使う */
  private streak = 0;
  private keyBuffers = new Map<string, AudioBuffer[]>();
  private keyTurn = 0;
  private level = 0.8;
  enabled = true;
  /** 打鍵音の種類 */
  switchType: SwitchType = "tactile";

  /** createContext はテストで音を書き出すときだけ差し替える */
  constructor(private readonly createContext: () => AudioContext = () => new AudioContext()) {}

  /** 効果音全体の大きさ(0〜1) */
  get volume(): number {
    return this.level;
  }

  set volume(value: number) {
    this.level = Math.max(0, Math.min(1, value));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.masterGain(), this.ctx.currentTime, 0.01);
  }

  /** 耳で感じる大きさがつまみの位置に比例するよう、2乗でかける。既定の0.8で従来と同じ大きさ */
  private masterGain(): number {
    return 0.86 * this.level ** 2;
  }

  /** ユーザー操作イベント内で呼ぶこと */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    try {
      const ctx = this.createContext();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;
      comp.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = this.masterGain();
      master.connect(comp);

      const dry = ctx.createGain();
      dry.gain.value = 1;
      dry.connect(master);

      const convolver = ctx.createConvolver();
      convolver.buffer = this.makeImpulse(ctx, 1.4, 2.6);
      const wet = ctx.createGain();
      wet.gain.value = 0.32;
      wet.connect(convolver);
      convolver.connect(master);

      const length = ctx.sampleRate; // 1秒分を使い回す
      const noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

      this.ctx = ctx;
      this.master = master;
      this.dry = dry;
      this.wet = wet;
      this.noiseBuffer = noise;
    } catch {
      this.ctx = null;
    }
  }

  private makeImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay;
      }
    }
    return impulse;
  }

  private ready(): boolean {
    return this.enabled && this.ctx !== null && this.dry !== null;
  }

  private route(source: AudioNode, reverb: number, pan = 0): void {
    let node = source;
    if (pan !== 0) {
      const panner = this.ctx!.createStereoPanner();
      panner.pan.value = pan;
      node = source.connect(panner);
    }
    node.connect(this.dry!);
    if (reverb > 0 && this.wet) {
      const send = this.ctx!.createGain();
      send.gain.value = reverb;
      node.connect(send).connect(this.wet);
    }
  }

  private tone(freq: number, durationMs: number, options: ToneOptions = {}): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const { type = "sine", gain = 0.15, endFreq, delayMs = 0, attackMs = 4, reverb = 0, detune = 0, pan = 0 } = options;
    const start = ctx.currentTime + delayMs / 1000;
    const peak = start + attackMs / 1000;
    const end = start + durationMs / 1000;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), end);
    }
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, peak);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(g);
    this.route(g, reverb, pan);
    osc.start(start);
    osc.stop(end + 0.03);
  }

  private noise(durationMs: number, gain: number, options: NoiseOptions = {}): void {
    if (!this.ready() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const { delayMs = 0, filter = "lowpass", freq = 2600, endFreq, q = 0.8, reverb = 0, attackMs = 2, pan = 0 } = options;
    const start = ctx.currentTime + delayMs / 1000;
    const end = start + durationMs / 1000;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, start);
    if (endFreq !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), end);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + attackMs / 1000);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    src.connect(f).connect(g);
    this.route(g, reverb, pan);
    // バッファ内の開始位置をずらし、同じノイズの繰り返しに聞こえないようにする
    src.start(start, Math.random() * 0.5, durationMs / 1000 + 0.05);
  }

  /** 和音をわずかにずらして鳴らす(ストラム) */
  private chord(freqs: readonly number[], durationMs: number, options: ToneOptions & { strumMs?: number } = {}): void {
    const { strumMs = 18, delayMs = 0, ...rest } = options;
    freqs.forEach((f, i) => this.tone(f, durationMs, { ...rest, delayMs: delayMs + i * strumMs }));
  }

  /** 1打ぶんのキー音を鳴らす */
  private keySound(gain: number, options: { release?: boolean; delayMs?: number; pan?: number; rate?: number } = {}): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const { release = false, delayMs = 0, pan = 0, rate = 1 } = options;
    const key = `${this.switchType}:${release}`;
    let buffers = this.keyBuffers.get(key);
    if (!buffers) {
      buffers = Array.from({ length: KEY_VARIANTS }, (_, variant) => {
        const wave = renderKeySound(this.switchType, variant, ctx.sampleRate, release);
        const buffer = ctx.createBuffer(1, wave.length, ctx.sampleRate);
        buffer.getChannelData(0).set(wave);
        return buffer;
      });
      this.keyBuffers.set(key, buffers);
    }
    this.keyTurn = (this.keyTurn + 1 + Math.floor(Math.random() * 2)) % KEY_VARIANTS;
    const src = ctx.createBufferSource();
    src.buffer = buffers[this.keyTurn]!;
    src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
    const g = ctx.createGain();
    g.gain.value = gain * (0.9 + Math.random() * 0.2);
    src.connect(g);
    this.route(g, 0.03, pan);
    src.start(ctx.currentTime + delayMs / 1000);
  }

  /** 鐘のような澄んだ音。基音に、少しずれた倍音を短く重ねる */
  private bell(freq: number, durationMs: number, gain: number, options: Pick<ToneOptions, "delayMs" | "reverb" | "pan"> = {}): void {
    this.tone(freq, durationMs, { ...options, type: "sine", gain, attackMs: 2 });
    this.tone(freq * 2.01, durationMs * 0.55, { ...options, type: "sine", gain: gain * 0.42, attackMs: 1 });
    this.tone(freq * 3.98, durationMs * 0.22, { ...options, type: "sine", gain: gain * 0.2, attackMs: 1 });
  }

  /**
   * 正しい打鍵。選んだスイッチの底打ちと戻りの音に、
   * 語の中で打ち進めるほど上がる小さな音程を重ねる。
   */
  keyTap(col?: number): void {
    const step = Math.min(this.streak, 11);
    this.streak += 1;
    const pan = panOf(col);
    this.keySound(0.34, { pan });
    this.keySound(0.09, { release: true, delayMs: 62 + Math.random() * 22, pan });
    const pitch = PENTATONIC[5 + step] ?? 880;
    this.tone(pitch, 70, { type: "sine", gain: 0.026 + step * 0.0025, attackMs: 2, pan, reverb: 0.08 });
  }

  /** 設定で種類や音量を変えたときの試し打ち */
  preview(): void {
    [0, 95, 180, 290].forEach((delayMs, i) => {
      this.keySound(0.34, { delayMs, pan: (i - 1.5) * 0.2 });
      this.keySound(0.09, { release: true, delayMs: delayMs + 60, pan: (i - 1.5) * 0.2 });
    });
  }

  /**
   * ミスキー(D-089の設計を維持)。下降する濁った音で、上昇形の正解音と方向で区別する。
   * 打ち進めた音程の流れもここで途切れさせる。
   */
  keyMiss(): void {
    this.streak = 0;
    this.keySound(0.2, { rate: 0.6 });
    this.tone(196, 130, { type: "triangle", gain: 0.16, endFreq: 98, attackMs: 2 });
    this.tone(185, 120, { type: "square", gain: 0.035, endFreq: 92, attackMs: 2 });
  }

  /** 1語を打ち終えた。次の言葉の打鍵音は、また低い音から上がっていく */
  wordDone(): void {
    this.streak = 0;
  }

  /** 狙いが1つに決まった。短く硬い「カチッ」+高い響き */
  targetLock(col?: number): void {
    const pan = panOf(col);
    this.noise(8, 0.05, { filter: "highpass", freq: 5000, attackMs: 1, pan });
    this.bell(1318.5, 130, 0.09, { reverb: 0.2, pan });
  }

  /**
   * キーが外れる。低い衝撃に続いて、消えた数だけ「ポンッ」と抜ける音が
   * 絵と同じ間隔で、消えた場所から駆け上がる(D-149, D-151)。
   */
  explosion(chain: number, count = 1, cols: readonly number[] = []): void {
    const depth = Math.min(Math.max(chain, 1), 8);
    const center = cols.length > 0 ? panOf(cols.reduce((sum, col) => sum + col, 0) / cols.length) : 0;
    this.tone(160, 150 + depth * 14, { type: "sine", gain: 0.26 + depth * 0.025, endFreq: 42, attackMs: 2 });
    this.noise(90 + depth * 16, 0.1 + depth * 0.014, { filter: "bandpass", freq: 3800, endFreq: 600, q: 0.7, reverb: 0.12, pan: center });
    const base = 6 + Math.min(depth, 6);
    const spacing = popSpacingMs(count);
    // 音が多すぎると濁るので、抜ける音は最大8つ。残りは絵だけで見せる
    const pops = Math.min(Math.max(count, 1), 8);
    for (let i = 0; i < pops; i++) {
      const delayMs = 6 + (count > pops ? (i * spacing * (count - 1)) / (pops - 1) : i * spacing);
      const pitch = PENTATONIC[Math.min(base + i, PENTATONIC.length - 1)]!;
      const pan = cols.length > 0 ? panOf(cols[Math.floor((i * cols.length) / pops)]) : 0;
      // 音程を下から素早くすくい上げると、栓が抜けるような「ポンッ」になる
      this.tone(pitch * 0.42, 70, { type: "sine", gain: 0.13, endFreq: pitch, delayMs, attackMs: 1, pan });
      this.tone(pitch, 170, { type: "triangle", gain: 0.05, delayMs: delayMs + 26, reverb: 0.22, pan });
      this.keySound(0.13, { release: true, delayMs, pan, rate: 1.1 });
    }
  }

  /** れんさ。段ごとに鐘の和音が上がり、4段目から低音、6段目からきらめきが加わる */
  chainStep(chain: number): void {
    const idx = Math.min(Math.max(chain - 1, 0), CHAIN_CHORDS.length - 1);
    const chord = CHAIN_CHORDS[idx]!;
    const share = 0.2 / chord.length;
    chord.forEach((note, i) => {
      this.bell(midi(note), 420 + idx * 45, share, { delayMs: i * 24, reverb: 0.35, pan: (i / (chord.length - 1) - 0.5) * 0.7 });
    });
    if (chain >= 4) {
      const bass = midi(CHAIN_BASS[idx]!);
      this.tone(bass, 420, { type: "triangle", gain: 0.2, attackMs: 3 });
      this.tone(bass * 2, 260, { type: "sawtooth", gain: 0.03, attackMs: 3, reverb: 0.2 });
      this.noise(200, 0.05, { filter: "highpass", freq: 6500, reverb: 0.4, attackMs: 2 });
    }
    if (chain >= 6) {
      chord.forEach((note, i) => {
        this.bell(midi(note + 12), 260, 0.022, { delayMs: 130 + i * 48, reverb: 0.6, pan: i % 2 === 0 ? -0.5 : 0.5 });
      });
    }
  }

  riseWarning(): void {
    this.tone(330, 80, { type: "square", gain: 0.04 });
    this.tone(330, 80, { type: "square", gain: 0.04, delayMs: 140 });
  }

  /** DANGER突入時の一度だけの警告音。低く短く、連打しても耳に刺さらない。 */
  danger(): void {
    this.tone(180, 140, { type: "square", gain: 0.08, endFreq: 120 });
    this.tone(120, 200, { type: "sawtooth", gain: 0.05, endFreq: 80, delayMs: 90 });
  }

  countdownTick(): void {
    // 画面の数字キーが押し込まれるのに合わせた、大きなキーの音
    this.keySound(0.55, { rate: 0.62 });
    this.bell(659.25, 160, 0.06, { reverb: 0.15 });
  }

  gameStart(): void {
    this.streak = 0;
    this.chord([523.25, 659.25, 783.99], 220, { type: "triangle", gain: 0.08, strumMs: 0 });
    this.chord([1046.5, 1318.5], 360, { type: "sine", gain: 0.07, delayMs: 90, strumMs: 0, reverb: 0.4 });
    this.tone(120, 180, { type: "sine", gain: 0.22, endFreq: 50 });
  }

  gameFinish(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => this.tone(f, 260, { type: "triangle", gain: 0.09, delayMs: i * 110, reverb: 0.3 }));
    this.chord([523.25, 783.99, 1046.5, 1318.5], 900, { type: "sine", gain: 0.05, delayMs: 440, strumMs: 15, reverb: 0.55 });
  }

  /**
   * ミスなしで1語を打ち切った。続けるほど音が階段を上がり、10語ごとに和音で区切って
   * また下から上がり直す(D-149)。高くなりすぎないよう、上がるのは1オクターブ半まで。
   */
  perfect(streak = 1): void {
    const step = (Math.max(1, streak) - 1) % 10;
    const root = PENTATONIC[8 + Math.min(step, 7)] ?? 1567.98;
    this.tone(root, 110, { type: "sine", gain: 0.06, reverb: 0.3 });
    this.tone(root * 1.5, 160, { type: "sine", gain: 0.04, delayMs: 50, reverb: 0.4 });
    if (step === 9) {
      this.chord([1046.5, 1318.5, 1567.98, 2093], 420, { type: "triangle", gain: 0.05, strumMs: 40, delayMs: 60, reverb: 0.5 });
    }
  }

  /** ゲージ満タン */
  burstReady(): void {
    this.chord([880, 1108.7, 1318.5], 200, { type: "triangle", gain: 0.07, strumMs: 70, reverb: 0.3 });
    this.noise(260, 0.04, { filter: "highpass", freq: 6000, attackMs: 120, reverb: 0.3 });
  }

  /**
   * オーバードライブの段階到達音。READYは従来のburstReady()が担当するため、
   * POWER/MAXだけ追加の音を鳴らして、同じ瞬間に二重で鳴らさない。
   */
  burstTier(tier: BurstTier): void {
    if (tier === "power") {
      this.chord([987.77, 1479.98], 160, { type: "triangle", gain: 0.08, strumMs: 60, reverb: 0.3 });
    } else if (tier === "max") {
      this.chord([783.99, 1174.66, 1567.98, 2349.3], 220, { type: "triangle", gain: 0.07, strumMs: 55, reverb: 0.4 });
    }
  }

  /** TYPE BURST 発動。重い衝撃+広がる爆風+残響の長い和音。段階が上がるほど強くする。 */
  burst(tier: BurstTier = "ready"): void {
    const k = tier === "max" ? 1.2 : tier === "power" ? 1.1 : 1;
    this.tone(110, 700, { type: "sine", gain: 0.42 * k, endFreq: 30, attackMs: 3 });
    this.tone(70, 500, { type: "sawtooth", gain: 0.12 * k, endFreq: 30 });
    this.noise(900, 0.3 * k, { filter: "lowpass", freq: 6000, endFreq: 300, reverb: 0.5 });
    this.noise(60, 0.14, { filter: "highpass", freq: 5000, attackMs: 1 });
    // 下の段から上へ、キーがまとめて外れていく音
    for (let i = 0; i < 14; i++) {
      this.keySound(0.2, { release: i % 2 === 0, delayMs: 30 + i * 26, pan: Math.random() * 1.2 - 0.6, rate: 0.8 + i * 0.035 });
    }
    const top = tier === "max" ? 1046.5 : tier === "power" ? 987.77 : 880;
    this.chord([top / 2, top * 0.75, top, top * 1.5], 1100, { type: "sawtooth", gain: 0.03 * k, strumMs: 0, delayMs: 40, reverb: 0.7 });
    this.chord([top, top * 1.25, top * 1.5, top * 2], 900, { type: "triangle", gain: 0.05 * k, strumMs: 30, delayMs: 60, reverb: 0.6 });
  }

  /** 危険状態からの大連鎖脱出。短い上昇音で「自分の判断で救った」ことを伝える。 */
  clutchClear(depth: number): void {
    const base = Math.min(9, Math.max(0, depth - 5));
    this.tone(620 + base * 24, 110, { type: "triangle", gain: 0.08 });
    this.tone(930 + base * 30, 150, { type: "triangle", gain: 0.08, delayMs: 75 });
    this.tone(1395 + base * 42, 260, { type: "sine", gain: 0.09, delayMs: 145, reverb: 0.4 });
  }

  garbageSend(): void {
    this.tone(300, 220, { type: "sawtooth", gain: 0.06, endFreq: 900 });
    this.noise(220, 0.06, { filter: "bandpass", freq: 800, endFreq: 4000 });
  }

  garbageLand(): void {
    this.noise(120, 0.16, { filter: "lowpass", freq: 1200 });
    this.tone(140, 170, { type: "sine", gain: 0.18, endFreq: 60 });
  }

  /** 選択キャンセル(ミス音より柔らかく) */
  cancel(): void {
    this.streak = 0;
    this.tone(500, 70, { type: "sine", gain: 0.05, endFreq: 320 });
  }

  /** 新しい行が降ってきて積もる。柔らかい「トン」 */
  rowDrop(): void {
    this.tone(130, 120, { type: "sine", gain: 0.1, endFreq: 70, attackMs: 2 });
    // 6つのキーが、ほぼ同時にはまる
    for (let col = 0; col < 6; col++) {
      this.keySound(0.05, { delayMs: Math.random() * 28, pan: panOf(col), rate: 0.75 });
    }
  }

  allClear(): void {
    const notes = [783.99, 987.77, 1174.66, 1567.98];
    notes.forEach((f, i) => this.tone(f, 220, { type: "triangle", gain: 0.09, delayMs: i * 85, reverb: 0.35 }));
    this.chord([783.99, 987.77, 1174.66, 1567.98], 1000, { type: "sine", gain: 0.04, delayMs: 360, strumMs: 12, reverb: 0.6 });
    this.noise(500, 0.06, { filter: "highpass", freq: 6500, delayMs: 340, reverb: 0.5, attackMs: 60 });
  }

  /** フィーバータイム開始(単発SFX。ループBGMは使わない, D-052) */
  feverStart(): void {
    const notes = [659.25, 880, 1108.73, 1318.51];
    notes.forEach((f, i) => this.tone(f, 150, { type: "sawtooth", gain: 0.055, delayMs: i * 65, reverb: 0.25 }));
    this.chord([659.25, 830.61, 987.77, 1318.51], 700, { type: "triangle", gain: 0.05, delayMs: 260, strumMs: 0, reverb: 0.5 });
    this.noise(420, 0.08, { filter: "bandpass", freq: 1500, endFreq: 7000, delayMs: 40, reverb: 0.4, attackMs: 80 });
  }

  /** フィーバータイム終了(単発SFX) */
  feverEnd(): void {
    this.tone(880, 160, { type: "triangle", gain: 0.08, endFreq: 440 });
    this.tone(523, 240, { type: "triangle", gain: 0.07, endFreq: 260, delayMs: 90, reverb: 0.3 });
  }

  levelUp(): void {
    this.chord([659.25, 880, 1318.51], 260, { type: "triangle", gain: 0.07, strumMs: 70, reverb: 0.35 });
  }

  win(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => this.tone(f, 260, { type: "triangle", gain: 0.1, delayMs: i * 130, reverb: 0.3 }));
    this.chord([523.25, 659.25, 783.99, 1046.5], 1100, { type: "sine", gain: 0.05, delayMs: 520, strumMs: 15, reverb: 0.6 });
  }

  lose(): void {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((f, i) => this.tone(f, 300, { type: "triangle", gain: 0.09, delayMs: i * 150, reverb: 0.3 }));
  }
}

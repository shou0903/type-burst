/**
 * 日本語入力(漢字かな交じり)の速度測定の採点。
 * 見本の文章と、利用者がIMEで入力した文章を比べ、
 * 「正しく入力できた文字数」を最長共通部分列(LCS)で数える。
 * 飛ばした字は数えず、余分な字・違う字はミスの目安として返す。
 */

export type InputSpeedScore = {
  /** 空白・改行を除いた入力文字数 */
  typed: number;
  /** 見本と順番どおりに一致した文字数 */
  correct: number;
  /** 入力したが見本と一致しなかった文字数(違う字・余分な字) */
  wrong: number;
  /** 1分あたりの正しい文字数(小数1桁) */
  perMinute: number;
};

/** 全角英数・半角カナなどをそろえ、空白と改行を取り除く */
export function normalizeForScoring(text: string): string {
  return Array.from(text.normalize("NFKC").replace(/\s+/gu, "")).join("");
}

/** 2つの文字列の最長共通部分列の長さ。メモリはO(min)に抑える */
export function lcsLength(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const [long, short] = a.length >= b.length ? [a, b] : [b, a];
  let prev = new Array<number>(short.length + 1).fill(0);
  let curr = new Array<number>(short.length + 1).fill(0);
  for (let i = 1; i <= long.length; i += 1) {
    const ch = long[i - 1];
    for (let j = 1; j <= short.length; j += 1) {
      curr[j] = ch === short[j - 1] ? (prev[j - 1] ?? 0) + 1 : Math.max(prev[j] ?? 0, curr[j - 1] ?? 0);
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }
  return prev[short.length] ?? 0;
}

export function scoreInputSpeed(sample: string, input: string, elapsedMs: number): InputSpeedScore {
  const sampleChars = Array.from(normalizeForScoring(sample));
  const inputChars = Array.from(normalizeForScoring(input));
  const correct = lcsLength(sampleChars, inputChars);
  const minutes = elapsedMs / 60_000;
  const perMinute = minutes > 0 ? Math.round((correct / minutes) * 10) / 10 : 0;
  return {
    typed: inputChars.length,
    correct,
    wrong: inputChars.length - correct,
    perMinute,
  };
}

export type SpeedBenchmark = { label: string; perMinute: number; source: string };

/**
 * 比べる目安。出典の数字だけを使う(1分あたりへの換算は 10分の基準字数 ÷ 10)。
 */
export const SPEED_BENCHMARKS: readonly SpeedBenchmark[] = [
  { label: "小学5年生の全国平均", perMinute: 23.0, source: "文部科学省 情報活用能力調査(令和6年度)" },
  { label: "日本語ワープロ検定 3級の合格ライン", perMinute: 30, source: "日本情報処理検定協会(10分300字)" },
  { label: "中学2年生の全国平均", perMinute: 33.2, source: "文部科学省 情報活用能力調査(令和6年度)" },
  { label: "高校2年生の全国平均", perMinute: 35.2, source: "文部科学省 情報活用能力調査(令和6年度)" },
  { label: "国の目標(小学校)", perMinute: 40, source: "文部科学省 教育DXに係るKPI(令和8年度まで)" },
  { label: "日本語ワープロ検定 2級の合格ライン", perMinute: 50, source: "日本情報処理検定協会(10分500字)" },
  { label: "国の目標(中学校)", perMinute: 60, source: "文部科学省 教育DXに係るKPI(令和8年度まで)" },
  { label: "日本語ワープロ検定 1級の合格ライン", perMinute: 70, source: "日本情報処理検定協会(10分700字)" },
  { label: "日本語ワープロ検定 初段の合格ライン", perMinute: 80, source: "日本情報処理検定協会(10分800字)" },
];

/** 届いている目安の中でいちばん高いものと、次に目指す目安を返す */
export function placeOnBenchmarks(perMinute: number): { reached: SpeedBenchmark | null; next: SpeedBenchmark | null } {
  let reached: SpeedBenchmark | null = null;
  let next: SpeedBenchmark | null = null;
  for (const b of SPEED_BENCHMARKS) {
    if (perMinute >= b.perMinute) reached = b;
    else if (!next) next = b;
  }
  return { reached, next };
}

/**
 * まとめて消えるブロックを「ポポポン」と順に弾けさせるための間隔(D-149)。
 * 絵(BoardRenderer)と音(SoundEngine)が同じ値を使い、ずれないようにする。
 */

/** 消去の1段(150ms)の中で最後の1個まで弾け終わるための上限 */
const POP_SPREAD_MAX_MS = 110;
const POP_SPACING_MS = 28;

/** 隣り合う2個の間隔。個数が多いほど詰める */
export function popSpacingMs(count: number): number {
  if (count <= 1) return 0;
  return Math.min(POP_SPACING_MS, POP_SPREAD_MAX_MS / (count - 1));
}

/**
 * 打った場所に近いブロックから順に弾ける遅れ(ms)を返す。並びは blocks と同じ。
 * 起点が分からないときは、まとまりの中心から広げる。
 */
export function popDelays(
  blocks: readonly { row: number; col: number }[],
  origin: { row: number; col: number } | null,
): number[] {
  if (blocks.length === 0) return [];
  const from = origin ?? {
    row: blocks.reduce((sum, b) => sum + b.row, 0) / blocks.length,
    col: blocks.reduce((sum, b) => sum + b.col, 0) / blocks.length,
  };
  const spacing = popSpacingMs(blocks.length);
  const order = blocks
    .map((b, index) => ({ index, d: Math.hypot(b.row - from.row, b.col - from.col) }))
    .sort((a, b) => a.d - b.d || a.index - b.index);
  const delays = new Array<number>(blocks.length).fill(0);
  order.forEach((item, i) => {
    delays[item.index] = i * spacing;
  });
  return delays;
}

import { describe, expect, it } from "vitest";
import { popDelays, popSpacingMs } from "./popTiming";

describe("まとめて消えるときの弾ける順番(D-149)", () => {
  it("起点のブロックが最初に弾け、遠いほど遅れる", () => {
    const blocks = [{ row: 0, col: 3 }, { row: 0, col: 1 }, { row: 0, col: 2 }];
    const [far, origin, near] = popDelays(blocks, { row: 0, col: 1 });
    expect(origin).toBe(0);
    expect(near!).toBeGreaterThan(0);
    expect(far!).toBeGreaterThan(near!);
  });

  it("何個でも、消去の1段(150ms)の中で弾け終わる", () => {
    for (const count of [1, 3, 12, 60]) {
      const blocks = Array.from({ length: count }, (_, i) => ({ row: Math.floor(i / 6), col: i % 6 }));
      expect(Math.max(...popDelays(blocks, null))).toBeLessThanOrEqual(110.001);
      expect(popSpacingMs(count)).toBeLessThanOrEqual(28);
    }
  });
});

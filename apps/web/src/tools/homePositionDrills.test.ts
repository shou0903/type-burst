import { describe, expect, it } from "vitest";
import {
  FINGER_OF,
  HOME_STAGES,
  HOME_WORDS,
  KEYBOARD_LAYOUT,
  LINES_PER_DRILL,
  buildDrill,
  buildLine,
  findStage,
  kanaForRomaji,
  topMissedKeys,
} from "./homePositionDrills";

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

describe("ホームポジション練習のお題", () => {
  it("各段階のお題は、その段階のキーとスペースだけでできている", () => {
    for (const stage of HOME_STAGES) {
      const allowed = new Set([...stage.keys, " "]);
      for (let seed = 1; seed < 30; seed += 1) {
        const line = buildLine(stage, seeded(seed));
        expect(line.length).toBeGreaterThan(10);
        for (const char of line) expect(allowed.has(char)).toBe(true);
        expect(line.startsWith(" ")).toBe(false);
        expect(line.endsWith(" ")).toBe(false);
        expect(line.includes("  ")).toBe(false);
      }
    }
  });

  it("ホーム段の言葉は a s d f g h j k l だけで打てる", () => {
    for (const word of HOME_WORDS) expect(word.romaji).toMatch(/^[asdfghjkl]+$/);
    expect(new Set(HOME_WORDS.map((word) => word.romaji)).size).toBe(HOME_WORDS.length);
    expect(kanaForRomaji("kasa")).toBe("かさ");
  });

  it("言葉の段階では、同じ言葉が続かない", () => {
    const words = findStage("words")!;
    for (let seed = 1; seed < 50; seed += 1) {
      const parts = buildLine(words, seeded(seed)).split(" ");
      for (let i = 1; i < parts.length; i += 1) expect(parts[i]).not.toBe(parts[i - 1]);
    }
  });

  it("1回の練習は決まった行数で、キーボード図のキーにはすべて担当指がある", () => {
    expect(buildDrill(HOME_STAGES[0]!, seeded(3))).toHaveLength(LINES_PER_DRILL);
    for (const row of KEYBOARD_LAYOUT) for (const key of row) expect(FINGER_OF[key]).toBeTruthy();
    expect(FINGER_OF.f).toBe("左人差し指");
    expect(FINGER_OF[";"]).toBe("右小指");
  });

  it("ミスの多いキーを多い順に返す", () => {
    const misses = new Map([["a", 1], ["k", 4], [";", 2], ["j", 0]]);
    expect(topMissedKeys(misses)).toEqual(["k", ";", "a"]);
    expect(findStage("nope")).toBeUndefined();
  });
});

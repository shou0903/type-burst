import { describe, expect, it } from "vitest";
import { TypingAutomaton } from "@type-burst/typing-engine";
import { KANA_STAGES, buildKanaDrill, findKanaStage, hintFor, topMissedKana } from "./kanaRomajiDrills";

function typeAll(reading: string, romaji: string): boolean {
  const automaton = new TypingAutomaton(reading);
  for (const key of romaji) {
    if (!automaton.feed(key).accepted) return false;
  }
  return automaton.isAccepted();
}

describe("kanaRomajiDrills", () => {
  it("表示しているつづりは、どれも typing-engine で最後まで打てる", () => {
    for (const stage of KANA_STAGES) {
      for (const item of stage.items) {
        expect(item.kana).toMatch(/^[ぁ-ゖー]+$/);
        for (const spelling of item.hint.split(" / ")) {
          expect(typeAll(item.kana, spelling), `${item.kana} ${spelling}`).toBe(true);
        }
      }
    }
  });

  it("行の文字はすべて1回以上出て、同じ文字は続かない", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    for (const stage of KANA_STAGES) {
      for (let round = 0; round < 20; round += 1) {
        const drill = buildKanaDrill(stage, random);
        expect(drill).toHaveLength(stage.count);
        if (stage.count >= stage.items.length) {
          expect(new Set(drill.map((item) => item.kana)).size).toBe(stage.items.length);
        }
        for (let index = 1; index < drill.length; index += 1) {
          expect(drill[index]!.kana).not.toBe(drill[index - 1]!.kana);
        }
      }
    }
  });

  it("段階の検索とヒント", () => {
    expect(findKanaStage("sa")?.label).toContain("さ行");
    expect(findKanaStage("nope")).toBeUndefined();
    expect(hintFor("し")).toBe("shi / si");
    expect(hintFor("ん")).toBe("nn");
  });

  it("ミスの多い文字を多い順に返す", () => {
    const misses = new Map([
      ["し", 1],
      ["つ", 3],
      ["ふ", 2],
      ["あ", 0],
    ]);
    expect(topMissedKana(misses)).toEqual(["つ", "ふ", "し"]);
  });
});

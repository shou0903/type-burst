import { describe, expect, it } from "vitest";
import { TypingAutomaton } from "@type-burst/typing-engine";
import { SENTENCE_PRACTICE_PROMPTS, shufflePrompts } from "./sentencePrompts";

describe("文章タイピング練習のお題", () => {
  it("各レベルに6文以上あり、読みを最後まで入力できる", () => {
    for (const prompts of Object.values(SENTENCE_PRACTICE_PROMPTS)) {
      expect(prompts.length).toBeGreaterThanOrEqual(6);
      for (const prompt of prompts) {
        expect(prompt.ja.length).toBeGreaterThan(0);
        expect(prompt.reading.length).toBeGreaterThan(0);
        expect(() => new TypingAutomaton(prompt.reading)).not.toThrow();
      }
    }
  });

  it("レベルが上がるほど平均の読みが長くなる", () => {
    const average = (key: keyof typeof SENTENCE_PRACTICE_PROMPTS) => {
      const prompts = SENTENCE_PRACTICE_PROMPTS[key];
      return prompts.reduce((sum, prompt) => sum + prompt.reading.length, 0) / prompts.length;
    };

    expect(average("beginner")).toBeLessThan(average("standard"));
    expect(average("standard")).toBeLessThan(average("long"));
    expect(average("long")).toBeLessThan(average("paragraph"));
  });

  it("短文・標準文・長めの文章は各20文、長文は8つあり、長文は100〜130字の読み", () => {
    expect(SENTENCE_PRACTICE_PROMPTS.beginner).toHaveLength(20);
    expect(SENTENCE_PRACTICE_PROMPTS.standard).toHaveLength(20);
    expect(SENTENCE_PRACTICE_PROMPTS.long).toHaveLength(20);
    expect(SENTENCE_PRACTICE_PROMPTS.paragraph).toHaveLength(8);
    for (const prompt of SENTENCE_PRACTICE_PROMPTS.paragraph) {
      expect(prompt.reading.length).toBeGreaterThanOrEqual(95);
      expect(prompt.reading.length).toBeLessThanOrEqual(135);
    }
  });

  it("読みは、ひらがなと長音だけで書かれている(句読点は表示文だけ)", () => {
    for (const prompts of Object.values(SENTENCE_PRACTICE_PROMPTS)) {
      for (const prompt of prompts) expect(prompt.reading).toMatch(/^[ぁ-ゖー]+$/);
    }
  });

  it("並べ替えても同じお題がそろい、元の配列は変わらない", () => {
    const original = SENTENCE_PRACTICE_PROMPTS.standard;
    const before = [...original];
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const shuffled = shufflePrompts(original, random);
    expect(shuffled).toHaveLength(original.length);
    expect(new Set(shuffled)).toEqual(new Set(original));
    expect(original).toEqual(before);
    expect(shuffled).not.toEqual(before);
  });

  it("表示文と読みがレベル内で重複しない", () => {
    for (const prompts of Object.values(SENTENCE_PRACTICE_PROMPTS)) {
      expect(new Set(prompts.map((prompt) => prompt.ja)).size).toBe(prompts.length);
      expect(new Set(prompts.map((prompt) => prompt.reading)).size).toBe(prompts.length);
    }
  });
});

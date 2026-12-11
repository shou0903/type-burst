import { describe, expect, it } from "vitest";
import { lcsLength, normalizeForScoring, placeOnBenchmarks, scoreInputSpeed, SPEED_BENCHMARKS } from "./inputSpeedScore";

describe("normalizeForScoring", () => {
  it("removes spaces and line breaks and unifies full-width alphanumerics", () => {
    expect(normalizeForScoring("今日は　晴れ。\n ＡＢＣ１２")).toBe("今日は晴れ。ABC12");
  });
});

describe("lcsLength", () => {
  it("counts characters matched in order", () => {
    expect(lcsLength(Array.from("あいうえお"), Array.from("あうお"))).toBe(3);
    expect(lcsLength(Array.from("あいうえお"), Array.from("あいXうえ"))).toBe(4);
    expect(lcsLength([], Array.from("あ"))).toBe(0);
  });

  it("is symmetric", () => {
    const a = Array.from("朝ごはんを食べた");
    const b = Array.from("朝ご飯を食べた");
    expect(lcsLength(a, b)).toBe(lcsLength(b, a));
  });
});

describe("scoreInputSpeed", () => {
  it("counts only correct characters and reports wrong ones", () => {
    const s = scoreInputSpeed("今日は晴れています。", "今日は張れています", 60_000);
    expect(s.typed).toBe(9);
    expect(s.correct).toBe(8);
    expect(s.wrong).toBe(1);
    expect(s.perMinute).toBe(8);
  });

  it("does not count skipped characters", () => {
    const s = scoreInputSpeed("あいうえおかきくけこ", "あいうかきく", 30_000);
    expect(s.correct).toBe(6);
    expect(s.wrong).toBe(0);
    expect(s.perMinute).toBe(12);
  });

  it("converts to per-minute over three minutes", () => {
    const sample = "あ".repeat(300);
    const s = scoreInputSpeed(sample, "あ".repeat(99), 180_000);
    expect(s.perMinute).toBe(33);
  });

  it("returns zero speed for zero time", () => {
    expect(scoreInputSpeed("あ", "あ", 0).perMinute).toBe(0);
  });
});

describe("placeOnBenchmarks", () => {
  it("keeps benchmarks sorted from slow to fast", () => {
    const values = SPEED_BENCHMARKS.map((b) => b.perMinute);
    expect([...values].sort((a, b) => a - b)).toEqual(values);
  });

  it("finds the highest reached and the next goal", () => {
    const place = placeOnBenchmarks(34);
    expect(place.reached?.perMinute).toBe(33.2);
    expect(place.next?.perMinute).toBe(35.2);
    expect(placeOnBenchmarks(10).reached).toBeNull();
    expect(placeOnBenchmarks(100).next).toBeNull();
  });
});

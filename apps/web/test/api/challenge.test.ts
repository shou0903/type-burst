import { describe, expect, it } from "vitest";
import { parseScores, toRecord } from "../../api/challenge";

describe("勝負リンクAPIの入力検証", () => {
  it("記録の数値を丸め、範囲外を拒否する", () => {
    expect(
      parseScores({ score: 12345.9, maxChain: 6, kpm: 210.4, accuracy: 0.97123, survivedMs: 95000.7 }),
    ).toEqual({ score: 12345, maxChain: 6, kpm: 210, accuracy: 0.9712, survivedMs: 95000 });
    expect(parseScores({ score: -1, maxChain: 0, kpm: 0, accuracy: 0, survivedMs: 0 })).toBeNull();
    expect(parseScores({ score: 10, maxChain: 0, kpm: 0, accuracy: 1.2, survivedMs: 0 })).toBeNull();
    expect(parseScores({ score: "abc", maxChain: 0, kpm: 0, accuracy: 0, survivedMs: 0 })).toBeNull();
  });

  it("保存済みの勝負リンクを、盤面の種と難易度が正しいときだけ返す", () => {
    const meta = {
      seed: "survival-mabc1234-3k9z",
      difficulty: "hard",
      ruleset: "survival-v2",
      creatorNickname: "たろう",
      targetScore: "20000",
      createdAt: "2026-12-07T00:00:00.000Z",
      expiresAt: "2027-01-06T00:00:00.000Z",
    };
    expect(toRecord("k7mq2xv9ra", meta)).toMatchObject({
      id: "k7mq2xv9ra",
      difficulty: "hard",
      targetScore: 20000,
      creatorNickname: "たろう",
    });
    expect(toRecord("k7mq2xv9ra", { ...meta, seed: "daily-2026-12-07-v2" })).toBeNull();
    expect(toRecord("k7mq2xv9ra", { ...meta, difficulty: "insane" })).toBeNull();
  });
});

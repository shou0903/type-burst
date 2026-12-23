import { describe, expect, it } from "vitest";
import { isCurrentChallenge } from "../../api/daily-scores";

describe("デイリー挑戦チケットの日付・経過時間検証", () => {
  it("名前の入力や一時停止で時間がかかっても、開始から30分までは受理する", () => {
    const start = Date.parse("2026-09-08T00:00:00.000Z");
    const challenge = "2026-09-08";

    expect(isCurrentChallenge(challenge, start, start + 30 * 60_000)).toBe(true);
    expect(isCurrentChallenge(challenge, start, start + 30 * 60_000 + 1)).toBe(false);
    expect(isCurrentChallenge(challenge, start, start - 1)).toBe(false);
  });

  it("JSTの日付境界をまたぐ終了は開始日のチャレンジとして猶予内だけ受理する", () => {
    const start = Date.parse("2026-09-07T14:59:30.000Z"); // 9/7 23:59:30 JST
    const challenge = "2026-09-07";

    expect(isCurrentChallenge(challenge, start, Date.parse("2026-09-07T15:10:00.000Z"))).toBe(true);
    expect(isCurrentChallenge(challenge, start, Date.parse("2026-09-07T15:29:30.001Z"))).toBe(false);
  });

  it("開始時刻が別の日付、または未来のチケットを受理しない", () => {
    const now = Date.parse("2026-09-08T00:10:00.000Z");
    expect(isCurrentChallenge("2026-09-08", Date.parse("2026-09-07T14:59:59.000Z"), Date.parse("2026-09-07T15:10:00.000Z"))).toBe(false);
    expect(isCurrentChallenge("2026-09-08", now + 1, now)).toBe(false);
  });
});

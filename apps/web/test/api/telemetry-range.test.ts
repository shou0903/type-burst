import { describe, expect, it } from "vitest";
import { summarizeTelemetryDays, type TelemetryDayRead } from "../../api/_shared/telemetryStore";

function day(date: string, sessions: number, funnelSessions: number[], hash: Record<string, string>): TelemetryDayRead {
  return {
    hash,
    funnelSessions,
    point: { date, sessions, anonymousIds: null, newAnonymousIds: null, gameStarts: 0, gameFinishes: 0 },
  };
}

describe("telemetry range totals for the admin screen", () => {
  it("adds up events, sessions and breakdowns over several days", () => {
    const stats = summarizeTelemetryDays([
      day("2026-12-16", 10, [10, 4, 2], {
        "event:content_entry": "12",
        "event:content_entry|path=home&source=google-organic": "8",
        "event:content_entry|path=guide&source=google-organic": "1",
        "event:content_entry|path=home&source=direct": "3",
        "event:game_start": "6",
        "event:game_start|difficulty=easy&entryPoint=home&mode=survival": "6",
        "event:game_finish": "3",
      }),
      day("2026-12-17", 5, [5, 2, 1], {
        "event:content_entry": "5",
        "event:content_entry|path=home&source=direct": "5",
        "event:game_start": "2",
        "event:game_start|difficulty=god&mode=survival": "2",
        "event:game_finish": "1",
      }),
    ]);

    expect(stats).toMatchObject({ days: 2, sessions: 15, contentEntries: 17, gameStarts: 8, gameFinishes: 4, completionRate: 0.5 });
    expect(stats.breakdowns.sources).toEqual([
      { key: "google-organic", events: 9 },
      { key: "direct", events: 8 },
    ]);
    expect(stats.breakdowns.modes).toEqual([{ key: "survival", events: 8 }]);
    expect(stats.breakdowns.difficulties).toEqual([
      { key: "easy", events: 6 },
      { key: "god", events: 2 },
    ]);
    // 転換率はイベント数ではなく訪問数で出す
    expect(stats.funnel.map((stage) => stage.sessions)).toEqual([15, 6, 3]);
    expect(stats.funnel.map((stage) => stage.rate)).toEqual([1, 0.4, 0.5]);
  });

  it("returns empty totals instead of dividing by zero when nothing was recorded", () => {
    const stats = summarizeTelemetryDays([day("2026-12-17", 0, [0, 0, 0], {})]);
    expect(stats.completionRate).toBeNull();
    expect(stats.funnel.every((stage) => stage.rate === null)).toBe(true);
    expect(stats.breakdowns.failures).toEqual([]);
  });
});

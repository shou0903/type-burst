import { describe, expect, it } from "vitest";
import { buildPlayerInsights, playerLabel, type SnapshotRow } from "../../api/_admin/players";

const NOW = Date.parse("2026-12-09T03:00:00.000Z"); // 日本時間 12:00
const YEAR = 365 * 24 * 60 * 60;

function snapshot(nickname: string | null, totalGames: number, playedAt: string[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    nickname,
    progress: { totalGames, totalScore: 0, bestScore: 900, bestKpm: 210, bestAccuracy: 0.97, totalPhrases: 0, totalPlaytimeMs: 600_000, maxChainEver: 4 },
    results: playedAt.map((at, i) => ({ score: 100 * (i + 1), maxChain: 2, kpm: 150, accuracy: 0.95, phraseCount: 10, survivedMs: 60_000, playedAt: at, difficulty: "easy", mode: "survival" })),
    dailyProgress: { currentStreak: 2, bestStreak: 5, freezes: 0 },
    duelRecord: { easy: { wins: 3, losses: 1 } },
    ...extra,
  });
}

function row(playerId: string, raw: string | null, savedSecondsAgo = 60, optedOut = false): SnapshotRow {
  return { playerId, raw, ttlSeconds: YEAR - savedSecondsAgo, optedOut };
}

describe("admin player insights", () => {
  it("never exposes the raw player id, only a stable short label", () => {
    const insights = buildPlayerInsights([row("player-secret-0001", snapshot("A", 1, ["2026-12-09T01:00:00.000Z"]))], NOW);
    const json = JSON.stringify(insights);
    expect(json).not.toContain("player-secret-0001");
    expect(insights.players[0]?.label).toBe(playerLabel("player-secret-0001"));
    expect(insights.players[0]?.label).toMatch(/^P-[0-9a-f]{8}$/);
  });

  it("excludes opted-out players and counts them only", () => {
    const insights = buildPlayerInsights([
      row("player-visible-01", snapshot("見える", 1, ["2026-12-09T01:00:00.000Z"])),
      row("player-hidden-001", snapshot("見えない", 1, ["2026-12-09T01:00:00.000Z"]), 60, true),
    ], NOW);
    expect(insights.players.map((p) => p.nickname)).toEqual(["見える"]);
    expect(insights.summary.optedOut).toBe(1);
    expect(JSON.stringify(insights)).not.toContain("見えない");
  });

  it("builds a timeline, per-day counts in Japan time, and activity windows", () => {
    const insights = buildPlayerInsights([
      // 12/8 23:30 JST と 12/9 10:00 JST に1回ずつ。全2プレイが残っているので初プレイが分かる。
      row("player-aaaa-0001", snapshot("新人", 2, ["2026-12-09T01:00:00.000Z", "2026-12-08T14:30:00.000Z"])),
      // 40日前に1回だけ。30日の集計には入らない。
      row("player-bbbb-0002", snapshot(null, 1, ["2026-10-30T01:00:00.000Z"]), 40 * 86400),
      // 総プレイ100回だが残っているのは1件なので、初プレイ日は確定しない。
      row("player-cccc-0003", snapshot("常連", 100, ["2026-12-03T01:00:00.000Z"])),
    ], NOW);

    expect(insights.summary).toMatchObject({ players: 3, active1d: 1, active7d: 2, active30d: 2, plays30d: 3, newPlayers30d: 1 });
    expect(insights.timeline.map((t) => t.nickname)).toEqual(["新人", "新人", "常連"]);
    const day = (d: string) => insights.daily.find((x) => x.day === d);
    expect(day("2026-12-08")).toMatchObject({ players: 1, plays: 1, newPlayers: 1 });
    expect(day("2026-12-09")).toMatchObject({ players: 1, plays: 1, newPlayers: 0 });
    expect(insights.daily).toHaveLength(30);
    expect(insights.hours[23]).toBe(1);
    expect(insights.hours[10]).toBe(2); // 新人と常連がどちらも10時台

    const regular = insights.players.find((p) => p.nickname === "常連")!;
    expect(regular.firstPlayIsKnown).toBe(false);
    expect(regular.plays7d).toBe(1);
    expect(regular.duelWins).toBe(3);
    const nameless = insights.players.find((p) => p.nickname === null)!;
    expect(nameless.plays30d).toBe(0);
    expect(insights.players[0]?.nickname).toBe("新人");
  });

  it("skips broken snapshots without failing the whole page", () => {
    const insights = buildPlayerInsights([
      row("player-broken-01", "{not json"),
      row("player-empty-001", null),
      row("player-ok-000001", snapshot("OK", 0, [])),
    ], NOW);
    expect(insights.players.map((p) => p.nickname)).toEqual(["OK"]);
    expect(insights.players[0]?.lastPlayedAt).toBeNull();
  });
});

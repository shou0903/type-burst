import { describe, expect, it } from "vitest";
import {
  entryKeyForMember,
  leaderboardKey,
  parseSurvivalRuleset,
  playerEntryKey,
  reserveScoreSubmission,
} from "../../api/scores";

describe("サバイバルランキングのルール世代キー", () => {
  it("v1の既存キーを一文字も変更しない", () => {
    expect(leaderboardKey("survival-v1", "normal")).toBe("leaderboard:survival:alltime:normal");
    expect(playerEntryKey("survival-v1", "normal", "player-12345678")).toBe(
      "score:survival:normal:player:player-12345678",
    );
    expect(entryKeyForMember("survival-v1", "normal", "legacy-id")).toBe("score:legacy-id");
  });

  it("v2のランキングと詳細ハッシュをv1から分離する", () => {
    expect(leaderboardKey("survival-v2", "normal")).toBe(
      "leaderboard:survival:alltime:survival-v2:normal",
    );
    expect(playerEntryKey("survival-v2", "normal", "player-12345678")).toBe(
      "score:survival:survival-v2:normal:player:player-12345678",
    );
    expect(entryKeyForMember("survival-v2", "normal", "legacy-id")).toBe(
      "score:survival:survival-v2:legacy-id",
    );
  });

  it("ruleset未指定は旧v1、不正値は拒否する", () => {
    expect(parseSurvivalRuleset(undefined)).toBe("survival-v1");
    expect(parseSurvivalRuleset("survival-v1")).toBe("survival-v1");
    expect(parseSurvivalRuleset("survival-v2")).toBe("survival-v2");
    expect(parseSurvivalRuleset("daily-v2")).toBeNull();
    expect(parseSurvivalRuleset(null)).toBeNull();
  });
});

/** 時間を手で進められる最小のRedis代替。SET NX EX・INCR・EXPIRE・TTLだけを再現する。 */
function fakeRedis() {
  let now = 0;
  const values = new Map<string, number>();
  const expiresAt = new Map<string, number>();
  const alive = (key: string): boolean => {
    const at = expiresAt.get(key);
    if (at !== undefined && at <= now) {
      values.delete(key);
      expiresAt.delete(key);
    }
    return values.has(key);
  };
  const redis = {
    async set(key: string, _value: string, _ex: "EX", seconds: number, _nx: "NX") {
      if (alive(key)) return null;
      values.set(key, 1);
      expiresAt.set(key, now + seconds * 1000);
      return "OK";
    },
    async incr(key: string) {
      const next = (alive(key) ? values.get(key)! : 0) + 1;
      values.set(key, next);
      return next;
    },
    async expire(key: string, seconds: number) {
      expiresAt.set(key, now + seconds * 1000);
      return 1;
    },
    async ttl(key: string) {
      if (!alive(key)) return -2;
      const at = expiresAt.get(key);
      return at === undefined ? -1 : Math.ceil((at - now) / 1000);
    },
  };
  return { redis: redis as unknown as Parameters<typeof reserveScoreSubmission>[0], advance: (ms: number) => { now += ms; } };
}

describe("score submission rate limit", () => {
  it("accepts a whole class finishing at once on one shared IP", async () => {
    const { redis } = fakeRedis();
    const results = [];
    for (let i = 0; i < 40; i += 1) {
      results.push(await reserveScoreSubmission(redis, "203.0.113.5", `player-${String(i).padStart(4, "0")}`));
    }
    expect(results.every(Boolean)).toBe(true);
  });

  it("still blocks rapid repeats from the same player", async () => {
    const { redis, advance } = fakeRedis();
    expect(await reserveScoreSubmission(redis, "203.0.113.5", "player-same")).toBe(true);
    expect(await reserveScoreSubmission(redis, "198.51.100.7", "player-same")).toBe(false);
    advance(3_000);
    expect(await reserveScoreSubmission(redis, "203.0.113.5", "player-same")).toBe(true);
  });

  it("caps one IP per minute and recovers after the window", async () => {
    const { redis, advance } = fakeRedis();
    for (let i = 0; i < 60; i += 1) {
      expect(await reserveScoreSubmission(redis, "203.0.113.9", `flood-${i}-xxxx`)).toBe(true);
    }
    expect(await reserveScoreSubmission(redis, "203.0.113.9", "flood-over-xxxx")).toBe(false);
    expect(await reserveScoreSubmission(redis, "192.0.2.1", "other-network")).toBe(true);
    advance(60_000);
    expect(await reserveScoreSubmission(redis, "203.0.113.9", "flood-next-xxxx")).toBe(true);
  });

  it("repairs a counter left without an expiry", async () => {
    const { redis, advance } = fakeRedis();
    await redis.incr("ratelimit:scores:ip:203.0.113.20");
    expect(await reserveScoreSubmission(redis, "203.0.113.20", "player-repair")).toBe(true);
    expect(await redis.ttl("ratelimit:scores:ip:203.0.113.20")).toBe(60);
    advance(60_000);
    expect(await redis.ttl("ratelimit:scores:ip:203.0.113.20")).toBe(-2);
  });
});

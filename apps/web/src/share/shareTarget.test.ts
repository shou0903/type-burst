import { describe, expect, it } from "vitest";
import type { SurvivalSummary } from "@type-burst/game-core";
import {
  DAILY_SHARE_TARGET,
  HOME_SHARE_TARGET,
  isChallengeShareTarget,
  isDailyShareTarget,
  normalizeShareTarget,
} from "../../shareTarget";
import {
  isChallengeSeed,
  parseChallengeParam,
  withoutChallengeParam,
} from "../../challengeContract";
import { buildDailyShare, buildSurvivalShare } from "./shareContent";

describe("share target allowlist", () => {
  it("keeps the daily challenge target", () => {
    expect(normalizeShareTarget(DAILY_SHARE_TARGET)).toBe(DAILY_SHARE_TARGET);
    expect(isDailyShareTarget(DAILY_SHARE_TARGET)).toBe(true);
  });

  it("falls back to home for arbitrary and external targets", () => {
    expect(normalizeShareTarget("https://example.com/steal")).toBe(HOME_SHARE_TARGET);
    expect(normalizeShareTarget("/admin/stats.html")).toBe(HOME_SHARE_TARGET);
    expect(normalizeShareTarget(null)).toBe(HOME_SHARE_TARGET);
  });

  it("assigns the daily target only to daily result content", () => {
    const summary = {
      score: 12_345,
      maxChain: 6,
      kpm: 210,
      accuracy: 0.97,
    } as SurvivalSummary;

    expect(
      buildDailyShare({
        summary,
        challengeId: "2026-08-27",
        nickname: null,
        streak: 2,
        viewer: null,
      }).targetPath,
    ).toBe(DAILY_SHARE_TARGET);
  });

  it("accepts only well-formed challenge targets", () => {
    const target = normalizeShareTarget("/?challenge=k7mq2xv9ra&source=share#play");
    expect(target).toBe("/?challenge=k7mq2xv9ra&source=share#play");
    expect(isChallengeShareTarget(target)).toBe(true);
    // 紛らわしい文字(0/1/l/o)・長さ違い・余計なパラメータは家へ戻す
    expect(normalizeShareTarget("/?challenge=k7mq2xv9r0&source=share#play")).toBe(HOME_SHARE_TARGET);
    expect(normalizeShareTarget("/?challenge=k7mq2xv9r&source=share#play")).toBe(HOME_SHARE_TARGET);
    expect(normalizeShareTarget("/?challenge=k7mq2xv9ra&source=share&x=1#play")).toBe(HOME_SHARE_TARGET);
    expect(isChallengeShareTarget(DAILY_SHARE_TARGET)).toBe(false);
  });
});

describe("challenge contract", () => {
  it("reads the challenge id from the game URL and removes it when leaving", () => {
    expect(parseChallengeParam("?challenge=k7mq2xv9ra&source=share")).toBe("k7mq2xv9ra");
    expect(parseChallengeParam("?challenge=<script>")).toBeNull();
    expect(
      withoutChallengeParam("https://type-burst.com/?challenge=k7mq2xv9ra&source=share&utm_source=x#play"),
    ).toBe("/?utm_source=x");
  });

  it("accepts only the seed shape that normal survival creates", () => {
    expect(isChallengeSeed("survival-mabc1234-3k9z")).toBe(true);
    expect(isChallengeSeed("daily-2026-12-07-v2")).toBe(false);
    expect(isChallengeSeed("survival-../../x-1")).toBe(false);
  });

  it("turns a survival share into a challenge share", () => {
    const summary = {
      seed: "survival-mabc1234-3k9z",
      difficulty: "normal",
      score: 12_345,
      maxChain: 6,
      kpm: 210,
      accuracy: 0.97,
      survivedMs: 95_000,
    } as SurvivalSummary;

    const created = buildSurvivalShare(summary, "B", "たろう", { create: true });
    expect(created.challenge).toEqual({ create: summary, nickname: "たろう" });
    expect(created.ogTitle).toContain("たろうさんから勝負");

    const reused = buildSurvivalShare(summary, "B", null, { id: "k7mq2xv9ra" });
    expect(reused.challenge).toEqual({ id: "k7mq2xv9ra" });
    expect(reused.ogTitle).toContain("友だちから勝負");

    expect(buildSurvivalShare(summary, "B", null).challenge).toBeUndefined();
  });
});

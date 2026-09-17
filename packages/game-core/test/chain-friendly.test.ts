import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, SurvivalGame } from "@type-burst/game-core";
import { PHRASES, GARBAGE_PHRASES } from "@type-burst/phrase-content";

function game(seed: string, friendly: boolean) {
  return new SurvivalGame(seed, PHRASES, GARBAGE_PHRASES, "normal", DEFAULT_CONFIG, {
    chainFriendlyDrops: friendly, enableChainVision: true,
  });
}
function dropOnce(instance: SurvivalGame) {
  instance.advance(DEFAULT_CONFIG.countdownMs);
  instance.advance(DEFAULT_CONFIG.survivalRise.startIntervalMs);
}

describe("chain-friendly survival drops", () => {
  it("is deterministic and leaves the initial board and fall timing unchanged", () => {
    const a = game("repeat", true);
    const b = game("repeat", true);
    const old = game("repeat", false);
    expect(a.getCore().getSnapshot()).toEqual(old.getCore().getSnapshot());
    dropOnce(a); dropOnce(b); dropOnce(old);
    expect(a.getCore().getSnapshot()).toEqual(b.getCore().getSnapshot());
    expect(a.getCore().getSnapshot().blocks.length).toBe(old.getCore().getSnapshot().blocks.length);
    const identity = (g: SurvivalGame) => g.getCore().getSnapshot().blocks.map(({ id, kind, displayText, row, col }) => ({ id, kind, displayText, row, col }));
    expect(identity(a)).toEqual(identity(old));
  });

  it("increases actual multi-step opportunities across a fixed corpus, without a monochrome row", () => {
    let oldDepth = 0;
    let newDepth = 0;
    let oldMulti = 0;
    let newMulti = 0;
    const colors = new Set<string>();
    for (let i = 0; i < 160; i++) {
      const old = game(`corpus-${i}`, false);
      const next = game(`corpus-${i}`, true);
      dropOnce(old); dropOnce(next);
      const depth = (g: SurvivalGame) => g.getCore().getChainPreviews()[0]?.predictedDepth ?? 0;
      oldDepth += depth(old); newDepth += depth(next);
      oldMulti += Number(depth(old) >= 2); newMulti += Number(depth(next) >= 2);
      const added = next.getCore().getSnapshot().blocks.filter(b => b.row === DEFAULT_CONFIG.initialRows).sort((a,b) => a.col-b.col);
      let run = 0;
      let last: string | null = null;
      for (const block of added) {
        if (block.attribute) colors.add(block.attribute);
        run = block.attribute && block.attribute === last ? run + 1 : 1;
        last = block.attribute;
        expect(run).toBeLessThan(4);
      }
    }
    console.info({ oldDepth, newDepth, oldMulti, newMulti });
    expect(newDepth).toBeGreaterThan(oldDepth);
    expect(newMulti).toBeGreaterThan(oldMulti);
    expect(colors.size).toBe(4);
  });

  it("does not alter the daily full-board layout even if requested", () => {
    const make = (friendly: boolean) => new SurvivalGame("daily-same", PHRASES, GARBAGE_PHRASES, "normal", DEFAULT_CONFIG, {
      fullBoardScoreAttack: true, chainFriendlyDrops: friendly,
    });
    expect(make(true).getCore().getSnapshot()).toEqual(make(false).getCore().getSnapshot());
  });
});

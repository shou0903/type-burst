import { describe, expect, it } from "vitest";
import type { GameEvent, PlayerSnapshot } from "@type-burst/game-core";
import { ReplayRecorder } from "./replay";

const snapshot = {} as PlayerSnapshot;
const clear = (chain: number): GameEvent => ({
  type: "blocksCleared",
  blocks: [{ id: 1, row: 0, col: 0, attribute: "fire", kind: "normal" }] as never,
  chain,
  largestGroupSize: 3,
  cause: "input" as never,
  scoreGained: 100,
});
function run(recorder: ReplayRecorder, ms: number): void {
  for (let t = 0; t < ms; t += 16) recorder.capture(16, snapshot);
}
function chain(recorder: ReplayRecorder, depth: number): void {
  for (let i = 1; i <= depth; i++) {
    recorder.onEvent(clear(i));
    run(recorder, 700);
  }
  run(recorder, 1500);
}

describe("ReplayRecorder", () => {
  it("いちばん深いれんさを、始まる前の間も含めて残す", () => {
    const recorder = new ReplayRecorder();
    run(recorder, 5000);
    chain(recorder, 2);
    chain(recorder, 4);
    chain(recorder, 3);
    const clip = recorder.finish();
    expect(clip?.chain).toBe(4);
    const cleared = clip!.frames.flatMap((f) => f.events).filter((e) => e.type === "blocksCleared");
    expect(cleared).toHaveLength(4);
    const total = clip!.frames.reduce((sum, f) => sum + f.dt, 0);
    expect(total).toBeGreaterThan(1500 + 2100);
    expect(total).toBeLessThan(6000);
  });

  it("れんさがなければ何も残さない", () => {
    const recorder = new ReplayRecorder();
    chain(recorder, 1);
    expect(recorder.finish()).toBeNull();
  });

  it("長く遊んでも、溜めるのは直近だけ", () => {
    const recorder = new ReplayRecorder();
    run(recorder, 60_000);
    expect((recorder as unknown as { frames: unknown[] }).frames.length).toBeLessThan(80);
  });

  it("れんさの途中でゲームが終わっても残る", () => {
    const recorder = new ReplayRecorder();
    run(recorder, 2000);
    recorder.onEvent(clear(1));
    run(recorder, 300);
    recorder.onEvent(clear(2));
    run(recorder, 100);
    expect(recorder.finish()?.chain).toBe(2);
  });
});

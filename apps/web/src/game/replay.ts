import type { GameEvent, PlayerSnapshot } from "@type-burst/game-core";

/**
 * 今回いちばんのれんさを、結果画面でもう一度見せるための記録(D-151)。
 * 盤面の状態と出来事だけを数秒ぶん覚えておき、同じ描画部品で再生する。端末の外には送らない。
 */
export interface ReplayFrame {
  dt: number;
  player: PlayerSnapshot;
  events: GameEvent[];
}

export interface ReplayClip {
  chain: number;
  frames: ReplayFrame[];
}

/** これより浅いれんさは、見返しても地味なので残さない */
export const MIN_REPLAY_CHAIN = 2;
/** れんさが始まる前に見せる時間。どの言葉で始めたかが分かる長さ */
const LEAD_MS = 1500;
const TAIL_MS = 1100;
/** 長いれんさでも、ここまでで打ち切る */
const MAX_CLIP_MS = 14_000;
/** 記録は約30fps。端末の負荷を抑える */
const FRAME_MS = 30;

export class ReplayRecorder {
  private frames: Array<ReplayFrame & { at: number }> = [];
  private now = 0;
  private pendingDt = 0;
  private pendingEvents: GameEvent[] = [];
  private runStart = 0;
  private runBest = 0;
  private endsAt: number | null = null;
  private best: ReplayClip | null = null;

  onEvent(event: GameEvent): void {
    this.pendingEvents.push(event);
    if (event.type !== "blocksCleared" || event.blocks.length === 0) return;
    // chain が1に戻ったら新しいれんさの始まり
    if (event.chain <= 1 || this.endsAt === null) {
      this.finishRun();
      this.runStart = this.now;
      this.runBest = 0;
    }
    this.runBest = Math.max(this.runBest, event.chain);
    this.endsAt = this.now + TAIL_MS;
  }

  capture(dt: number, player: PlayerSnapshot): void {
    this.now += dt;
    this.pendingDt += dt;
    if (this.pendingDt >= FRAME_MS || this.pendingEvents.length > 0) {
      this.frames.push({ at: this.now, dt: this.pendingDt, player, events: this.pendingEvents });
      this.pendingDt = 0;
      this.pendingEvents = [];
    }
    if (this.endsAt !== null && this.now >= this.endsAt) this.finishRun();
    const keepFrom = (this.endsAt === null ? this.now : this.runStart) - LEAD_MS;
    let drop = 0;
    while (drop < this.frames.length && this.frames[drop]!.at < keepFrom) drop += 1;
    if (drop > 0) this.frames.splice(0, drop);
  }

  /** ゲームが終わったときに呼ぶ。見せるほどのれんさがなければ null */
  finish(): ReplayClip | null {
    this.finishRun();
    return this.best;
  }

  private finishRun(): void {
    if (this.endsAt === null) return;
    this.endsAt = null;
    // 同じ深さなら、あとから出たほうを残す(記憶に新しい)
    if (this.runBest < MIN_REPLAY_CHAIN || this.runBest < (this.best?.chain ?? 0)) return;
    const from = this.runStart - LEAD_MS;
    const frames = this.frames
      .filter((frame) => frame.at >= from && frame.at <= from + MAX_CLIP_MS)
      .map(({ dt, player, events }) => ({ dt, player, events }));
    if (frames.length > 1) this.best = { chain: this.runBest, frames };
  }
}

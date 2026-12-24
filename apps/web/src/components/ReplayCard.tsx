import { useCallback, useEffect, useRef, useState } from "react";
import { BoardRenderer, HERO_RENDERER_OPTIONS, canvasSize, type FrameMeta } from "../render/BoardRenderer";
import type { ReplayClip } from "../game/replay";

const META: FrameMeta = { phase: "playing", countdownMsLeft: 0, elapsedMs: 99_999, endText: null };
const OPTIONS = { ...HERO_RENDERER_OPTIONS, demoCue: false };
/** くり返す前に、最後の盤面を見せておく時間 */
const REST_MS = 900;
const VIDEO = { w: 720, h: 900 };

const VIDEO_TYPES = ["video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

function videoType(): string | null {
  if (typeof MediaRecorder === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  return VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

/** 再生の頭出し。1回ぶんを再生し終えたら true を返す関数を作る */
function createPlayer(renderer: BoardRenderer, clip: ReplayClip): (dtMs: number) => boolean {
  let index = 0;
  let carry = 0;
  let rest = 0;
  renderer.clearEffects();
  renderer.resetPositions();
  return (dtMs) => {
    carry += dtMs;
    while (index < clip.frames.length && carry >= clip.frames[index]!.dt) {
      carry -= clip.frames[index]!.dt;
      for (const event of clip.frames[index]!.events) renderer.onEvent(event);
      index += 1;
    }
    const frame = clip.frames[Math.min(index, clip.frames.length - 1)]!;
    renderer.draw(frame.player, META, dtMs);
    if (index < clip.frames.length) return false;
    rest += dtMs;
    return rest >= REST_MS;
  };
}

/** 結果画面の「今回いちばんのれんさ」。くり返し再生し、動画としても保存できる(D-151) */
export function ReplayCard({ clip, reducedMotion }: { clip: ReplayClip; reducedMotion: boolean }): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [type] = useState(videoType);
  const recorderRef = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new BoardRenderer(canvas, OPTIONS);
    renderer.reducedMotion = reducedMotion;
    if (reducedMotion) {
      // 動きを減らす設定では、れんさが始まる直前の盤面を1枚だけ見せる
      const first = clip.frames.find((f) => f.events.some((e) => e.type === "blocksCleared")) ?? clip.frames[0]!;
      renderer.draw(first.player, META, 16);
      return;
    }
    let play = createPlayer(renderer, clip);
    let last = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      raf = requestAnimationFrame(step);
      const dt = Math.min(60, Math.max(0, now - last));
      last = now;
      if (play(dt)) play = createPlayer(renderer, clip);
    });
    return () => cancelAnimationFrame(raf);
  }, [clip, reducedMotion]);

  // 録画の途中で画面を離れたら止める
  useEffect(() => () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  const save = useCallback(async () => {
    if (!type || saving) return;
    setSaving(true);
    setMessage("動画を作っています");
    try {
      const blob = await recordClip(clip, type, recorderRef);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `type-burst-${clip.chain}rensa.${type.startsWith("video/mp4") ? "mp4" : "webm"}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMessage("動画を保存しました");
    } catch {
      setMessage("動画を作れませんでした。もう一度お試しください");
    } finally {
      recorderRef.current = null;
      setSaving(false);
    }
  }, [clip, saving, type]);

  return (
    <section className="replay" aria-label={`今回いちばんのれんさ ${clip.chain}れんさの再生`}>
      <div className="replay-head">
        <h2>今回いちばんのれんさ</h2>
        <span className="f-num replay-chain">{clip.chain}</span>
      </div>
      <canvas ref={canvasRef} className="replay-canvas" aria-hidden="true" />
      {type && (
        <div className="replay-foot">
          <button type="button" className="f-btn" onClick={() => void save()} disabled={saving}>
            動画を保存
          </button>
          <span role="status">{message}</span>
        </div>
      )}
    </section>
  );
}

/** 盤面を縦長の1枚に収めて録画する。名前やスコアなど、本人が分かる情報は入れない */
async function recordClip(
  clip: ReplayClip,
  type: string,
  recorderRef: { current: MediaRecorder | null },
): Promise<Blob> {
  const board = document.createElement("canvas");
  const renderer = new BoardRenderer(board, { ...OPTIONS, cellW: 88, cellH: 66, pad: 20 });
  const size = canvasSize({ ...OPTIONS, cellW: 88, cellH: 66, pad: 20 });
  const canvas = document.createElement("canvas");
  canvas.width = VIDEO.w;
  canvas.height = VIDEO.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  const paint = (): void => {
    ctx.fillStyle = "#1238E8";
    ctx.fillRect(0, 0, VIDEO.w, VIDEO.h);
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.font = 'italic 800 54px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = "left";
    ctx.fillText("TYPE BURST", 80, 72);
    ctx.fillStyle = "#C6F432";
    ctx.textAlign = "right";
    ctx.font = '400 36px "Dela Gothic One", "BIZ UDPGothic", sans-serif';
    ctx.fillText(`${clip.chain}れんさ`, VIDEO.w - 80, 72);
    ctx.drawImage(board, (VIDEO.w - size.w) / 2, 122, size.w, size.h);
    ctx.fillStyle = "#C9D3FB";
    ctx.textAlign = "center";
    ctx.font = '700 26px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillText("type-burst.com", VIDEO.w / 2, 858);
  };
  const recorder = new MediaRecorder(canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: 8_000_000 });
  recorderRef.current = recorder;
  const chunks: Blob[] = [];
  return new Promise<Blob>((resolve, reject) => {
    let raf = 0;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      cancelAnimationFrame(raf);
      reject(new Error("recorder"));
    };
    recorder.onstop = () => {
      cancelAnimationFrame(raf);
      const blob = new Blob(chunks, { type });
      // 録画機能があっても中身を書き出せない環境がある。空の動画は渡さない
      if (blob.size < 2000) reject(new Error("empty"));
      else resolve(blob);
    };
    const play = createPlayer(renderer, clip);
    play(0);
    paint();
    recorder.start();
    let last = performance.now();
    const step = (now: number): void => {
      const done = play(Math.min(60, Math.max(0, now - last)));
      last = now;
      paint();
      if (done) {
        if (recorder.state === "recording") recorder.stop();
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  });
}

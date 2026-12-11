import { findPassage, INPUT_SPEED_PASSAGES } from "./inputSpeedPassages";
import { placeOnBenchmarks, scoreInputSpeed, SPEED_BENCHMARKS } from "./inputSpeedScore";
import { trackBehaviorEvent } from "../behaviorTelemetry";

const byId = <T = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`日本語入力の速度測定: #${id} が見つかりません`);
  return element as unknown as T;
};

const passageSelect = byId<HTMLSelectElement>("jis-passage");
const timeSelect = byId<HTMLSelectElement>("jis-time");
const sampleNode = byId("jis-sample");
const input = byId<HTMLTextAreaElement>("jis-input");
const remainingNode = byId("jis-remaining");
const countNode = byId("jis-count");
const messageNode = byId("jis-message");
const startButton = byId<HTMLButtonElement>("jis-start");
const finishButton = byId<HTMLButtonElement>("jis-finish");
const resetButton = byId<HTMLButtonElement>("jis-reset");
const resultNode = byId("jis-result");
const resultCorrect = byId("jis-result-correct");
const resultPerMinute = byId("jis-result-per-minute");
const resultWrong = byId("jis-result-wrong");
const resultTime = byId("jis-result-time");
const placeNode = byId("jis-place");
const benchmarkBody = byId("jis-benchmarks");

type State = "idle" | "ready" | "running" | "done";
let state: State = "idle";
let startedAt = 0;
let limitMs = 180_000;
let timer: number | null = null;

for (const passage of INPUT_SPEED_PASSAGES) {
  const option = document.createElement("option");
  option.value = passage.id;
  option.textContent = passage.label;
  passageSelect.appendChild(option);
}

function showSample(): void {
  sampleNode.textContent = findPassage(passageSelect.value).text;
}

function formatSeconds(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function stopTimer(): void {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
}

function updateCount(): void {
  countNode.textContent = String(Array.from(input.value.replace(/\s+/gu, "")).length);
}

function tick(): void {
  const elapsed = performance.now() - startedAt;
  remainingNode.textContent = formatSeconds(limitMs - elapsed);
  if (elapsed >= limitMs) finish(limitMs);
}

function beginTiming(): void {
  if (state !== "ready") return;
  state = "running";
  startedAt = performance.now();
  messageNode.textContent = "測定中です。見本の文章を、変換しながらそのまま入力してください。";
  finishButton.disabled = false;
  timer = window.setInterval(tick, 200);
  trackBehaviorEvent("tool_action", { tool: "japanese_input", action: "start" });
}

function renderBenchmarks(perMinute: number): void {
  benchmarkBody.replaceChildren();
  const rows = [...SPEED_BENCHMARKS.map((b) => ({ ...b, you: false })), { label: "あなた", perMinute, source: "", you: true }];
  rows.sort((a, b) => a.perMinute - b.perMinute || (a.you ? 1 : -1));
  for (const row of rows) {
    const tr = document.createElement("tr");
    if (row.you) tr.className = "jis-you";
    const name = document.createElement("td");
    name.textContent = row.label;
    const value = document.createElement("td");
    value.textContent = `${row.perMinute.toFixed(1)}字`;
    const source = document.createElement("td");
    source.textContent = row.you ? "今回の測定" : row.source;
    tr.appendChild(name);
    tr.appendChild(value);
    tr.appendChild(source);
    benchmarkBody.appendChild(tr);
  }
}

function finish(elapsedOverride?: number): void {
  if (state !== "running") return;
  stopTimer();
  const elapsed = Math.min(limitMs, elapsedOverride ?? performance.now() - startedAt);
  state = "done";
  input.readOnly = true;
  finishButton.disabled = true;
  startButton.disabled = false;
  startButton.textContent = "もう一度測る";
  remainingNode.textContent = formatSeconds(limitMs - elapsed);

  const score = scoreInputSpeed(findPassage(passageSelect.value).text, input.value, elapsed);
  resultCorrect.textContent = `${score.correct}字`;
  resultPerMinute.textContent = `${score.perMinute.toFixed(1)}字`;
  resultWrong.textContent = `${score.wrong}字`;
  resultTime.textContent = formatSeconds(elapsed);

  const { reached, next } = placeOnBenchmarks(score.perMinute);
  const parts: string[] = [];
  if (elapsed < 30_000) parts.push("測った時間が30秒より短いため、1分あたりの数字は大きくぶれます。");
  if (reached) parts.push(`「${reached.label}」(1分${reached.perMinute}字)に届いています。`);
  else parts.push("まずは小学5年生の全国平均(1分23.0字)を目指しましょう。");
  if (next) parts.push(`次の目安は「${next.label}」の1分${next.perMinute}字で、あと${Math.max(0.1, next.perMinute - score.perMinute).toFixed(1)}字です。`);
  else parts.push("表のすべての目安を超えています。");
  if (score.typed > 0 && score.wrong / score.typed > 0.1) parts.push("違う字や余分な字が1割を超えています。次は少しゆっくり、正確に打ってみましょう。");
  placeNode.textContent = parts.join("");

  renderBenchmarks(score.perMinute);
  resultNode.hidden = false;
  messageNode.textContent = "測定が終わりました。結果は下に出ています。";
  trackBehaviorEvent("tool_action", { tool: "japanese_input", action: "complete" });
}

function prepare(): void {
  stopTimer();
  state = "ready";
  limitMs = Number(timeSelect.value) * 1000;
  input.value = "";
  input.readOnly = false;
  input.disabled = false;
  updateCount();
  remainingNode.textContent = formatSeconds(limitMs);
  resultNode.hidden = true;
  startButton.disabled = true;
  finishButton.disabled = true;
  messageNode.textContent = "入力欄に1文字目を入れた時点で、時間が動き始めます。日本語入力をオンにしてください。";
  input.focus();
}

function reset(): void {
  if (state === "running") trackBehaviorEvent("tool_action", { tool: "japanese_input", action: "exit" });
  stopTimer();
  state = "idle";
  input.value = "";
  input.disabled = true;
  input.readOnly = false;
  updateCount();
  limitMs = Number(timeSelect.value) * 1000;
  remainingNode.textContent = formatSeconds(limitMs);
  resultNode.hidden = true;
  startButton.disabled = false;
  startButton.textContent = "測定の準備をする";
  finishButton.disabled = true;
  messageNode.textContent = "文章と時間を選び、「測定の準備をする」を押してください。";
}

input.addEventListener("compositionstart", beginTiming);
input.addEventListener("input", () => {
  beginTiming();
  updateCount();
  if (state === "running") {
    const typed = input.value.replace(/\s+/gu, "").length;
    const sampleLength = findPassage(passageSelect.value).text.length;
    if (typed >= sampleLength) finish();
  }
});
input.addEventListener("paste", (event) => {
  event.preventDefault();
  messageNode.textContent = "貼り付けはできません。キーボードで入力してください。";
});
input.addEventListener("drop", (event) => event.preventDefault());

passageSelect.addEventListener("change", () => {
  showSample();
  reset();
});
timeSelect.addEventListener("change", reset);
startButton.addEventListener("click", prepare);
finishButton.addEventListener("click", () => finish());
resetButton.addEventListener("click", reset);

const presetPassage = new URLSearchParams(location.search).get("text");
if (presetPassage && INPUT_SPEED_PASSAGES.some((p) => p.id === presetPassage)) passageSelect.value = presetPassage;
showSample();
reset();

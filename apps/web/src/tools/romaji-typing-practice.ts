import { TypingAutomaton } from "@type-burst/typing-engine";
import {
  KANA_STAGES,
  buildKanaDrill,
  findKanaStage,
  hintFor,
  topMissedKana,
  type KanaItem,
  type KanaStage,
} from "./kanaRomajiDrills";
import { trackBehaviorEvent } from "../behaviorTelemetry";

const byId = <T = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`ローマ字タイピング練習: #${id} が見つかりません`);
  return element as unknown as T;
};

const stageSelect = byId<HTMLSelectElement>("kr-stage");
const stageNote = byId("kr-stage-note");
const hideHint = byId<HTMLInputElement>("kr-hide-hint");
const stageBox = byId<HTMLDivElement>("kr-stage-box");
const currentNode = byId("kr-current");
const typedNode = byId("kr-typed");
const hintNode = byId("kr-hint");
const queueNode = byId("kr-queue");
const progressNode = byId("kr-progress");
const accuracyNode = byId("kr-accuracy");
const messageNode = byId("kr-message");
const startButton = byId<HTMLButtonElement>("kr-start");
const resultNode = byId("kr-result");
const resultTime = byId("kr-result-time");
const resultCount = byId("kr-result-count");
const resultAccuracy = byId("kr-result-accuracy");
const resultMisses = byId("kr-result-misses");
const resultAdvice = byId("kr-result-advice");
const nextStageButton = byId<HTMLButtonElement>("kr-next-stage");

const PASS_ACCURACY = 90;

let stage: KanaStage = KANA_STAGES[0]!;
let items: KanaItem[] = [];
let index = 0;
let automaton: TypingAutomaton | null = null;
let correct = 0;
let misses = 0;
let missByKana = new Map<string, number>();
let missedCurrent = false;
let startedAt = 0;
let running = false;

function currentItem(): KanaItem | undefined {
  return items[index];
}

function accuracy(): number {
  return correct + misses === 0 ? 100 : (correct / (correct + misses)) * 100;
}

function render(): void {
  const item = currentItem();
  currentNode.textContent = item?.kana ?? "";
  currentNode.classList.toggle("is-word", (item?.kana.length ?? 0) > 2);
  typedNode.textContent = automaton?.getTypedRomaji() ?? "";
  const showHint = Boolean(item) && (!hideHint.checked || missedCurrent);
  hintNode.textContent = showHint && item ? item.hint : "";
  hintNode.classList.toggle("is-miss", missedCurrent);
  queueNode.textContent = items
    .slice(index + 1, index + 6)
    .map((entry) => entry.kana)
    .join("　");
  progressNode.textContent = `${Math.min(index + 1, items.length)} / ${items.length}`;
  accuracyNode.textContent = `${accuracy().toFixed(1)}%`;
}

function loadItem(): void {
  const item = currentItem();
  automaton = item ? new TypingAutomaton(item.kana) : null;
  missedCurrent = false;
}

function resetState(): void {
  items = buildKanaDrill(stage);
  index = 0;
  correct = 0;
  misses = 0;
  missByKana = new Map();
  loadItem();
}

function prepare(): void {
  stage = findKanaStage(stageSelect.value) ?? KANA_STAGES[0]!;
  stageNote.textContent = stage.note;
  resetState();
  running = false;
  resultNode.hidden = true;
  startButton.textContent = "練習を始める";
  messageNode.textContent = "「練習を始める」を押してから、大きく出たひらがなをローマ字で打ちます。";
  render();
}

function start(): void {
  if (running) trackBehaviorEvent("tool_action", { tool: "kana_romaji", action: "exit" });
  resetState();
  startedAt = performance.now();
  running = true;
  resultNode.hidden = true;
  startButton.textContent = "最初からやり直す";
  messageNode.textContent = "IMEをOFF(半角英数)にして打ちます。まちがえたら、打ち方を表示します。";
  trackBehaviorEvent("tool_action", { tool: "kana_romaji", action: "start" });
  render();
  stageBox.focus();
}

function finish(): void {
  running = false;
  automaton = null;
  const seconds = Math.max((performance.now() - startedAt) / 1000, 1);
  const acc = accuracy();
  resultTime.textContent = `${seconds.toFixed(1)}秒`;
  resultCount.textContent = `${items.length}`;
  resultAccuracy.textContent = `${acc.toFixed(1)}%`;
  resultMisses.textContent = misses.toLocaleString("ja-JP");

  const missed = topMissedKana(missByKana);
  const missedText = missed.length
    ? `まちがえが多かった文字：${missed.map((kana) => `${kana}(${hintFor(kana) ?? ""})`).join("、")}。`
    : "まちがえずに打てました。";
  const stageIndex = KANA_STAGES.findIndex((item) => item.id === stage.id);
  const nextStage = KANA_STAGES[stageIndex + 1];
  let advice: string;
  if (acc >= PASS_ACCURACY) {
    if (!nextStage) {
      advice = "ここまでできたら、ふつうの言葉や文を打つ練習へ進めます。";
    } else if (!hideHint.checked) {
      advice = `次の段階「${nextStage.label}」へ進めます。「ローマ字を隠す」にチェックを入れて、同じ段階を覚えているか確かめるのもおすすめです。`;
    } else {
      advice = `ローマ字を見ないで打てました。次の段階「${nextStage.label}」へ進めます。`;
    }
  } else {
    advice = `正確率${PASS_ACCURACY}%を目安に、同じ段階をもう一度。急がず、ひらがなを見てから打ちます。`;
  }
  resultAdvice.textContent = `${missedText}${advice}`;
  nextStageButton.hidden = !(acc >= PASS_ACCURACY && nextStage);
  nextStageButton.textContent = nextStage ? `次の段階へ(${nextStage.label})` : "";
  resultNode.hidden = false;
  startButton.textContent = "同じ段階をもう一度";
  messageNode.textContent = "練習完了。";
  queueNode.textContent = "";
  hintNode.textContent = "";
  typedNode.textContent = "";
  currentNode.textContent = "✓";
  trackBehaviorEvent("tool_action", { tool: "kana_romaji", action: "complete" });
}

stageBox.addEventListener("keydown", (event) => {
  if (!running || !automaton) return;
  if (event.key === "Process") {
    messageNode.textContent = "IMEがONになっています。半角/全角キーでOFF(半角英数)にしてください。";
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
  event.preventDefault();
  const key = event.key.toLowerCase();
  const item = currentItem();
  if (!item) return;
  const result = automaton.feed(key);
  if (!result.accepted) {
    misses += 1;
    missByKana.set(item.kana, (missByKana.get(item.kana) ?? 0) + 1);
    missedCurrent = true;
    messageNode.textContent = `「${item.kana}」は ${item.hint.replace(/ \/ /g, " か ")} で打ちます。`;
    render();
    return;
  }
  correct += 1;
  if (automaton.isAccepted()) {
    index += 1;
    if (index >= items.length) {
      finish();
      return;
    }
    loadItem();
    if (index % 5 === 0) messageNode.textContent = `${index} / ${items.length} 文字`;
  }
  render();
});

stageSelect.addEventListener("change", () => {
  if (running) trackBehaviorEvent("tool_action", { tool: "kana_romaji", action: "exit" });
  prepare();
  const url = new URL(location.href);
  url.searchParams.set("stage", stage.id);
  history.replaceState(null, "", url);
});
startButton.addEventListener("click", start);
nextStageButton.addEventListener("click", () => {
  const position = KANA_STAGES.findIndex((item) => item.id === stage.id);
  const next = KANA_STAGES[position + 1];
  if (!next) return;
  stageSelect.value = next.id;
  stageSelect.dispatchEvent(new Event("change"));
  start();
});
hideHint.addEventListener("change", () => {
  render();
  if (running) stageBox.focus();
});

for (const item of KANA_STAGES) {
  const option = document.createElement("option");
  option.value = item.id;
  option.textContent = item.label;
  stageSelect.appendChild(option);
}
const presetStage = findKanaStage(new URLSearchParams(location.search).get("stage"));
if (presetStage) stageSelect.value = presetStage.id;
prepare();

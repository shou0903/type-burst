import {
  FINGER_OF,
  HOME_STAGES,
  KEYBOARD_LAYOUT,
  buildDrill,
  findStage,
  kanaForRomaji,
  keyLabel,
  topMissedKeys,
  type HomeStage,
} from "./homePositionDrills";
import { trackBehaviorEvent } from "../behaviorTelemetry";

const byId = <T = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`ホームポジション練習: #${id} が見つかりません`);
  return element as unknown as T;
};

const stageSelect = byId<HTMLSelectElement>("hp-stage");
const stageNote = byId("hp-stage-note");
const hideKeyboard = byId<HTMLInputElement>("hp-hide-keyboard");
const stageBox = byId<HTMLDivElement>("hp-stage-box");
const lineNode = byId("hp-line");
const kanaNode = byId("hp-kana");
const nextNode = byId("hp-next");
const keyboardNode = byId("hp-keyboard");
const progressNode = byId("hp-progress");
const accuracyNode = byId("hp-accuracy");
const messageNode = byId("hp-message");
const startButton = byId<HTMLButtonElement>("hp-start");
const resultNode = byId("hp-result");
const resultTime = byId("hp-result-time");
const resultKpm = byId("hp-result-kpm");
const resultAccuracy = byId("hp-result-accuracy");
const resultMisses = byId("hp-result-misses");
const resultAdvice = byId("hp-result-advice");
const nextStageButton = byId<HTMLButtonElement>("hp-next-stage");

let stage: HomeStage = HOME_STAGES[0]!;
let lines: string[] = [];
let lineIndex = 0;
let charIndex = 0;
let correct = 0;
let misses = 0;
let missByKey = new Map<string, number>();
let startedAt = 0;
let running = false;
let lastWasMiss = false;

const keyNodes = new Map<string, HTMLElement>();

function buildKeyboard(): void {
  keyboardNode.textContent = "";
  KEYBOARD_LAYOUT.forEach((row, rowIndex) => {
    const rowNode = document.createElement("div");
    rowNode.className = `hp-row hp-row-${rowIndex}`;
    for (const key of row) {
      const keyNode = document.createElement("span");
      const finger = FINGER_OF[key] ?? "";
      keyNode.className = `hp-key hp-finger-${fingerClass(finger)}`;
      if (key === "f" || key === "j") keyNode.classList.add("hp-bump");
      keyNode.textContent = keyLabel(key);
      rowNode.appendChild(keyNode);
      keyNodes.set(key, keyNode);
    }
    keyboardNode.appendChild(rowNode);
  });
  const spaceRow = document.createElement("div");
  spaceRow.className = "hp-row hp-row-space";
  const space = document.createElement("span");
  space.className = "hp-key hp-space hp-finger-thumb";
  space.textContent = "スペース";
  spaceRow.appendChild(space);
  keyboardNode.appendChild(spaceRow);
  keyNodes.set(" ", space);
}

function fingerClass(finger: string): string {
  if (finger.includes("小指")) return "pinky";
  if (finger.includes("薬指")) return "ring";
  if (finger.includes("中指")) return "middle";
  if (finger.includes("人差し指")) return "index";
  return "thumb";
}

function currentLine(): string {
  return lines[lineIndex] ?? "";
}

function expectedKey(): string {
  return currentLine().charAt(charIndex);
}

function totalKeys(): number {
  return lines.reduce((sum, line) => sum + line.length, 0);
}

function doneKeys(): number {
  return lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length, 0) + charIndex;
}

function accuracy(): number {
  return correct + misses === 0 ? 100 : (correct / (correct + misses)) * 100;
}

function render(): void {
  const line = currentLine();
  lineNode.textContent = "";
  const done = document.createElement("span");
  done.className = "hp-done";
  done.textContent = line.slice(0, charIndex);
  const current = document.createElement("span");
  current.className = lastWasMiss ? "hp-current hp-miss" : "hp-current";
  current.textContent = line.charAt(charIndex) === " " ? "␣" : line.charAt(charIndex);
  const rest = document.createElement("span");
  rest.className = "hp-rest";
  rest.textContent = line.slice(charIndex + 1);
  lineNode.appendChild(done);
  lineNode.appendChild(current);
  lineNode.appendChild(rest);

  if (stage.id === "words") {
    kanaNode.textContent = line
      .split(" ")
      .map((word) => kanaForRomaji(word) ?? word)
      .join("　");
  } else {
    kanaNode.textContent = "";
  }

  const key = expectedKey();
  keyNodes.forEach((node) => node.classList.remove("is-next"));
  if (running && key) {
    keyNodes.get(key)?.classList.add("is-next");
    nextNode.textContent = `次：${keyLabel(key)}(${FINGER_OF[key] ?? ""})`;
  } else {
    nextNode.textContent = running ? "" : "「練習を始める」を押してから打ちます";
  }

  progressNode.textContent = `${Math.min(lineIndex + 1, lines.length)} / ${lines.length} 行`;
  accuracyNode.textContent = `${accuracy().toFixed(1)}%`;
}

function prepare(): void {
  stage = findStage(stageSelect.value) ?? HOME_STAGES[0]!;
  stageNote.textContent = stage.note;
  lines = buildDrill(stage);
  lineIndex = 0;
  charIndex = 0;
  correct = 0;
  misses = 0;
  missByKey = new Map();
  running = false;
  lastWasMiss = false;
  resultNode.hidden = true;
  startButton.textContent = "練習を始める";
  messageNode.textContent = "F と J の突起に人差し指を置いてから始めましょう。";
  render();
}

function start(): void {
  if (running) trackBehaviorEvent("tool_action", { tool: "home_position", action: "exit" });
  lines = buildDrill(stage);
  lineIndex = 0;
  charIndex = 0;
  correct = 0;
  misses = 0;
  missByKey = new Map();
  lastWasMiss = false;
  startedAt = performance.now();
  running = true;
  resultNode.hidden = true;
  startButton.textContent = "最初からやり直す";
  messageNode.textContent = "IMEをOFF(半角英数)にして打ちます。ミスしても、正しいキーを押せば続けられます。";
  trackBehaviorEvent("tool_action", { tool: "home_position", action: "start" });
  render();
  stageBox.focus();
}

function finish(): void {
  running = false;
  const seconds = Math.max((performance.now() - startedAt) / 1000, 1);
  const kpm = correct / (seconds / 60);
  const acc = accuracy();
  resultTime.textContent = `${seconds.toFixed(1)}秒`;
  resultKpm.textContent = Math.round(kpm).toLocaleString("ja-JP");
  resultAccuracy.textContent = `${acc.toFixed(1)}%`;
  resultMisses.textContent = misses.toLocaleString("ja-JP");

  const missed = topMissedKeys(missByKey);
  const missedText = missed.length
    ? `ミスが多かったキーは ${missed.map((key) => `${keyLabel(key)}(${FINGER_OF[key] ?? ""})`).join("、")} です。`
    : "ミスなしで打てました。";
  const stageIndex = HOME_STAGES.findIndex((item) => item.id === stage.id);
  const nextStage = HOME_STAGES[stageIndex + 1];
  let advice: string;
  if (acc >= 95) {
    advice = nextStage
      ? `正確率95%以上なので、次の段階「${nextStage.label}」へ進めます。`
      : "ホーム段は安定しています。次は上の段と下の段へ。苦手キー練習やゲームの初級で、ふつうの言葉を打ってみましょう。";
  } else {
    advice = "正確率95%を目安に、同じ段階をもう一度。速さより、毎回 F と J に戻ることを意識します。";
  }
  resultAdvice.textContent = `${missedText}${advice}`;
  nextStageButton.hidden = !(acc >= 95 && nextStage);
  nextStageButton.textContent = nextStage ? `次の段階へ(${nextStage.label})` : "";
  resultNode.hidden = false;
  startButton.textContent = "同じ段階をもう一度";
  messageNode.textContent = "練習完了。";
  keyNodes.forEach((node) => node.classList.remove("is-next"));
  nextNode.textContent = "";
  trackBehaviorEvent("tool_action", { tool: "home_position", action: "complete" });
}

stageBox.addEventListener("keydown", (event) => {
  if (!running) return;
  if (event.key === "Process") {
    messageNode.textContent = "IMEがONになっています。半角/全角キーでOFF(半角英数)にしてください。";
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
  event.preventDefault();
  const key = event.key.toLowerCase();
  const expected = expectedKey();
  if (key !== expected) {
    misses += 1;
    missByKey.set(expected, (missByKey.get(expected) ?? 0) + 1);
    lastWasMiss = true;
    messageNode.textContent = `${keyLabel(expected)} は${FINGER_OF[expected] ?? ""}で打ちます。`;
    render();
    return;
  }
  correct += 1;
  if (lastWasMiss) messageNode.textContent = "その調子。打ったら指をホームポジションへ戻します。";
  lastWasMiss = false;
  charIndex += 1;
  if (charIndex >= currentLine().length) {
    lineIndex += 1;
    charIndex = 0;
    if (lineIndex >= lines.length) {
      render();
      finish();
      return;
    }
  }
  if (doneKeys() > 0 && doneKeys() % 25 === 0) messageNode.textContent = `${doneKeys()} / ${totalKeys()} 打`;
  render();
});

stageSelect.addEventListener("change", () => {
  if (running) trackBehaviorEvent("tool_action", { tool: "home_position", action: "exit" });
  prepare();
  const url = new URL(location.href);
  url.searchParams.set("stage", stage.id);
  history.replaceState(null, "", url);
});
startButton.addEventListener("click", start);
nextStageButton.addEventListener("click", () => {
  const index = HOME_STAGES.findIndex((item) => item.id === stage.id);
  const next = HOME_STAGES[index + 1];
  if (!next) return;
  stageSelect.value = next.id;
  stageSelect.dispatchEvent(new Event("change"));
  start();
});
hideKeyboard.addEventListener("change", () => {
  keyboardNode.hidden = hideKeyboard.checked;
  nextNode.classList.toggle("hp-hidden-hint", hideKeyboard.checked);
});

for (const item of HOME_STAGES) {
  const option = document.createElement("option");
  option.value = item.id;
  option.textContent = item.label;
  stageSelect.appendChild(option);
}
const presetStage = findStage(new URLSearchParams(location.search).get("stage"));
if (presetStage) stageSelect.value = presetStage.id;
buildKeyboard();
prepare();

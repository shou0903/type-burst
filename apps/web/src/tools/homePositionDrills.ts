/**
 * ホームポジション練習のお題を作る。
 * ゲーム本体とは関係のない練習ツールなので、乱数は Math.random を使ってよい(テストでは差し替える)。
 */

export type HomeStageId = "fj" | "left" | "right" | "home" | "home-gh" | "words";

export type HomeStage = {
  id: HomeStageId;
  label: string;
  /** 段階の説明(画面に出す) */
  note: string;
  /** この段階で使うキー(スペースは別に扱う) */
  keys: readonly string[];
};

export type HomeWord = { kana: string; romaji: string };

export const HOME_STAGES: readonly HomeStage[] = [
  { id: "fj", label: "1. F と J だけ", note: "両手の人差し指。突起を触って位置を確かめる", keys: ["f", "j"] },
  { id: "left", label: "2. 左手 A S D F", note: "左手の4本を、小指から人差し指まで", keys: ["a", "s", "d", "f"] },
  { id: "right", label: "3. 右手 J K L ;", note: "右手の4本を、人差し指から小指まで", keys: ["j", "k", "l", ";"] },
  { id: "home", label: "4. 両手のホーム段", note: "A S D F と J K L ; をまぜて", keys: ["a", "s", "d", "f", "j", "k", "l", ";"] },
  { id: "home-gh", label: "5. G と H も入れる", note: "人差し指を横にのばして戻る", keys: ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";"] },
  { id: "words", label: "6. ホーム段だけで打てる言葉", note: "あさ・かさ など、ローマ字で打つ", keys: ["a", "s", "d", "f", "g", "h", "j", "k", "l"] },
];

/** ホーム段のキー(a s d f g h j k l)だけで打てる言葉 */
export const HOME_WORDS: readonly HomeWord[] = [
  { kana: "あさ", romaji: "asa" },
  { kana: "かさ", romaji: "kasa" },
  { kana: "さか", romaji: "saka" },
  { kana: "あか", romaji: "aka" },
  { kana: "はは", romaji: "haha" },
  { kana: "はだ", romaji: "hada" },
  { kana: "がか", romaji: "gaka" },
  { kana: "ささ", romaji: "sasa" },
  { kana: "はか", romaji: "haka" },
  { kana: "だが", romaji: "daga" },
];

/** JIS配列での担当指(ホームポジション基準) */
export const FINGER_OF: Readonly<Record<string, string>> = {
  q: "左小指", a: "左小指", z: "左小指",
  w: "左薬指", s: "左薬指", x: "左薬指",
  e: "左中指", d: "左中指", c: "左中指",
  r: "左人差し指", f: "左人差し指", v: "左人差し指", t: "左人差し指", g: "左人差し指", b: "左人差し指",
  y: "右人差し指", h: "右人差し指", n: "右人差し指", u: "右人差し指", j: "右人差し指", m: "右人差し指",
  i: "右中指", k: "右中指", ",": "右中指",
  o: "右薬指", l: "右薬指", ".": "右薬指",
  p: "右小指", ";": "右小指", "/": "右小指",
  " ": "親指",
};

export const KEYBOARD_LAYOUT: readonly (readonly string[])[] = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";"],
  ["z", "x", "c", "v", "b", "n", "m", ",", ".", "/"],
];

export const LINES_PER_DRILL = 4;
const GROUPS_PER_LINE = 6;
const WORDS_PER_LINE = 5;

export function findStage(id: string | null | undefined): HomeStage | undefined {
  return HOME_STAGES.find((stage) => stage.id === id);
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)] ?? items[0]!;
}

/** 1行分のお題。文字のまとまりを半角スペースで区切る */
export function buildLine(stage: HomeStage, random: () => number = Math.random): string {
  if (stage.id === "words") {
    const words: string[] = [];
    for (let i = 0; i < WORDS_PER_LINE; i += 1) {
      let word = pick(HOME_WORDS, random).romaji;
      // 同じ言葉が続かないようにする
      if (words.length > 0 && words[words.length - 1] === word) {
        word = HOME_WORDS[(HOME_WORDS.findIndex((w) => w.romaji === word) + 1) % HOME_WORDS.length]!.romaji;
      }
      words.push(word);
    }
    return words.join(" ");
  }

  const groups: string[] = [];
  for (let i = 0; i < GROUPS_PER_LINE; i += 1) {
    const length = stage.keys.length <= 2 ? 3 : 2 + Math.floor(random() * 3); // 2〜4文字
    let group = "";
    for (let j = 0; j < length; j += 1) group += pick(stage.keys, random);
    groups.push(group);
  }
  return groups.join(" ");
}

export function buildDrill(stage: HomeStage, random: () => number = Math.random): string[] {
  return Array.from({ length: LINES_PER_DRILL }, () => buildLine(stage, random));
}

/** 「asa」→「あさ」のように、言葉の段階で読みを添えるための対応 */
export function kanaForRomaji(romaji: string): string | undefined {
  return HOME_WORDS.find((word) => word.romaji === romaji)?.kana;
}

/** ミスが多かったキーを多い順に返す */
export function topMissedKeys(misses: ReadonlyMap<string, number>, limit = 3): string[] {
  return [...misses.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key]) => key);
}

export function keyLabel(key: string): string {
  return key === " " ? "スペース" : key.toUpperCase();
}

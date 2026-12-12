/**
 * 50音を1行ずつ、ひらがなをローマ字で打つ練習のお題。
 * 表示用のつづり(hint)は、2025年の内閣告示の本表のつづりを先に、
 * これまでの訓令式を後に並べる。入力の判定は typing-engine に任せるので、
 * ここに書いていない打ち方(ca・ci など)も受け付ける。
 */

export type KanaStageId =
  | "a"
  | "ka"
  | "sa"
  | "ta"
  | "na"
  | "ha"
  | "ma"
  | "yrw"
  | "dakuon"
  | "youon"
  | "all"
  | "words";

export interface KanaItem {
  /** 画面に出すひらがな */
  kana: string;
  /** 打ち方の例。「 / 」で区切った最初が、表と同じつづり */
  hint: string;
}

export interface KanaStage {
  id: KanaStageId;
  label: string;
  note: string;
  items: readonly KanaItem[];
  /** 1回の練習で打つ数 */
  count: number;
}

const k = (kana: string, hint: string): KanaItem => ({ kana, hint });

const ROW_A = [k("あ", "a"), k("い", "i"), k("う", "u"), k("え", "e"), k("お", "o")];
const ROW_KA = [k("か", "ka"), k("き", "ki"), k("く", "ku"), k("け", "ke"), k("こ", "ko")];
const ROW_SA = [k("さ", "sa"), k("し", "shi / si"), k("す", "su"), k("せ", "se"), k("そ", "so")];
const ROW_TA = [k("た", "ta"), k("ち", "chi / ti"), k("つ", "tsu / tu"), k("て", "te"), k("と", "to")];
const ROW_NA = [k("な", "na"), k("に", "ni"), k("ぬ", "nu"), k("ね", "ne"), k("の", "no")];
const ROW_HA = [k("は", "ha"), k("ひ", "hi"), k("ふ", "fu / hu"), k("へ", "he"), k("ほ", "ho")];
const ROW_MA = [k("ま", "ma"), k("み", "mi"), k("む", "mu"), k("め", "me"), k("も", "mo")];
const ROW_YRW = [
  k("や", "ya"),
  k("ゆ", "yu"),
  k("よ", "yo"),
  k("ら", "ra"),
  k("り", "ri"),
  k("る", "ru"),
  k("れ", "re"),
  k("ろ", "ro"),
  k("わ", "wa"),
  k("を", "wo"),
  k("ん", "nn"),
];
const DAKUON = [
  k("が", "ga"),
  k("ぎ", "gi"),
  k("ぐ", "gu"),
  k("げ", "ge"),
  k("ご", "go"),
  k("ざ", "za"),
  k("じ", "ji / zi"),
  k("ず", "zu"),
  k("ぜ", "ze"),
  k("ぞ", "zo"),
  k("だ", "da"),
  k("ぢ", "di"),
  k("づ", "du"),
  k("で", "de"),
  k("ど", "do"),
  k("ば", "ba"),
  k("び", "bi"),
  k("ぶ", "bu"),
  k("べ", "be"),
  k("ぼ", "bo"),
  k("ぱ", "pa"),
  k("ぴ", "pi"),
  k("ぷ", "pu"),
  k("ぺ", "pe"),
  k("ぽ", "po"),
];
const YOUON = [
  k("きゃ", "kya"),
  k("きゅ", "kyu"),
  k("きょ", "kyo"),
  k("しゃ", "sha / sya"),
  k("しゅ", "shu / syu"),
  k("しょ", "sho / syo"),
  k("ちゃ", "cha / tya"),
  k("ちゅ", "chu / tyu"),
  k("ちょ", "cho / tyo"),
  k("にゃ", "nya"),
  k("にゅ", "nyu"),
  k("にょ", "nyo"),
  k("ひゃ", "hya"),
  k("ひゅ", "hyu"),
  k("ひょ", "hyo"),
  k("みゃ", "mya"),
  k("みゅ", "myu"),
  k("みょ", "myo"),
  k("りゃ", "rya"),
  k("りゅ", "ryu"),
  k("りょ", "ryo"),
  k("ぎゃ", "gya"),
  k("ぎゅ", "gyu"),
  k("ぎょ", "gyo"),
  k("じゃ", "ja / zya"),
  k("じゅ", "ju / zyu"),
  k("じょ", "jo / zyo"),
  k("びゃ", "bya"),
  k("びゅ", "byu"),
  k("びょ", "byo"),
  k("ぴゃ", "pya"),
  k("ぴゅ", "pyu"),
  k("ぴょ", "pyo"),
];
const WORDS = [
  k("いぬ", "inu"),
  k("ねこ", "neko"),
  k("うみ", "umi"),
  k("やま", "yama"),
  k("そら", "sora"),
  k("はな", "hana"),
  k("くつ", "kutsu / kutu"),
  k("さかな", "sakana"),
  k("つくえ", "tsukue / tukue"),
  k("ともだち", "tomodachi / tomodati"),
  k("あめ", "ame"),
  k("ほし", "hoshi / hosi"),
  k("きのこ", "kinoko"),
  k("たまご", "tamago"),
  k("つばめ", "tsubame / tubame"),
  k("ふね", "fune / hune"),
  k("でんしゃ", "densha / densya"),
  k("きって", "kitte"),
  k("ゆうびん", "yuubinn"),
  k("しゅくだい", "shukudai / syukudai"),
];

export const KANA_STAGES: readonly KanaStage[] = [
  { id: "a", label: "1. あ行(あいうえお)", note: "母音の5つ。A・I・U・E・O の位置を覚えます。", items: ROW_A, count: 15 },
  { id: "ka", label: "2. か行", note: "K のあとに母音。k は右手の中指で打ちます。", items: ROW_KA, count: 15 },
  { id: "sa", label: "3. さ行", note: "「し」は shi でも si でも打てます。", items: ROW_SA, count: 15 },
  { id: "ta", label: "4. た行", note: "「ち」は chi か ti、「つ」は tsu か tu。", items: ROW_TA, count: 15 },
  { id: "na", label: "5. な行", note: "N のあとに母音。「ん」とまちがえないように。", items: ROW_NA, count: 15 },
  { id: "ha", label: "6. は行", note: "「ふ」は fu でも hu でも打てます。", items: ROW_HA, count: 15 },
  { id: "ma", label: "7. ま行", note: "M は右手の人差し指。N のとなりです。", items: ROW_MA, count: 15 },
  {
    id: "yrw",
    label: "8. や行・ら行・わ行・ん",
    note: "「を」は wo、「ん」だけを打つときは nn です。",
    items: ROW_YRW,
    count: 20,
  },
  {
    id: "dakuon",
    label: "9. 濁音・半濁音(が・ざ・だ・ば・ぱ)",
    note: "が行は G、ざ行は Z、だ行は D、ば行は B、ぱ行は P。",
    items: DAKUON,
    count: 25,
  },
  {
    id: "youon",
    label: "10. 小さい「ゃゅょ」(きゃ・しゃ など)",
    note: "子音のあとに y を入れます(きゃ は kya)。",
    items: YOUON,
    count: 24,
  },
  {
    id: "all",
    label: "11. あ〜ん 全部まぜる",
    note: "あ行から「ん」まで、ばらばらの順で出ます。",
    items: [...ROW_A, ...ROW_KA, ...ROW_SA, ...ROW_TA, ...ROW_NA, ...ROW_HA, ...ROW_MA, ...ROW_YRW],
    count: 30,
  },
  {
    id: "words",
    label: "12. かんたんな言葉",
    note: "いぬ・ねこ などの言葉。「っ」は次の文字を重ねます(きって は kitte)。",
    items: WORDS,
    count: 12,
  },
];

export function findKanaStage(id: string | null | undefined): KanaStage | undefined {
  return KANA_STAGES.find((stage) => stage.id === id);
}

/**
 * お題を作る。行のすべての文字が少なくとも1回出るように、
 * 行をシャッフルしたものをつなげ、同じ文字が続かないようにする。
 */
export function buildKanaDrill(stage: KanaStage, random: () => number = Math.random): KanaItem[] {
  const result: KanaItem[] = [];
  while (result.length < stage.count) {
    const round = shuffle(stage.items, random);
    const last = result[result.length - 1];
    if (last && round.length > 1 && round[0]!.kana === last.kana) {
      [round[0], round[1]] = [round[1]!, round[0]!];
    }
    result.push(...round);
  }
  return result.slice(0, stage.count);
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap]!, copy[index]!];
  }
  return copy;
}

/** ミスの多かった文字を、多い順に最大 limit 件 */
export function topMissedKana(misses: ReadonlyMap<string, number>, limit = 3): string[] {
  return [...misses.entries()]
    .filter(([, count]) => count > 0)
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([kana]) => kana);
}

export function hintFor(kana: string): string | undefined {
  for (const stage of KANA_STAGES) {
    const item = stage.items.find((entry) => entry.kana === kana);
    if (item) return item.hint;
  }
  return undefined;
}

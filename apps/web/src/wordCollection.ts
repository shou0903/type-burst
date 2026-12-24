import { PHRASES, type JapanesePhrase } from "@type-burst/phrase-content";

/**
 * ことば図鑑(D-151)。打ち切ったことのある言葉を、この端末だけに記録する。
 * スコアや出題には影響しない。
 */
const KEY = "typeblast.words.v1";

export type WordTier = JapanesePhrase["tier"];
export const WORD_TIERS: ReadonlyArray<{ id: WordTier; label: string }> = [
  { id: "micro", label: "単語" },
  { id: "short", label: "短い文" },
  { id: "standard", label: "ふつうの文" },
  { id: "long", label: "長い文" },
];

const ID_BY_TEXT: ReadonlyMap<string, string> = new Map(PHRASES.map((p) => [p.displayText, p.id]));
const KNOWN_IDS: ReadonlySet<string> = new Set(PHRASES.map((p) => p.id));
export const TOTAL_WORDS = PHRASES.length;

export function loadWords(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    // 出題から外れた言葉は数えない
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => KNOWN_IDS.has(id as string)) : []);
  } catch {
    return new Set();
  }
}

export interface WordGain {
  /** 今回はじめて打ち切った言葉 */
  added: string[];
  owned: number;
}

/** 今回打ち切った言葉を図鑑に加え、新しく増えたぶんを返す */
export function collectWords(displayTexts: Iterable<string>): WordGain {
  const words = loadWords();
  const added: string[] = [];
  for (const text of displayTexts) {
    const id = ID_BY_TEXT.get(text);
    if (id === undefined || words.has(id)) continue;
    words.add(id);
    added.push(text);
  }
  if (added.length > 0) {
    try {
      localStorage.setItem(KEY, JSON.stringify([...words]));
    } catch {
      // 保存できない環境でもゲームは続けられる
    }
  }
  return { added, owned: words.size };
}

/**
 * ローマ字入力の「次のキー」と、ホームポジションでそのキーを打つ指(QWERTY配列)。
 * 表示だけに使い、入力判定には関わらない。
 */
const FINGER_BY_KEY: Record<string, string> = {};

const GROUPS: Array<[string, string]> = [
  ["左手の小指", "qaz1"],
  ["左手の薬指", "wsx2"],
  ["左手の中指", "edc3"],
  ["左手の人さし指", "rtfgvb45"],
  ["右手の人さし指", "yuhjnm67"],
  ["右手の中指", "ik,8"],
  ["右手の薬指", "ol.9"],
  ["右手の小指", "p;-0/:@[]"],
];

for (const [finger, keys] of GROUPS) {
  for (const key of keys) FINGER_BY_KEY[key] = finger;
}

export function fingerForKey(key: string): string | null {
  return FINGER_BY_KEY[key.toLowerCase()] ?? null;
}

/** 表示用のキー名。英字は大文字、それ以外はそのまま */
export function keyCapLabel(key: string): string {
  return /^[a-z]$/i.test(key) ? key.toUpperCase() : key;
}

/**
 * 勝負リンク(D-123)の、ブラウザとAPIで共通の約束ごと。
 *
 * 勝負リンクは「同じ盤面(同じSeed)・同じ難易度」で遊ぶための招待。
 * Seedは通常サバイバルが作る形だけを受け付け、任意の文字列を盤面の種にさせない。
 */

export type ChallengeDifficulty = "easy" | "normal" | "hard" | "god";

/** 共有リンクと同じ、紛らわしい 0/1/l/o を除いた10文字 */
export const CHALLENGE_ID_PATTERN = /^[23456789abcdefghijkmnpqrstuvwxyz]{10}$/;

/** GameController が通常サバイバルに付ける `survival-<時刻36進>-<乱数36進>` だけを許す */
export const CHALLENGE_SEED_PATTERN = /^survival-[a-z0-9]{4,14}-[a-z0-9]{1,8}$/;

/** 勝負リンクの有効期間。期限後は盤面も順位も消える */
export const CHALLENGE_TTL_DAYS = 30;

export const CHALLENGE_NICKNAME_MAX = 12;

export function isChallengeId(value: unknown): value is string {
  return typeof value === "string" && CHALLENGE_ID_PATTERN.test(value);
}

export function isChallengeSeed(value: unknown): value is string {
  return typeof value === "string" && CHALLENGE_SEED_PATTERN.test(value);
}

export function isChallengeDifficulty(value: unknown): value is ChallengeDifficulty {
  return value === "easy" || value === "normal" || value === "hard" || value === "god";
}

/** 共有結果ページのボタンが送る先。`#play` で開始ボタンへ移る */
export function challengeTargetPath(id: string): `/?challenge=${string}&source=share#play` {
  return `/?challenge=${id}&source=share#play`;
}

/** ゲームのURLから勝負リンクのIDだけを取り出す。形が違えば無視する */
export function parseChallengeParam(search: string): string | null {
  const value = new URLSearchParams(search).get("challenge");
  return isChallengeId(value) ? value : null;
}

/** 勝負リンクを開いたあと、通常モードへ戻すときのURL */
export function withoutChallengeParam(currentUrl: string): string {
  const url = new URL(currentUrl);
  url.searchParams.delete("challenge");
  url.searchParams.delete("source");
  url.hash = "";
  return `${url.pathname}${url.search}`;
}

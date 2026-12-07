import { CHALLENGE_ID_PATTERN, challengeTargetPath } from "./challengeContract.js";

/**
 * 共有結果ページからゲームへ戻す遷移先の許可リスト。
 * APIへ任意URLを保存させず、同一サイト内の既知の導線だけを受け付ける。
 */
export const HOME_SHARE_TARGET = "/";
export const DAILY_SHARE_TARGET = "/?mode=daily&source=share#play";

/** 勝負リンク(D-123)。IDは形を検査したものだけ */
export type ChallengeShareTarget = `/?challenge=${string}&source=share#play`;

export type ShareTarget =
  | typeof HOME_SHARE_TARGET
  | typeof DAILY_SHARE_TARGET
  | ChallengeShareTarget;

const CHALLENGE_TARGET_PATTERN = new RegExp(
  `^/\\?challenge=(${CHALLENGE_ID_PATTERN.source.replace(/^\^|\$$/g, "")})&source=share#play$`,
);

export function normalizeShareTarget(value: unknown): ShareTarget {
  if (value === DAILY_SHARE_TARGET) return DAILY_SHARE_TARGET;
  if (typeof value === "string") {
    const match = CHALLENGE_TARGET_PATTERN.exec(value);
    if (match?.[1]) return challengeTargetPath(match[1]);
  }
  return HOME_SHARE_TARGET;
}

export function isDailyShareTarget(value: ShareTarget): boolean {
  return value === DAILY_SHARE_TARGET;
}

export function isChallengeShareTarget(value: ShareTarget): value is ChallengeShareTarget {
  return CHALLENGE_TARGET_PATTERN.test(value);
}

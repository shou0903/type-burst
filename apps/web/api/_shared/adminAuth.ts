import { timingSafeEqual } from "node:crypto";
import type { VercelRequest } from "@vercel/node";
import type Redis from "ioredis";
import { isAdminSessionValid } from "./adminAuthStore.js";

/**
 * 管理画面(D-093, D-131)の認可チェック。
 *
 * ユーザーベースの認証は作らない(利用者は運営者本人のみのため)。次のどちらかで通す。
 * - 管理パスワードでログインしたときに発行する HttpOnly Cookie のセッション(通常の使い方)
 * - `Authorization: Bearer <token>` を環境変数 ADMIN_STATS_TOKEN と比較(復旧用・スクリプト用)
 *
 * - 環境変数が未設定なら Bearer は常に拒否する。設定漏れで全公開になる事故を防ぐため。
 * - 長さが異なる場合は timingSafeEqual に渡さず先に弾く
 *   (timingSafeEqual は長さ不一致だと例外を投げるため)。
 * - タイミング攻撃対策として、文字列の `===` 比較ではなく timingSafeEqual を使う。
 */

/** `__Host-` 接頭辞で Secure・Path=/・Domain なしを強制する */
export const ADMIN_SESSION_COOKIE = "__Host-tb_admin";

/** 復旧トークン(ADMIN_STATS_TOKEN)と一致するか */
export function isRecoveryToken(value: unknown): boolean {
  const expected = process.env.ADMIN_STATS_TOKEN;
  if (!expected || typeof value !== "string" || !value) return false;
  const expectedBuf = Buffer.from(expected);
  const providedBuf = Buffer.from(value);
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function isAuthorizedAdmin(req: VercelRequest): boolean {
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (!value || !value.startsWith("Bearer ")) return false;
  return isRecoveryToken(value.slice("Bearer ".length));
}

export function readCookie(req: VercelRequest, name: string): string | null {
  const header = req.headers.cookie;
  const raw = Array.isArray(header) ? header.join("; ") : header;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return value || null;
  }
  return null;
}

export function readAdminSessionToken(req: VercelRequest): string | null {
  return readCookie(req, ADMIN_SESSION_COOKIE);
}

/** Bearer の復旧トークン、または有効なログインセッションがあれば true */
export async function isAuthorizedAdminRequest(
  req: VercelRequest,
  redis: Pick<Redis, "get">,
): Promise<boolean> {
  if (isAuthorizedAdmin(req)) return true;
  const token = readAdminSessionToken(req);
  if (!token) return false;
  try {
    return await isAdminSessionValid(redis as Redis, token);
  } catch {
    return false;
  }
}

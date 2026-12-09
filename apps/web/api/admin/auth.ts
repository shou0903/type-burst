import type { VercelRequest, VercelResponse } from "@vercel/node";
import Redis from "ioredis";
import {
  ADMIN_SESSION_COOKIE,
  isRecoveryToken,
  readAdminSessionToken,
} from "../_shared/adminAuth.js";
import {
  ADMIN_LOGIN_RATE_LIMIT,
  ADMIN_SESSION_TTL_SECONDS,
  changeAdminPasswordAndCreateSession,
  createAdminSession,
  deleteAdminSession,
  hashAdminPassword,
  incrementAdminLoginAttempts,
  isAdminSessionValid,
  readAdminPasswordHash,
  verifyAdminPassword,
} from "../_shared/adminAuthStore.js";

/**
 * 管理画面のパスワードログイン(D-131)。関数の数を増やさないよう 1 本にまとめている。
 *
 * - GET: いまログインしているか、管理パスワードが設定済みかを返す
 * - POST {action:"login", credential}: 管理パスワード、または復旧トークン(ADMIN_STATS_TOKEN)でログイン
 * - POST {action:"password", currentCredential, newPassword}: パスワードの設定・変更。
 *   現在のパスワードか復旧トークンで本人確認し、以前のセッションはすべて無効にする
 * - POST {action:"logout"}: このセッションを消す
 *
 * パスワードは scrypt のハッシュだけを、セッションはトークンの SHA-256 だけを Redis に置く。
 * POST は独自ヘッダー X-TB-CSRF と同一オリジンを必須にし、Cookie は SameSite=Strict にする。
 */

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MAX_ADMIN_PASSWORD_LENGTH = 256;
const MAX_CREDENTIAL_LENGTH = 512;

export type AdminAuthRedis = Redis;

let client: Redis | null = null;

function getRedis(): Redis {
  if (!client) {
    const url = process.env.REDIS_URL;
    if (!url) throw new Error("REDIS_URL が設定されていません");
    client = new Redis(url, { maxRetriesPerRequest: 3, connectTimeout: 5000 });
  }
  return client;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  let redis: Redis;
  try {
    redis = getRedis();
  } catch {
    sendNoStore(res);
    res.status(503).json({ error: "Unavailable" });
    return;
  }
  await handleAdminAuth(req, res, redis);
}

export async function handleAdminAuth(req: VercelRequest, res: VercelResponse, redis: AdminAuthRedis): Promise<void> {
  sendNoStore(res);
  try {
    if (req.method === "GET") {
      await handleStatus(req, res, redis);
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      res.status(405).json({ error: "Method not allowed" });
      return;
    }
    if (!isTrustedPost(req)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const body = parseBody(req.body);
    if (!body) {
      res.status(400).json({ error: "Invalid body" });
      return;
    }
    const action = body.action;
    if (action === "login") await handleLogin(req, res, redis, body);
    else if (action === "password") await handlePassword(req, res, redis, body);
    else if (action === "logout") await handleLogout(req, res, redis);
    else res.status(400).json({ error: "Unknown action" });
  } catch {
    res.status(500).json({ error: "Auth unavailable" });
  }
}

async function handleStatus(req: VercelRequest, res: VercelResponse, redis: AdminAuthRedis): Promise<void> {
  const token = readAdminSessionToken(req);
  const [authenticated, hash] = await Promise.all([
    token ? isAdminSessionValid(redis, token) : Promise.resolve(false),
    readAdminPasswordHash(redis),
  ]);
  res.status(200).json({ authenticated, passwordSet: Boolean(hash) });
}

async function handleLogin(
  req: VercelRequest,
  res: VercelResponse,
  redis: AdminAuthRedis,
  body: Record<string, unknown>,
): Promise<void> {
  const credential = readCredential(body.credential);
  if (!credential) {
    res.status(400).json({ error: "Invalid credential" });
    return;
  }
  if (!(await withinAttemptLimit(req, redis))) {
    res.status(429).json({ error: "Too many attempts" });
    return;
  }
  const hash = await readAdminPasswordHash(redis);
  const viaPassword = await verifyAdminPassword(credential, hash);
  if (!viaPassword && !isRecoveryToken(credential)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const token = await createAdminSession(redis);
  setSessionCookie(res, token);
  res.status(200).json({ ok: true, passwordSet: Boolean(hash) });
}

async function handlePassword(
  req: VercelRequest,
  res: VercelResponse,
  redis: AdminAuthRedis,
  body: Record<string, unknown>,
): Promise<void> {
  const currentCredential = readCredential(body.currentCredential);
  const newPassword = body.newPassword;
  if (!currentCredential) {
    res.status(400).json({ error: "Invalid credential" });
    return;
  }
  if (!isAcceptablePassword(newPassword)) {
    res.status(400).json({ error: "Invalid new password" });
    return;
  }
  if (!(await withinAttemptLimit(req, redis))) {
    res.status(429).json({ error: "Too many attempts" });
    return;
  }
  const hash = await readAdminPasswordHash(redis);
  const verified = (await verifyAdminPassword(currentCredential, hash)) || isRecoveryToken(currentCredential);
  if (!verified) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const encoded = await hashAdminPassword(newPassword);
  const token = await changeAdminPasswordAndCreateSession(redis, encoded);
  setSessionCookie(res, token);
  res.status(200).json({ ok: true, passwordSet: true });
}

async function handleLogout(req: VercelRequest, res: VercelResponse, redis: AdminAuthRedis): Promise<void> {
  const token = readAdminSessionToken(req);
  if (token) await deleteAdminSession(redis, token);
  res.setHeader("Set-Cookie", `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
  res.status(200).json({ ok: true });
}

export function isAcceptablePassword(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const length = [...value].length;
  return length >= MIN_ADMIN_PASSWORD_LENGTH && length <= MAX_ADMIN_PASSWORD_LENGTH;
}

function readCredential(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (!value || value.length > MAX_CREDENTIAL_LENGTH) return null;
  return value;
}

async function withinAttemptLimit(req: VercelRequest, redis: AdminAuthRedis): Promise<boolean> {
  const attempts = await incrementAdminLoginAttempts(redis, getClientIp(req));
  return attempts <= ADMIN_LOGIN_RATE_LIMIT;
}

/** 独自ヘッダー(フォーム送信では付けられない)と、Origin があれば同一ホストであることを求める */
export function isTrustedPost(req: VercelRequest): boolean {
  if (headerValue(req, "x-tb-csrf") !== "1") return false;
  const origin = headerValue(req, "origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === headerValue(req, "host");
  } catch {
    return false;
  }
}

function setSessionCookie(res: VercelResponse, token: string): void {
  res.setHeader(
    "Set-Cookie",
    `${ADMIN_SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ADMIN_SESSION_TTL_SECONDS}`,
  );
}

function sendNoStore(res: VercelResponse): void {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
}

function parseBody(raw: unknown): Record<string, unknown> | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function headerValue(req: VercelRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function getClientIp(req: VercelRequest): string {
  const raw = headerValue(req, "x-forwarded-for");
  return raw?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown";
}

import { createHash, randomBytes } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import Redis from "ioredis";
import { isAuthorizedAdminRequest } from "./_shared/adminAuth.js";
import { getClientIp } from "./_shared/shareStore.js";

/**
 * 学校・教室向けページ(/school)の申込・相談フォーム(D-132)。
 * Vercel の関数を増やさないよう、受付と管理を 1 本にまとめている。
 *
 * - POST(公開): 申込を受け付ける。独自ヘッダー X-TB-Form と同一オリジンが必須。
 *   人には見えない入力欄(website)が埋まっているもの、表示から3秒未満の送信は、保存せずに成功と同じ応答を返す。
 *   接続元IPの一方向ハッシュごとに1時間5件まで。
 * - GET(管理): 申込の一覧。管理ログイン(D-131)が必要。
 * - POST {action:"status"|"delete"}(管理): 対応状況の変更、削除。管理ログインと X-TB-CSRF が必要。
 *
 * 申込は受付から1年で自動的に消える(プライバシーポリシーに記載)。
 */

export const INQUIRY_ITEM_PREFIX = "inquiry:v1:item:";
export const INQUIRY_INDEX_KEY = "inquiry:v1:index";
export const INQUIRY_RATE_PREFIX = "inquiry:v1:rate:";
export const INQUIRY_TTL_SECONDS = 365 * 24 * 60 * 60;
export const INQUIRY_RATE_LIMIT = 5;
export const INQUIRY_RATE_WINDOW_SECONDS = 60 * 60;
const MIN_FILL_MS = 3000;
const MAX_BODY_BYTES = 8 * 1024;
const LIST_LIMIT = 300;

export const ORG_TYPES = ["school", "classroom", "other"] as const;
export const STUDENT_RANGES = ["1-10", "11-40", "41-100", "101+"] as const;
export const DEVICES = ["chromebook", "windows", "mac", "ipad-keyboard", "other"] as const;
export const STATUSES = ["new", "replied", "closed"] as const;

export type OrgType = (typeof ORG_TYPES)[number];
export type InquiryStatus = (typeof STATUSES)[number];

export interface Inquiry {
  id: string;
  receivedAt: string;
  orgType: OrgType;
  organization: string;
  name: string;
  email: string;
  students: (typeof STUDENT_RANGES)[number] | null;
  devices: Array<(typeof DEVICES)[number]>;
  message: string;
  source: string | null;
  status: InquiryStatus;
  updatedAt: string;
}

export type InquiryRedis = Redis;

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
  await handleInquiry(req, res, redis);
}

export async function handleInquiry(req: VercelRequest, res: VercelResponse, redis: InquiryRedis): Promise<void> {
  sendNoStore(res);
  try {
    if (req.method === "GET") {
      if (!(await isAuthorizedAdminRequest(req, redis))) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      res.status(200).json({ generatedAt: new Date().toISOString(), inquiries: await listInquiries(redis) });
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      res.status(405).json({ error: "Method not allowed" });
      return;
    }
    if (!isSameOrigin(req)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const body = parseBody(req.body);
    if (!body) {
      res.status(400).json({ error: "Invalid body" });
      return;
    }
    if (typeof body.action === "string") {
      await handleAdminAction(req, res, redis, body);
      return;
    }
    await handleSubmit(req, res, redis, body);
  } catch (error) {
    console.error("inquiry failed", error instanceof Error ? error.message : "unknown");
    res.status(500).json({ error: "Internal error" });
  }
}

async function handleSubmit(
  req: VercelRequest,
  res: VercelResponse,
  redis: InquiryRedis,
  body: Record<string, unknown>,
): Promise<void> {
  if (headerValue(req, "x-tb-form") !== "1") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const rateKey = INQUIRY_RATE_PREFIX + hashIp(getClientIp(req));
  const attempts = await redis.incr(rateKey);
  if (attempts === 1) await redis.expire(rateKey, INQUIRY_RATE_WINDOW_SECONDS);
  if (attempts > INQUIRY_RATE_LIMIT) {
    res.status(429).json({ error: "Too many requests" });
    return;
  }

  // 機械的な送信は、保存せずに成功と同じ応答を返す(相手に判定の手がかりを与えない)
  const elapsed = Number(body.elapsedMs);
  if (isFilled(body.website) || !Number.isFinite(elapsed) || elapsed < MIN_FILL_MS) {
    res.status(200).json({ ok: true });
    return;
  }

  const parsed = validateSubmission(body);
  if (!parsed.ok) {
    res.status(400).json({ error: "Invalid fields", fields: parsed.fields });
    return;
  }

  const now = new Date().toISOString();
  const inquiry: Inquiry = { ...parsed.value, id: newId(), receivedAt: now, status: "new", updatedAt: now };
  await redis
    .multi()
    .set(INQUIRY_ITEM_PREFIX + inquiry.id, JSON.stringify(inquiry), "EX", INQUIRY_TTL_SECONDS)
    .zadd(INQUIRY_INDEX_KEY, Date.parse(now), inquiry.id)
    .exec();
  res.status(201).json({ ok: true });
}

async function handleAdminAction(
  req: VercelRequest,
  res: VercelResponse,
  redis: InquiryRedis,
  body: Record<string, unknown>,
): Promise<void> {
  if (headerValue(req, "x-tb-csrf") !== "1" || !(await isAuthorizedAdminRequest(req, redis))) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const id = typeof body.id === "string" && /^[a-z0-9]{16}$/.test(body.id) ? body.id : null;
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const key = INQUIRY_ITEM_PREFIX + id;
  if (body.action === "delete") {
    await redis.multi().del(key).zrem(INQUIRY_INDEX_KEY, id).exec();
    res.status(200).json({ ok: true });
    return;
  }
  if (body.action === "status" && STATUSES.includes(body.status as InquiryStatus)) {
    const raw = await redis.get(key);
    const current = raw ? safeParse(raw) : null;
    if (!current) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const ttl = await redis.ttl(key);
    const next: Inquiry = { ...current, status: body.status as InquiryStatus, updatedAt: new Date().toISOString() };
    await redis.set(key, JSON.stringify(next), "EX", ttl > 0 ? ttl : INQUIRY_TTL_SECONDS);
    res.status(200).json({ ok: true, inquiry: next });
    return;
  }
  res.status(400).json({ error: "Unknown action" });
}

export async function listInquiries(redis: InquiryRedis): Promise<Inquiry[]> {
  // 期限切れで本文が消えたものを一覧からも外す
  await redis.zremrangebyscore(INQUIRY_INDEX_KEY, "-inf", Date.now() - INQUIRY_TTL_SECONDS * 1000);
  const ids = await redis.zrevrange(INQUIRY_INDEX_KEY, 0, LIST_LIMIT - 1);
  if (ids.length === 0) return [];
  const raws = await redis.mget(...ids.map((id) => INQUIRY_ITEM_PREFIX + id));
  const missing: string[] = [];
  const items: Inquiry[] = [];
  raws.forEach((raw, index) => {
    const item = raw ? safeParse(raw) : null;
    if (item) items.push(item);
    else missing.push(ids[index]!);
  });
  if (missing.length > 0) await redis.zrem(INQUIRY_INDEX_KEY, ...missing);
  return items;
}

type Validated =
  | { ok: true; value: Omit<Inquiry, "id" | "receivedAt" | "status" | "updatedAt"> }
  | { ok: false; fields: string[] };

export function validateSubmission(body: Record<string, unknown>): Validated {
  const fields: string[] = [];
  const orgType = ORG_TYPES.includes(body.orgType as OrgType) ? (body.orgType as OrgType) : null;
  if (!orgType) fields.push("orgType");
  const organization = cleanLine(body.organization, 100);
  if (!organization) fields.push("organization");
  const name = cleanLine(body.name, 60);
  if (!name) fields.push("name");
  const email = cleanLine(body.email, 254)?.toLowerCase() ?? null;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.push("email");
  if (body.consent !== true) fields.push("consent");

  let students: Inquiry["students"] = null;
  if (body.students !== undefined && body.students !== null && body.students !== "") {
    if (STUDENT_RANGES.includes(body.students as (typeof STUDENT_RANGES)[number])) {
      students = body.students as (typeof STUDENT_RANGES)[number];
    } else fields.push("students");
  }
  const devices: Inquiry["devices"] = [];
  if (body.devices !== undefined) {
    if (!Array.isArray(body.devices) || body.devices.length > DEVICES.length) fields.push("devices");
    else {
      for (const device of body.devices) {
        if (!DEVICES.includes(device)) {
          fields.push("devices");
          break;
        }
        if (!devices.includes(device)) devices.push(device);
      }
    }
  }
  let message = "";
  if (body.message !== undefined && body.message !== null) {
    if (typeof body.message !== "string" || [...body.message].length > 1000) fields.push("message");
    else message = stripControls(body.message, true).trim();
  }
  const source = cleanLine(body.source, 60);

  if (fields.length > 0) return { ok: false, fields: [...new Set(fields)] };
  return {
    ok: true,
    value: { orgType: orgType!, organization: organization!, name: name!, email: email!, students, devices, message, source },
  };
}

function cleanLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = stripControls(value, false).replace(/\s+/g, " ").trim();
  if (!cleaned || [...cleaned].length > max) return null;
  return cleaned;
}

function stripControls(value: string, keepNewlines: boolean): string {
  const normalized = value.replace(/\r\n?/g, "\n");
  // 制御文字と、表示を入れ替える双方向制御文字を取り除く
  const pattern = keepNewlines
    ? /[\u0000-\u0009\u000B-\u001F\u007F‪-‮⁦-⁩]/g
    : /[\u0000-\u001F\u007F‪-‮⁦-⁩]/g;
  return normalized.replace(pattern, keepNewlines ? "" : " ");
}

function isFilled(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function safeParse(raw: string): Inquiry | null {
  try {
    const value = JSON.parse(raw) as Inquiry;
    return value && typeof value.id === "string" ? value : null;
  } catch {
    return null;
  }
}

function newId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(16);
  let id = "";
  for (const byte of bytes) id += alphabet[byte % alphabet.length];
  return id;
}

function hashIp(ip: string): string {
  return createHash("sha256").update(`inquiry:${ip}`).digest("hex").slice(0, 32);
}

function parseBody(raw: unknown): Record<string, unknown> | null {
  let value = raw;
  if (typeof raw === "string") {
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  } else if (raw && typeof raw === "object" && Buffer.byteLength(JSON.stringify(raw)) > MAX_BODY_BYTES) {
    return null;
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function headerValue(req: VercelRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function isSameOrigin(req: VercelRequest): boolean {
  const origin = headerValue(req, "origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === headerValue(req, "host");
  } catch {
    return false;
  }
}

function sendNoStore(res: VercelResponse): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
}

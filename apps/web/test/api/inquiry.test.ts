import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type Redis from "ioredis";
import {
  INQUIRY_INDEX_KEY,
  INQUIRY_ITEM_PREFIX,
  INQUIRY_RATE_LIMIT,
  INQUIRY_TTL_SECONDS,
  handleInquiry,
  validateSubmission,
} from "../../api/inquiry";

const RECOVERY = "recovery-token-for-tests-0123456789";

/** 申込で使う命令だけを持つ最小のRedis */
function fakeRedis() {
  const kv = new Map<string, string>();
  const ttl = new Map<string, number>();
  const zset = new Map<string, number>();
  const redis = {
    async get(key: string) {
      return kv.get(key) ?? null;
    },
    async set(key: string, value: string, _ex?: string, seconds?: number) {
      kv.set(key, String(value));
      if (seconds) ttl.set(key, seconds);
      return "OK";
    },
    async incr(key: string) {
      const next = Number(kv.get(key) ?? 0) + 1;
      kv.set(key, String(next));
      return next;
    },
    async expire(key: string, seconds: number) {
      ttl.set(key, seconds);
      return 1;
    },
    async ttl(key: string) {
      return ttl.get(key) ?? -1;
    },
    async del(key: string) {
      kv.delete(key);
      return 1;
    },
    async mget(...keys: string[]) {
      return keys.map((key) => kv.get(key) ?? null);
    },
    async zadd(_key: string, score: number, member: string) {
      zset.set(member, score);
      return 1;
    },
    async zrem(_key: string, ...members: string[]) {
      members.forEach((member) => zset.delete(member));
      return members.length;
    },
    async zrevrange(_key: string, start: number, stop: number) {
      return [...zset.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m).slice(start, stop + 1);
    },
    async zremrangebyscore(_key: string, _min: string, max: number) {
      for (const [member, score] of zset) if (score <= max) zset.delete(member);
      return 0;
    },
    multi() {
      const ops: Array<() => Promise<unknown>> = [];
      const chain = {
        set: (...args: [string, string, string?, number?]) => (ops.push(() => redis.set(...args)), chain),
        zadd: (key: string, score: number, member: string) => (ops.push(() => redis.zadd(key, score, member)), chain),
        del: (key: string) => (ops.push(() => redis.del(key)), chain),
        zrem: (key: string, member: string) => (ops.push(() => redis.zrem(key, member)), chain),
        exec: async () => {
          for (const op of ops) await op();
          return [];
        },
      };
      return chain;
    },
  };
  return { redis: redis as unknown as Redis, kv, ttl, zset };
}

type TestResponse = VercelResponse & { statusCode: number; body: any; headers: Record<string, string> };

function makeResponse(): TestResponse {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      response.headers[name.toLowerCase()] = value;
      return response;
    },
    status(code: number) {
      response.statusCode = code;
      return response;
    },
    json(payload: unknown) {
      response.body = payload;
      return response;
    },
  };
  return response as unknown as TestResponse;
}

function makeRequest(method: string, body?: unknown, headers: Record<string, string> = {}, ip = "203.0.113.5") {
  return {
    method,
    body,
    headers: {
      host: "type-burst.com",
      origin: "https://type-burst.com",
      "x-tb-form": "1",
      "x-forwarded-for": ip,
      ...headers,
    },
    socket: { remoteAddress: ip },
  } as unknown as VercelRequest;
}

const ADMIN = { authorization: `Bearer ${RECOVERY}`, "x-tb-csrf": "1" };

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    orgType: "classroom",
    organization: "テスト パソコン教室",
    name: "山田",
    email: "Teacher@Example.com",
    students: "11-40",
    devices: ["windows", "chromebook", "windows"],
    message: "料金について\r\n知りたいです",
    consent: true,
    website: "",
    elapsedMs: 15000,
    source: "school-hero",
    ...overrides,
  };
}

async function call(redis: Redis, req: VercelRequest): Promise<TestResponse> {
  const res = makeResponse();
  await handleInquiry(req, res, redis);
  return res;
}

describe("school inquiry form", () => {
  const original = process.env.ADMIN_STATS_TOKEN;
  beforeEach(() => {
    process.env.ADMIN_STATS_TOKEN = RECOVERY;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ADMIN_STATS_TOKEN;
    else process.env.ADMIN_STATS_TOKEN = original;
  });

  it("stores a valid submission for one year and lists it only to the admin", async () => {
    const { redis, kv, ttl } = fakeRedis();
    const res = await call(redis, makeRequest("POST", validBody()));
    expect(res.statusCode).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(res.headers["cache-control"]).toBe("no-store");

    const itemKey = [...kv.keys()].find((key) => key.startsWith(INQUIRY_ITEM_PREFIX))!;
    expect(ttl.get(itemKey)).toBe(INQUIRY_TTL_SECONDS);
    const stored = JSON.parse(kv.get(itemKey)!);
    expect(stored).toMatchObject({
      orgType: "classroom",
      email: "teacher@example.com",
      devices: ["windows", "chromebook"],
      message: "料金について\n知りたいです",
      status: "new",
    });
    expect(stored).not.toHaveProperty("website");
    expect(stored).not.toHaveProperty("consent");
    // IPアドレスそのものは保存しない
    expect([...kv.keys(), ...kv.values()].some((text) => text.includes("203.0.113.5"))).toBe(false);

    const anonymous = await call(redis, makeRequest("GET"));
    expect(anonymous.statusCode).toBe(401);
    const list = await call(redis, makeRequest("GET", undefined, ADMIN));
    expect(list.statusCode).toBe(200);
    expect(list.body.inquiries).toHaveLength(1);
    expect(list.body.inquiries[0].organization).toBe("テスト パソコン教室");
  });

  it("rejects missing required fields and unknown choices", async () => {
    const { redis } = fakeRedis();
    const res = await call(
      redis,
      makeRequest("POST", validBody({ organization: " ", email: "not-an-email", consent: false, students: "9999", devices: ["vr"] })),
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.fields.sort()).toEqual(["consent", "devices", "email", "organization", "students"]);
    expect(validateSubmission(validBody({ orgType: "corp" })).ok).toBe(false);
    expect(validateSubmission(validBody({ message: "あ".repeat(1001) })).ok).toBe(false);
  });

  it("silently drops bot-like submissions without storing them", async () => {
    const { redis, zset } = fakeRedis();
    const honeypot = await call(redis, makeRequest("POST", validBody({ website: "https://spam.example" })));
    const tooFast = await call(redis, makeRequest("POST", validBody({ elapsedMs: 800 }), {}, "198.51.100.7"));
    expect(honeypot.statusCode).toBe(200);
    expect(honeypot.body).toEqual({ ok: true });
    expect(tooFast.statusCode).toBe(200);
    expect(zset.size).toBe(0);
  });

  it("requires the form header and the same origin", async () => {
    const { redis } = fakeRedis();
    expect((await call(redis, makeRequest("POST", validBody(), { "x-tb-form": "" }))).statusCode).toBe(403);
    expect((await call(redis, makeRequest("POST", validBody(), { origin: "https://evil.example" }))).statusCode).toBe(403);
  });

  it("limits submissions per IP per hour", async () => {
    const { redis } = fakeRedis();
    for (let i = 0; i < INQUIRY_RATE_LIMIT; i += 1) {
      expect((await call(redis, makeRequest("POST", validBody()))).statusCode).toBe(201);
    }
    expect((await call(redis, makeRequest("POST", validBody()))).statusCode).toBe(429);
    expect((await call(redis, makeRequest("POST", validBody(), {}, "198.51.100.9"))).statusCode).toBe(201);
  });

  it("lets the admin change the status and delete an inquiry", async () => {
    const { redis, kv, zset } = fakeRedis();
    await call(redis, makeRequest("POST", validBody()));
    const id = [...zset.keys()][0]!;

    const noLogin = await call(redis, makeRequest("POST", { action: "delete", id }));
    expect(noLogin.statusCode).toBe(401);

    const replied = await call(redis, makeRequest("POST", { action: "status", id, status: "replied" }, ADMIN));
    expect(replied.statusCode).toBe(200);
    expect(JSON.parse(kv.get(INQUIRY_ITEM_PREFIX + id)!).status).toBe("replied");
    expect((await call(redis, makeRequest("POST", { action: "status", id, status: "won" }, ADMIN))).statusCode).toBe(400);

    const deleted = await call(redis, makeRequest("POST", { action: "delete", id }, ADMIN));
    expect(deleted.statusCode).toBe(200);
    expect(kv.has(INQUIRY_ITEM_PREFIX + id)).toBe(false);
    expect(zset.has(id)).toBe(false);
    expect(INQUIRY_INDEX_KEY).toBe("inquiry:v1:index");
  });
});

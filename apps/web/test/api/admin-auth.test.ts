import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type Redis from "ioredis";
import { handleAdminAuth, isTrustedPost } from "../../api/_admin/auth";
import { ADMIN_SESSION_COOKIE, isAuthorizedAdminRequest } from "../../api/_shared/adminAuth";
import { ADMIN_LOGIN_RATE_LIMIT } from "../../api/_shared/adminAuthStore";

const RECOVERY = "recovery-token-for-tests-0123456789";
const PASSWORD = "correct horse battery";

/** adminAuthStore の Lua スクリプトを、含まれる命令で見分けて再現する最小のRedis */
function fakeRedis() {
  const kv = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const setOf = (key: string) => {
    let set = sets.get(key);
    if (!set) sets.set(key, (set = new Set()));
    return set;
  };
  const redis = {
    async get(key: string) {
      return kv.get(key) ?? null;
    },
    async set(key: string, value: string) {
      kv.set(key, String(value));
      return "OK";
    },
    async eval(script: string, numKeys: number, ...args: string[]) {
      const keys = args.slice(0, numKeys);
      const argv = args.slice(numKeys);
      if (script.includes("INCR")) {
        const next = Number(kv.get(keys[0]) ?? 0) + 1;
        kv.set(keys[0], String(next));
        return next;
      }
      if (script.includes("SMEMBERS") && script.includes("SADD")) {
        for (const hash of sets.get(keys[1]) ?? []) kv.delete(argv[2] + hash);
        sets.delete(keys[1]);
        kv.set(keys[0], argv[0]);
        kv.set(keys[2], "1");
        setOf(keys[1]).add(argv[3]);
        return 1;
      }
      if (script.includes("SMEMBERS")) {
        for (const hash of sets.get(keys[0]) ?? []) kv.delete(argv[0] + hash);
        sets.delete(keys[0]);
        return 0;
      }
      if (script.includes("SREM")) {
        kv.delete(argv[1] + argv[0]);
        sets.get(keys[0])?.delete(argv[0]);
        return 1;
      }
      if (script.includes("SADD")) {
        kv.set(keys[0], "1");
        setOf(keys[1]).add(argv[0]);
        return 1;
      }
      throw new Error("unexpected script");
    },
  };
  return { redis: redis as unknown as Redis, kv };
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

function makeRequest(
  method: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): VercelRequest {
  return {
    method,
    body,
    headers: {
      host: "type-burst.com",
      origin: "https://type-burst.com",
      "x-tb-csrf": "1",
      "x-forwarded-for": "203.0.113.5",
      ...extraHeaders,
    },
    socket: { remoteAddress: "203.0.113.5" },
  } as unknown as VercelRequest;
}

function sessionFrom(res: TestResponse): string {
  const cookie = res.headers["set-cookie"];
  const match = new RegExp(`^${ADMIN_SESSION_COOKIE.replace(/[-]/g, "\\-")}=([^;]+);`).exec(cookie ?? "");
  if (!match) throw new Error("no session cookie: " + cookie);
  return match[1];
}

function withCookie(token: string, extra: Record<string, string> = {}) {
  return { cookie: `other=1; ${ADMIN_SESSION_COOKIE}=${token}`, ...extra };
}

async function call(redis: Redis, req: VercelRequest): Promise<TestResponse> {
  const res = makeResponse();
  await handleAdminAuth(req, res, redis);
  return res;
}

describe("admin password login", () => {
  const original = process.env.ADMIN_STATS_TOKEN;
  beforeEach(() => {
    process.env.ADMIN_STATS_TOKEN = RECOVERY;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ADMIN_STATS_TOKEN;
    else process.env.ADMIN_STATS_TOKEN = original;
  });

  it("first login uses the recovery token, then a password can be set and used", async () => {
    const { redis, kv } = fakeRedis();

    const status = await call(redis, makeRequest("GET", undefined, {}));
    expect(status.body).toEqual({ authenticated: false, passwordSet: false });
    expect(status.headers["cache-control"]).toBe("private, no-store");

    const wrong = await call(redis, makeRequest("POST", { action: "login", credential: "nope" }));
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers["set-cookie"]).toBeUndefined();

    const first = await call(redis, makeRequest("POST", { action: "login", credential: RECOVERY }));
    expect(first.statusCode).toBe(200);
    expect(first.body).toEqual({ ok: true, passwordSet: false });
    const cookie = first.headers["set-cookie"];
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    const firstSession = sessionFrom(first);
    expect(await isAuthorizedAdminRequest(makeRequest("GET", undefined, withCookie(firstSession)), redis)).toBe(true);

    const short = await call(
      redis,
      makeRequest("POST", { action: "password", currentCredential: RECOVERY, newPassword: "short" }),
    );
    expect(short.statusCode).toBe(400);

    const set = await call(
      redis,
      makeRequest("POST", { action: "password", currentCredential: RECOVERY, newPassword: PASSWORD }),
    );
    expect(set.statusCode).toBe(200);
    const secondSession = sessionFrom(set);
    // パスワードを変えると、それまでのログインはすべて切れる
    expect(await isAuthorizedAdminRequest(makeRequest("GET", undefined, withCookie(firstSession)), redis)).toBe(false);
    expect(await isAuthorizedAdminRequest(makeRequest("GET", undefined, withCookie(secondSession)), redis)).toBe(true);

    const login = await call(redis, makeRequest("POST", { action: "login", credential: PASSWORD }));
    expect(login.statusCode).toBe(200);
    expect(login.body).toEqual({ ok: true, passwordSet: true });

    // Redis にはパスワードもセッションも生のまま置かない
    const stored = [...kv.keys(), ...kv.values()].join("\n");
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(secondSession);
    expect(stored).not.toContain(RECOVERY);
  });

  it("changing the password needs the current password or the recovery token", async () => {
    const { redis } = fakeRedis();
    await call(redis, makeRequest("POST", { action: "password", currentCredential: RECOVERY, newPassword: PASSWORD }));

    const denied = await call(
      redis,
      makeRequest("POST", { action: "password", currentCredential: "guess-guess-guess", newPassword: "another password!" }),
    );
    expect(denied.statusCode).toBe(401);

    const changed = await call(
      redis,
      makeRequest("POST", { action: "password", currentCredential: PASSWORD, newPassword: "another password!" }),
    );
    expect(changed.statusCode).toBe(200);
    expect((await call(redis, makeRequest("POST", { action: "login", credential: PASSWORD }))).statusCode).toBe(401);
    expect(
      (await call(redis, makeRequest("POST", { action: "login", credential: "another password!" }))).statusCode,
    ).toBe(200);
    // 忘れたときのために、復旧トークンではいつでも入れる
    expect((await call(redis, makeRequest("POST", { action: "login", credential: RECOVERY }))).statusCode).toBe(200);
  });

  it("logout ends the session and clears the cookie", async () => {
    const { redis } = fakeRedis();
    const login = await call(redis, makeRequest("POST", { action: "login", credential: RECOVERY }));
    const session = sessionFrom(login);
    const out = await call(redis, makeRequest("POST", { action: "logout" }, withCookie(session)));
    expect(out.statusCode).toBe(200);
    expect(out.headers["set-cookie"]).toContain("Max-Age=0");
    expect(await isAuthorizedAdminRequest(makeRequest("GET", undefined, withCookie(session)), redis)).toBe(false);
    const status = await call(redis, makeRequest("GET", undefined, withCookie(session)));
    expect(status.body.authenticated).toBe(false);
  });

  it("limits guessing per IP", async () => {
    const { redis } = fakeRedis();
    for (let i = 0; i < ADMIN_LOGIN_RATE_LIMIT; i += 1) {
      expect((await call(redis, makeRequest("POST", { action: "login", credential: "x" + i }))).statusCode).toBe(401);
    }
    const blocked = await call(redis, makeRequest("POST", { action: "login", credential: RECOVERY }));
    expect(blocked.statusCode).toBe(429);
    const otherIp = await call(
      redis,
      makeRequest("POST", { action: "login", credential: RECOVERY }, { "x-forwarded-for": "198.51.100.7" }),
    );
    expect(otherIp.statusCode).toBe(200);
  });

  it("rejects posts without the custom header or from another origin", async () => {
    const { redis } = fakeRedis();
    expect(isTrustedPost(makeRequest("POST", {}, { "x-tb-csrf": "" }))).toBe(false);
    expect(isTrustedPost(makeRequest("POST", {}, { origin: "https://evil.example" }))).toBe(false);
    const res = await call(
      redis,
      makeRequest("POST", { action: "login", credential: RECOVERY }, { origin: "https://evil.example" }),
    );
    expect(res.statusCode).toBe(403);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("never lets anyone in when ADMIN_STATS_TOKEN is unset and no password exists", async () => {
    delete process.env.ADMIN_STATS_TOKEN;
    const { redis } = fakeRedis();
    const res = await call(redis, makeRequest("POST", { action: "login", credential: "" }));
    expect(res.statusCode).toBe(400);
    const res2 = await call(redis, makeRequest("POST", { action: "login", credential: "undefined" }));
    expect(res2.statusCode).toBe(401);
    expect(await isAuthorizedAdminRequest(makeRequest("GET", undefined, withCookie("a".repeat(43))), redis)).toBe(false);
  });
});

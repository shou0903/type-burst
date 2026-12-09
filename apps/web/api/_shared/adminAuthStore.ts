import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import Redis from "ioredis";

/**
 * Storage and cryptographic primitives for the private admin dashboard.
 *
 * Only password hashes and SHA-256 hashes of session tokens are persisted.
 * Raw credentials and session tokens are returned to the caller only when a
 * browser needs them; they are never written to Redis or logged here.
 */

export const ADMIN_PASSWORD_KEY = "admin:auth:v1:password-hash";
export const ADMIN_SESSION_SET_KEY = "admin:auth:v1:sessions";
export const ADMIN_SESSION_KEY_PREFIX = "admin:auth:v1:session:";
export const ADMIN_LOGIN_RATE_KEY_PREFIX = "admin:auth:v1:login-rate:";
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60;
export const ADMIN_LOGIN_RATE_LIMIT = 10;
export const ADMIN_LOGIN_RATE_WINDOW_SECONDS = 15 * 60;
export const ADMIN_PASSWORD_HASH_VERSION = "scrypt";

const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const SCRYPT_MAX_MEM = 32 * 1024 * 1024;

const CREATE_SESSION_SCRIPT = `
  redis.call("SET", KEYS[1], "1", "EX", ARGV[2])
  redis.call("SADD", KEYS[2], ARGV[1])
  redis.call("EXPIRE", KEYS[2], ARGV[2])
  return 1
`;

const DELETE_SESSION_SCRIPT = `
  redis.call("DEL", ARGV[2] .. ARGV[1])
  redis.call("SREM", KEYS[1], ARGV[1])
  return 1
`;

const INVALIDATE_SESSIONS_SCRIPT = `
  local members = redis.call("SMEMBERS", KEYS[1])
  for _, tokenHash in ipairs(members) do
    redis.call("DEL", ARGV[1] .. tokenHash)
  end
  redis.call("DEL", KEYS[1])
  return #members
`;

const CHANGE_PASSWORD_SCRIPT = `
  local members = redis.call("SMEMBERS", KEYS[2])
  for _, tokenHash in ipairs(members) do
    redis.call("DEL", ARGV[3] .. tokenHash)
  end
  redis.call("DEL", KEYS[2])
  redis.call("SET", KEYS[1], ARGV[1])
  redis.call("SET", KEYS[3], "1", "EX", ARGV[2])
  redis.call("SADD", KEYS[2], ARGV[4])
  redis.call("EXPIRE", KEYS[2], ARGV[2])
  return 1
`;

const RATE_LIMIT_SCRIPT = `
  local count = redis.call("INCR", KEYS[1])
  if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
  return count
`;

export function adminSessionKey(tokenHash: string): string {
  return `${ADMIN_SESSION_KEY_PREFIX}${tokenHash}`;
}

export function hashAdminSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function loginRateLimitKey(ip: string): string {
  // Hashing also keeps forwarded IP values (which can contain PII) out of
  // Redis key listings and prevents delimiters from changing key structure.
  return `${ADMIN_LOGIN_RATE_KEY_PREFIX}${createHash("sha256").update(ip, "utf8").digest("hex")}`;
}

function deriveScrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_KEY_LENGTH,
      {
        N: SCRYPT_COST,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELIZATION,
        maxmem: SCRYPT_MAX_MEM,
      },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(derivedKey);
      },
    );
  });
}

/** Produce a self-contained, versioned scrypt hash for a password. */
export async function hashAdminPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derivedKey = await deriveScrypt(password, salt);
  return [
    ADMIN_PASSWORD_HASH_VERSION,
    String(SCRYPT_COST),
    String(SCRYPT_BLOCK_SIZE),
    String(SCRYPT_PARALLELIZATION),
    salt.toString("base64url"),
    derivedKey.toString("base64url"),
  ].join("$");
}

function parsePasswordHash(value: string): {
  salt: Buffer;
  digest: Buffer;
  cost: number;
  blockSize: number;
  parallelization: number;
} | null {
  const parts = value.split("$");
  if (parts.length !== 6 || parts[0] !== ADMIN_PASSWORD_HASH_VERSION) return null;
  const cost = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallelization = Number(parts[3]);
  if (
    !Number.isSafeInteger(cost) ||
    !Number.isSafeInteger(blockSize) ||
    !Number.isSafeInteger(parallelization) ||
    cost < 1_024 ||
    blockSize < 1 ||
    parallelization < 1 ||
    !parts[4] ||
    !parts[5]
  ) return null;
  try {
    const salt = Buffer.from(parts[4], "base64url");
    const digest = Buffer.from(parts[5], "base64url");
    if (salt.length < 8 || salt.length > 64 || digest.length !== SCRYPT_KEY_LENGTH) return null;
    return { salt, digest, cost, blockSize, parallelization };
  } catch {
    return null;
  }
}

/** Verify an encoded scrypt password hash without throwing on corrupt data. */
export async function verifyAdminPassword(password: string, encodedHash: string | null | undefined): Promise<boolean> {
  if (!encodedHash) return false;
  const parsed = parsePasswordHash(encodedHash);
  if (!parsed) return false;
  try {
    const digest = await deriveScryptWithParameters(password, parsed.salt, parsed.cost, parsed.blockSize, parsed.parallelization);
    return digest.length === parsed.digest.length && timingSafeEqual(digest, parsed.digest);
  } catch {
    return false;
  }
}

function deriveScryptWithParameters(
  password: string,
  salt: Buffer,
  cost: number,
  blockSize: number,
  parallelization: number,
): Promise<Buffer> {
  // Keep the parser bounded even if an operator accidentally stores a bad
  // value. The known parameters are the only values currently generated.
  if (cost > 2 ** 18 || blockSize > 32 || parallelization > 8) return Promise.reject(new Error("Unsupported scrypt parameters"));
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_KEY_LENGTH,
      { N: cost, r: blockSize, p: parallelization, maxmem: SCRYPT_MAX_MEM },
      (error, derivedKey) => (error ? reject(error) : resolve(derivedKey)),
    );
  });
}

export async function readAdminPasswordHash(redis: Redis): Promise<string | null> {
  return redis.get(ADMIN_PASSWORD_KEY);
}

export async function writeAdminPasswordHash(redis: Redis, encodedHash: string): Promise<void> {
  await redis.set(ADMIN_PASSWORD_KEY, encodedHash);
}

/** Increment the per-IP login counter atomically, setting its TTL once. */
export async function incrementAdminLoginAttempts(redis: Redis, ip: string): Promise<number> {
  const value = await redis.eval(
    RATE_LIMIT_SCRIPT,
    1,
    loginRateLimitKey(ip),
    String(ADMIN_LOGIN_RATE_WINDOW_SECONDS),
  );
  return Number(value);
}

/** Create a fresh opaque session and atomically register only its hash. */
export async function createAdminSession(redis: Redis): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashAdminSessionToken(token);
  await redis.eval(
    CREATE_SESSION_SCRIPT,
    2,
    adminSessionKey(tokenHash),
    ADMIN_SESSION_SET_KEY,
    tokenHash,
    String(ADMIN_SESSION_TTL_SECONDS),
  );
  return token;
}

export async function isAdminSessionValid(redis: Redis, token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token)) return false;
  const value = await redis.get(adminSessionKey(hashAdminSessionToken(token)));
  return value !== null;
}

export async function deleteAdminSession(redis: Redis, token: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token)) return;
  const tokenHash = hashAdminSessionToken(token);
  await redis.eval(
    DELETE_SESSION_SCRIPT,
    1,
    ADMIN_SESSION_SET_KEY,
    tokenHash,
    ADMIN_SESSION_KEY_PREFIX,
  );
}

export async function invalidateAllAdminSessions(redis: Redis): Promise<void> {
  await redis.eval(INVALIDATE_SESSIONS_SCRIPT, 1, ADMIN_SESSION_SET_KEY, ADMIN_SESSION_KEY_PREFIX);
}

/**
 * Change the password, revoke every previous session, and issue the new
 * session in one Redis script. This avoids a concurrent login surviving a
 * password rotation between separate DEL/SET calls.
 */
export async function changeAdminPasswordAndCreateSession(redis: Redis, encodedHash: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashAdminSessionToken(token);
  await redis.eval(
    CHANGE_PASSWORD_SCRIPT,
    3,
    ADMIN_PASSWORD_KEY,
    ADMIN_SESSION_SET_KEY,
    adminSessionKey(tokenHash),
    encodedHash,
    String(ADMIN_SESSION_TTL_SECONDS),
    ADMIN_SESSION_KEY_PREFIX,
    tokenHash,
  );
  return token;
}


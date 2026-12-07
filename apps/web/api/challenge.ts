import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomBytes } from "node:crypto";
import type Redis from "ioredis";
import { getClientIp, getRedis } from "./_shared/shareStore.js";
import {
  CHALLENGE_NICKNAME_MAX,
  CHALLENGE_TTL_DAYS,
  isChallengeDifficulty,
  isChallengeId,
  isChallengeSeed,
  type ChallengeDifficulty,
} from "../challengeContract.js";

/**
 * 勝負リンク(D-123)。
 *
 * 通常サバイバルの1プレイの盤面(Seed)と難易度を保存し、リンクを開いた人が
 * 同じ盤面で遊んで、そのリンクの中だけの順位を競えるようにする。
 *
 * - 世界ランキングとは別。同じ盤面を何度も練習できるため、世界ランキングには入れない。
 * - 学校など同じIPから大勢が使う前提で、IP単位の制限は回数の上限として緩めにかける。
 * - 匿名プレイヤーIDは保存のキーにだけ使い、レスポンスには含めない。
 */

const ID_ALPHABET = "23456789abcdefghijkmnpqrstuvwxyz";
const ID_LENGTH = 10;
const TTL_SECONDS = CHALLENGE_TTL_DAYS * 24 * 60 * 60;
const PLAYER_PATTERN = /^[A-Za-z0-9-]{8,80}$/;
const RULESET_PATTERN = /^survival-v\d{1,3}$/;
const MAX_SCORE = 2_000_000;
const MAX_CHAIN = 60;
const MAX_SURVIVED_MS = 6 * 60 * 60 * 1000;
const MAX_KPM = 1_500;
const PUBLIC_ROWS = 50;
/** 作成は10分に30件まで(1クラス分の共有が同時に起きても通る量) */
const CREATE_LIMIT = 30;
const CREATE_WINDOW_SEC = 10 * 60;
/** 送信は1分に120件まで */
const SUBMIT_LIMIT = 120;
const SUBMIT_WINDOW_SEC = 60;

export interface ChallengeRecord {
  id: string;
  seed: string;
  difficulty: ChallengeDifficulty;
  ruleset: string;
  creatorNickname: string;
  targetScore: number;
  createdAt: string;
  expiresAt: string;
}

export interface ChallengeEntry {
  rank: number;
  nickname: string;
  score: number;
  maxChain: number;
  kpm: number;
  accuracy: number;
}

export interface ChallengeViewer {
  rank: number;
  total: number;
  score: number;
  scoreToNext: number | null;
}

export interface ChallengeResponse {
  challenge: ChallengeRecord;
  entries: ChallengeEntry[];
  total: number;
  viewer: ChallengeViewer | null;
}

interface ScorePayload {
  score: number;
  maxChain: number;
  kpm: number;
  accuracy: number;
  survivedMs: number;
}

export const challengeKey = (id: string): string => `challenge:v1:${id}`;
export const challengeBoardKey = (id: string): string => `challenge-board:v1:${id}`;
export const challengeEntryKey = (id: string, playerId: string): string =>
  `challenge-entry:v1:${id}:${playerId}`;

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (req.method === "GET") {
      await handleGet(req, res);
      return;
    }
    if (req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.action === "create") {
        await handleCreate(req, body, res);
        return;
      }
      if (body.action === "submit") {
        await handleSubmit(req, body, res);
        return;
      }
      res.status(400).json({ error: "Unknown action" });
      return;
    }
    res.setHeader("Allow", "GET, POST");
    res.status(405).json({ error: "Method not allowed" });
  } catch {
    res.status(500).json({ error: "Challenge unavailable" });
  }
}

async function handleGet(req: VercelRequest, res: VercelResponse): Promise<void> {
  const id = single(req.query.id);
  if (!isChallengeId(id)) {
    res.status(400).json({ error: "Invalid challenge" });
    return;
  }
  const playerId = sanitizePlayerId(single(req.query.playerId));
  const payload = await readChallenge(getRedis(), id, playerId);
  if (!payload) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.status(200).json(payload);
}

async function handleCreate(
  req: VercelRequest,
  body: Record<string, unknown>,
  res: VercelResponse,
): Promise<void> {
  const seed = body.seed;
  const difficulty = body.difficulty;
  const ruleset = typeof body.ruleset === "string" && RULESET_PATTERN.test(body.ruleset) ? body.ruleset : null;
  const playerId = sanitizePlayerId(body.playerId);
  const nickname = sanitizeNickname(body.nickname);
  const scores = parseScores(body);
  if (!isChallengeSeed(seed) || !isChallengeDifficulty(difficulty) || !ruleset || !playerId || !scores) {
    res.status(400).json({ error: "Invalid challenge" });
    return;
  }

  const redis = getRedis();
  if (!(await withinLimit(redis, `ratelimit:challenge-create:${getClientIp(req)}`, CREATE_LIMIT, CREATE_WINDOW_SEC))) {
    res.status(429).json({ error: "Too many requests" });
    return;
  }

  const now = Date.now();
  const id = generateId();
  const record: ChallengeRecord = {
    id,
    seed,
    difficulty,
    ruleset,
    creatorNickname: nickname ?? "",
    targetScore: scores.score,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + TTL_SECONDS * 1000).toISOString(),
  };
  const pipeline = redis.pipeline();
  pipeline.hset(challengeKey(id), { ...record, targetScore: String(record.targetScore) });
  pipeline.expire(challengeKey(id), TTL_SECONDS);
  pipeline.incr("stats:challenges:total");
  await pipeline.exec();

  // 作った人の記録を、そのリンクの最初の記録として載せる(名前があるときだけ順位表に出る)。
  if (nickname) {
    await upsertBest(redis, id, playerId, nickname, scores);
  }
  res.status(200).json({ id });
}

async function handleSubmit(
  req: VercelRequest,
  body: Record<string, unknown>,
  res: VercelResponse,
): Promise<void> {
  const id = body.id;
  const playerId = sanitizePlayerId(body.playerId);
  const nickname = sanitizeNickname(body.nickname);
  const scores = parseScores(body);
  if (!isChallengeId(id) || !playerId || !nickname || !scores || scores.score <= 0) {
    res.status(400).json({ error: "Invalid submission" });
    return;
  }
  const redis = getRedis();
  if (!(await withinLimit(redis, `ratelimit:challenge-submit:${getClientIp(req)}`, SUBMIT_LIMIT, SUBMIT_WINDOW_SEC))) {
    res.status(429).json({ error: "Too many requests" });
    return;
  }
  if (!(await redis.exists(challengeKey(id)))) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }
  await upsertBest(redis, id, playerId, nickname, scores);
  const payload = await readChallenge(redis, id, playerId);
  if (!payload) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }
  res.status(200).json(payload);
}

/**
 * 自己ベストだけを残す。順位表と詳細は1回のLua実行で更新し、
 * 遅れて届いた低い記録が高い記録の詳細を上書きしないようにする。
 * 期限は勝負リンク本体と同じ時刻にそろえる。
 */
async function upsertBest(
  redis: Redis,
  id: string,
  playerId: string,
  nickname: string,
  scores: ScorePayload,
): Promise<void> {
  await redis.eval(
    `
      local ttl = redis.call("TTL", KEYS[3])
      if ttl <= 0 then return -1 end
      local previous = redis.call("ZSCORE", KEYS[1], ARGV[1])
      if not previous or tonumber(ARGV[2]) > tonumber(previous) then
        redis.call("ZADD", KEYS[1], ARGV[2], ARGV[1])
        redis.call("HSET", KEYS[2],
          "nickname", ARGV[3],
          "score", ARGV[2],
          "maxChain", ARGV[4],
          "kpm", ARGV[5],
          "accuracy", ARGV[6],
          "survivedMs", ARGV[7])
      else
        redis.call("HSET", KEYS[2], "nickname", ARGV[3])
      end
      redis.call("EXPIRE", KEYS[1], ttl)
      redis.call("EXPIRE", KEYS[2], ttl)
      return 1
    `,
    3,
    challengeBoardKey(id),
    challengeEntryKey(id, playerId),
    challengeKey(id),
    playerId,
    String(scores.score),
    nickname,
    String(scores.maxChain),
    String(scores.kpm),
    String(scores.accuracy),
    String(scores.survivedMs),
  );
}

async function readChallenge(
  redis: Redis,
  id: string,
  viewerId: string | null,
): Promise<ChallengeResponse | null> {
  const raw = await redis.eval(
    `
      local function hash_object(key_name)
        local values = redis.call("HGETALL", key_name)
        local object = {}
        for i = 1, #values, 2 do
          object[values[i]] = values[i + 1]
        end
        return object
      end

      local meta = hash_object(KEYS[1])
      if next(meta) == nil then return "" end

      local ids = redis.call("ZREVRANGE", KEYS[2], 0, tonumber(ARGV[3]) - 1)
      local entries = {}
      for index, member in ipairs(ids) do
        local h = hash_object(ARGV[1] .. member)
        if next(h) ~= nil then
          entries[#entries + 1] = {
            rank = index,
            nickname = h["nickname"] or "",
            score = tonumber(h["score"]) or 0,
            maxChain = tonumber(h["maxChain"]) or 0,
            kpm = tonumber(h["kpm"]) or 0,
            accuracy = tonumber(h["accuracy"]) or 0
          }
        end
      end

      local total = redis.call("ZCARD", KEYS[2])
      local viewer = cjson.null
      if ARGV[2] ~= "" then
        local rank_index = redis.call("ZREVRANK", KEYS[2], ARGV[2])
        if rank_index then
          local score = tonumber(redis.call("ZSCORE", KEYS[2], ARGV[2])) or 0
          local gap = cjson.null
          if rank_index > 0 then
            local next_row = redis.call("ZREVRANGE", KEYS[2], rank_index - 1, rank_index - 1, "WITHSCORES")
            if #next_row >= 2 then gap = math.max(1, tonumber(next_row[2]) - score + 1) end
          end
          viewer = { rank = rank_index + 1, total = total, score = score, scoreToNext = gap }
        end
      end

      local entries_json = cjson.encode(entries)
      if #entries == 0 then entries_json = "[]" end
      return '{"meta":' .. cjson.encode(meta) .. ',"entries":' .. entries_json ..
        ',"total":' .. tostring(total) .. ',"viewer":' .. cjson.encode(viewer) .. '}'
    `,
    2,
    challengeKey(id),
    challengeBoardKey(id),
    `challenge-entry:v1:${id}:`,
    viewerId ?? "",
    String(PUBLIC_ROWS),
  );
  if (typeof raw !== "string" || raw === "") return null;
  const parsed = JSON.parse(raw) as {
    meta: Record<string, string>;
    entries: ChallengeEntry[];
    total: number;
    viewer: ChallengeViewer | null;
  };
  const challenge = toRecord(id, parsed.meta);
  if (!challenge) return null;
  return { challenge, entries: parsed.entries, total: parsed.total, viewer: parsed.viewer };
}

export function toRecord(id: string, meta: Record<string, string>): ChallengeRecord | null {
  if (!isChallengeSeed(meta.seed) || !isChallengeDifficulty(meta.difficulty)) return null;
  const targetScore = Number(meta.targetScore);
  return {
    id,
    seed: meta.seed,
    difficulty: meta.difficulty,
    ruleset: meta.ruleset ?? "",
    creatorNickname: meta.creatorNickname ?? "",
    targetScore: Number.isFinite(targetScore) ? Math.max(0, Math.floor(targetScore)) : 0,
    createdAt: meta.createdAt ?? "",
    expiresAt: meta.expiresAt ?? "",
  };
}

export function parseScores(body: Record<string, unknown>): ScorePayload | null {
  const score = Number(body.score);
  const maxChain = Number(body.maxChain);
  const kpm = Number(body.kpm);
  const accuracy = Number(body.accuracy);
  const survivedMs = Number(body.survivedMs);
  if (!Number.isFinite(score) || score < 0 || score > MAX_SCORE) return null;
  if (!Number.isFinite(maxChain) || maxChain < 0 || maxChain > MAX_CHAIN) return null;
  if (!Number.isFinite(kpm) || kpm < 0 || kpm > MAX_KPM) return null;
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 1) return null;
  if (!Number.isFinite(survivedMs) || survivedMs < 0 || survivedMs > MAX_SURVIVED_MS) return null;
  return {
    score: Math.floor(score),
    maxChain: Math.floor(maxChain),
    kpm: Math.round(kpm),
    accuracy: Math.round(accuracy * 10_000) / 10_000,
    survivedMs: Math.floor(survivedMs),
  };
}

async function withinLimit(redis: Redis, key: string, limit: number, windowSec: number): Promise<boolean> {
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, windowSec);
  return count <= limit;
}

function generateId(): string {
  const bytes = randomBytes(ID_LENGTH);
  let id = "";
  for (let i = 0; i < ID_LENGTH; i += 1) {
    id += ID_ALPHABET[bytes[i]! % ID_ALPHABET.length];
  }
  return id;
}

function sanitizeNickname(input: unknown): string | null {
  if (typeof input !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const value = input.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, CHALLENGE_NICKNAME_MAX);
  return value || null;
}

function sanitizePlayerId(input: unknown): string | null {
  return typeof input === "string" && PLAYER_PATTERN.test(input) ? input : null;
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

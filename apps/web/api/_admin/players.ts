import { createHash } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import Redis from "ioredis";
import { isAuthorizedAdminRequest } from "../_shared/adminAuth.js";

/**
 * 運営者だけが見るプレイヤー別インサイト(D-130)。
 *
 * 新しく記録を集めるのではなく、引き継ぎ用にサーバーへ保存済みのプレイ記録
 * (`player-snapshot:v1:<playerId>`、最後の保存から1年)を読んで並べる。
 * - 匿名プレイヤーIDそのものは返さない。画面では一方向ハッシュの短い札(P-xxxxxxxx)で区別する。
 * - 設定で「匿名の利用状況を送信する」をオフにした人は、件数だけ数えて一覧には出さない。
 * - 端末に残る直近の結果は最大60件なので、よく遊ぶ人の古いプレイは含まれない。
 */

const SNAPSHOT_PREFIX = "player-snapshot:v1:";
export const INSIGHTS_OPTOUT_PREFIX = "player-insights-optout:v1:";
const SNAPSHOT_RETENTION_SECONDS = 365 * 24 * 60 * 60;
const MAX_PLAYERS = 3000;
const TIMELINE_DAYS = 30;
const TIMELINE_LIMIT = 1500;
const PLAYER_RECENT_LIMIT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const PLAYER_ID_PATTERN = /^[A-Za-z0-9-]{8,80}$/;

export interface SnapshotRow {
  playerId: string;
  raw: string | null;
  ttlSeconds: number;
  optedOut: boolean;
}

export interface InsightPlay {
  playedAt: string;
  mode: string;
  difficulty: string;
  score: number;
  kpm: number;
  accuracy: number;
  survivedMs: number;
  maxChain: number;
}

export interface InsightPlayer {
  label: string;
  nickname: string | null;
  totalGames: number;
  totalPlaytimeMs: number;
  bestScore: number;
  bestKpm: number;
  bestAccuracy: number;
  currentStreak: number;
  bestStreak: number;
  duelWins: number;
  duelLosses: number;
  firstPlayedAt: string | null;
  firstPlayIsKnown: boolean;
  lastPlayedAt: string | null;
  lastSavedAt: string | null;
  plays7d: number;
  plays30d: number;
  activeDays30d: number;
  favoriteMode: string | null;
  recent: InsightPlay[];
}

export interface PlayerInsights {
  generatedAt: string;
  summary: {
    players: number;
    active1d: number;
    active7d: number;
    active30d: number;
    plays30d: number;
    newPlayers30d: number;
    optedOut: number;
    truncated: boolean;
  };
  daily: Array<{ day: string; players: number; plays: number; newPlayers: number }>;
  hours: number[];
  players: InsightPlayer[];
  timeline: Array<InsightPlay & { label: string; nickname: string | null }>;
}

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
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  let redis: Redis;
  try {
    redis = getRedis();
  } catch {
    res.status(500).json({ error: "Player insights unavailable" });
    return;
  }
  if (!(await isAuthorizedAdminRequest(req, redis))) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const { rows, truncated } = await readSnapshotRows(redis);
    res.status(200).json(buildPlayerInsights(rows, Date.now(), truncated));
  } catch {
    res.status(500).json({ error: "Player insights unavailable" });
  }
}

/** 保存済みスナップショットを列挙する。KEYSは使わずSCANで少しずつ読む。 */
async function readSnapshotRows(redis: Redis): Promise<{ rows: SnapshotRow[]; truncated: boolean }> {
  const ids: string[] = [];
  let cursor = "0";
  let truncated = false;
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", `${SNAPSHOT_PREFIX}*`, "COUNT", 500);
    cursor = next;
    for (const key of keys) {
      const playerId = key.slice(SNAPSHOT_PREFIX.length);
      if (PLAYER_ID_PATTERN.test(playerId)) ids.push(playerId);
    }
    if (ids.length >= MAX_PLAYERS) {
      truncated = cursor !== "0" || ids.length > MAX_PLAYERS;
      break;
    }
  } while (cursor !== "0");

  const unique = [...new Set(ids)].slice(0, MAX_PLAYERS);
  const rows: SnapshotRow[] = [];
  for (let start = 0; start < unique.length; start += 200) {
    const chunk = unique.slice(start, start + 200);
    const pipeline = redis.pipeline();
    for (const playerId of chunk) {
      pipeline.get(`${SNAPSHOT_PREFIX}${playerId}`);
      pipeline.ttl(`${SNAPSHOT_PREFIX}${playerId}`);
      pipeline.exists(`${INSIGHTS_OPTOUT_PREFIX}${playerId}`);
    }
    const results = (await pipeline.exec()) ?? [];
    chunk.forEach((playerId, index) => {
      const raw = results[index * 3]?.[1];
      const ttl = Number(results[index * 3 + 1]?.[1]);
      const optOut = Number(results[index * 3 + 2]?.[1]);
      rows.push({
        playerId,
        raw: typeof raw === "string" ? raw : null,
        ttlSeconds: Number.isFinite(ttl) ? ttl : -1,
        optedOut: optOut === 1,
      });
    });
  }
  return { rows, truncated };
}

/** 画面用の札。元のIDに戻せない短いハッシュにする。 */
export function playerLabel(playerId: string): string {
  return `P-${createHash("sha256").update(`insights:${playerId}`, "utf8").digest("hex").slice(0, 8)}`;
}

export function jstDay(ms: number): string {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function jstHour(ms: number): number {
  return new Date(ms + 9 * 60 * 60 * 1000).getUTCHours();
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function parsePlays(results: unknown): InsightPlay[] {
  if (!Array.isArray(results)) return [];
  const plays: InsightPlay[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.playedAt !== "string" || !Number.isFinite(Date.parse(r.playedAt))) continue;
    plays.push({
      playedAt: new Date(Date.parse(r.playedAt)).toISOString(),
      mode: r.mode === "daily" ? "daily" : "survival",
      difficulty: typeof r.difficulty === "string" ? r.difficulty.slice(0, 12) : "normal",
      score: Math.floor(num(r.score)),
      kpm: Math.round(num(r.kpm)),
      accuracy: Math.min(1, num(r.accuracy)),
      survivedMs: Math.floor(num(r.survivedMs)),
      maxChain: Math.floor(num(r.maxChain)),
    });
  }
  return plays.sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
}

export function buildPlayerInsights(rows: SnapshotRow[], nowMs: number, truncated = false): PlayerInsights {
  const players: InsightPlayer[] = [];
  const timeline: PlayerInsights["timeline"] = [];
  const dayStats = new Map<string, { players: Set<string>; plays: number; newPlayers: number }>();
  const hours = Array.from({ length: 24 }, () => 0);
  const days: string[] = [];
  for (let offset = TIMELINE_DAYS - 1; offset >= 0; offset -= 1) {
    const day = jstDay(nowMs - offset * DAY_MS);
    days.push(day);
    dayStats.set(day, { players: new Set(), plays: 0, newPlayers: 0 });
  }
  const since30 = nowMs - TIMELINE_DAYS * DAY_MS;
  const since7 = nowMs - 7 * DAY_MS;
  const since1 = nowMs - DAY_MS;
  let optedOut = 0;

  for (const row of rows) {
    if (row.optedOut) {
      optedOut += 1;
      continue;
    }
    if (!row.raw) continue;
    let snapshot: Record<string, unknown>;
    try {
      const parsed = JSON.parse(row.raw) as unknown;
      if (!parsed || typeof parsed !== "object") continue;
      snapshot = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const label = playerLabel(row.playerId);
    const nickname = typeof snapshot.nickname === "string" && snapshot.nickname.trim() ? snapshot.nickname.trim().slice(0, 12) : null;
    const progress = (snapshot.progress ?? {}) as Record<string, unknown>;
    const daily = (snapshot.dailyProgress ?? {}) as Record<string, unknown>;
    const duel = (snapshot.duelRecord ?? {}) as Record<string, { wins?: unknown; losses?: unknown }>;
    const plays = parsePlays(snapshot.results);
    const totalGames = Math.floor(num(progress.totalGames));

    let duelWins = 0;
    let duelLosses = 0;
    for (const record of Object.values(duel)) {
      if (!record || typeof record !== "object") continue;
      duelWins += Math.floor(num(record.wins));
      duelLosses += Math.floor(num(record.losses));
    }

    const activeDays = new Set<string>();
    const modeCounts = new Map<string, number>();
    let plays7d = 0;
    let plays30d = 0;
    for (const play of plays) {
      const at = Date.parse(play.playedAt);
      if (at < since30 || at > nowMs + DAY_MS) continue;
      plays30d += 1;
      if (at >= since7) plays7d += 1;
      const day = jstDay(at);
      activeDays.add(day);
      const stat = dayStats.get(day);
      if (stat) {
        stat.plays += 1;
        stat.players.add(label);
      }
      hours[jstHour(at)] = (hours[jstHour(at)] ?? 0) + 1;
      const modeKey = play.mode === "daily" ? "daily" : `survival:${play.difficulty}`;
      modeCounts.set(modeKey, (modeCounts.get(modeKey) ?? 0) + 1);
      timeline.push({ ...play, label, nickname });
    }

    const oldest = plays.at(-1) ?? null;
    // 端末の結果履歴(最大60件)に全プレイが残っているときだけ、最初のプレイ日と言える。
    const firstPlayIsKnown = oldest !== null && totalGames > 0 && totalGames <= plays.length;
    if (firstPlayIsKnown && oldest) {
      const stat = dayStats.get(jstDay(Date.parse(oldest.playedAt)));
      if (stat) stat.newPlayers += 1;
    }
    const lastSavedMs = row.ttlSeconds > 0 ? nowMs - (SNAPSHOT_RETENTION_SECONDS - row.ttlSeconds) * 1000 : null;
    const favoriteMode = [...modeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    players.push({
      label,
      nickname,
      totalGames,
      totalPlaytimeMs: Math.floor(num(progress.totalPlaytimeMs)),
      bestScore: Math.floor(num(progress.bestScore)),
      bestKpm: Math.round(num(progress.bestKpm)),
      bestAccuracy: Math.min(1, num(progress.bestAccuracy)),
      currentStreak: Math.floor(num(daily.currentStreak)),
      bestStreak: Math.floor(num(daily.bestStreak)),
      duelWins,
      duelLosses,
      firstPlayedAt: oldest?.playedAt ?? null,
      firstPlayIsKnown,
      lastPlayedAt: plays[0]?.playedAt ?? null,
      lastSavedAt: lastSavedMs === null ? null : new Date(lastSavedMs).toISOString(),
      plays7d,
      plays30d,
      activeDays30d: activeDays.size,
      favoriteMode,
      recent: plays.slice(0, PLAYER_RECENT_LIMIT),
    });
  }

  const lastActivity = (player: InsightPlayer): number =>
    Math.max(player.lastPlayedAt ? Date.parse(player.lastPlayedAt) : 0, player.lastSavedAt ? Date.parse(player.lastSavedAt) : 0);
  players.sort((a, b) => lastActivity(b) - lastActivity(a));
  timeline.sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    summary: {
      players: players.length,
      active1d: players.filter((p) => p.lastPlayedAt && Date.parse(p.lastPlayedAt) >= since1).length,
      active7d: players.filter((p) => p.lastPlayedAt && Date.parse(p.lastPlayedAt) >= since7).length,
      active30d: players.filter((p) => p.plays30d > 0).length,
      plays30d: timeline.length,
      newPlayers30d: days.reduce((sum, day) => sum + (dayStats.get(day)?.newPlayers ?? 0), 0),
      optedOut,
      truncated,
    },
    daily: days.map((day) => {
      const stat = dayStats.get(day)!;
      return { day, players: stat.players.size, plays: stat.plays, newPlayers: stat.newPlayers };
    }),
    hours,
    players,
    timeline: timeline.slice(0, TIMELINE_LIMIT),
  };
}


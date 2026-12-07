import type { SurvivalSummary } from "@type-burst/game-core";
import { loadPlayerId } from "./playerId";
import { SURVIVAL_RULESET } from "./storage";
import {
  isChallengeDifficulty,
  isChallengeId,
  isChallengeSeed,
  type ChallengeDifficulty,
} from "../challengeContract";

/**
 * 勝負リンク(D-123)のブラウザ側。
 * 盤面(Seed)・難易度・目標スコアを受け取り、同じ盤面のサバイバルを始める。
 */

const REQUEST_TIMEOUT_MS = 8_000;

/** ゲームと結果画面に渡す、勝負リンクの要点 */
export interface ChallengeRef {
  id: string;
  seed: string;
  difficulty: ChallengeDifficulty;
  creatorNickname: string;
  targetScore: number;
}

export interface ChallengeBoardEntry {
  rank: number;
  nickname: string;
  score: number;
  maxChain: number;
  kpm: number;
  accuracy: number;
}

export interface ChallengeBoard {
  challenge: ChallengeRef & { createdAt: string; expiresAt: string };
  entries: ChallengeBoardEntry[];
  total: number;
  viewer: { rank: number; total: number; score: number; scoreToNext: number | null } | null;
}

export class ChallengeNotFoundError extends Error {
  constructor() {
    super("challenge not found");
  }
}

export async function fetchChallenge(id: string): Promise<ChallengeBoard> {
  const response = await fetchWithTimeout(
    `/api/challenge?id=${encodeURIComponent(id)}&playerId=${encodeURIComponent(loadPlayerId())}`,
  );
  if (response.status === 404) throw new ChallengeNotFoundError();
  if (!response.ok) throw new Error(`challenge: ${response.status}`);
  return parseBoard(await response.json());
}

/** 通常サバイバルの結果から勝負リンクを作る。作った人の記録が最初の目標になる */
export async function createChallenge(
  summary: SurvivalSummary,
  nickname: string | null,
): Promise<string> {
  const response = await fetchWithTimeout("/api/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "create",
      seed: summary.seed,
      difficulty: summary.difficulty,
      ruleset: SURVIVAL_RULESET,
      playerId: loadPlayerId(),
      nickname,
      ...scoresOf(summary),
    }),
  });
  if (!response.ok) throw new Error(`challenge create: ${response.status}`);
  const data = (await response.json()) as { id?: unknown };
  if (!isChallengeId(data.id)) throw new Error("challenge create: malformed");
  return data.id;
}

export async function submitChallengeScore(
  id: string,
  nickname: string,
  summary: SurvivalSummary,
): Promise<ChallengeBoard> {
  const response = await fetchWithTimeout("/api/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "submit",
      id,
      playerId: loadPlayerId(),
      nickname,
      ...scoresOf(summary),
    }),
  });
  if (response.status === 404) throw new ChallengeNotFoundError();
  if (!response.ok) throw new Error(`challenge submit: ${response.status}`);
  return parseBoard(await response.json());
}

/** 勝負リンクとして遊べる結果か。0点や盤面の種が想定外の形なら作らない */
export function canCreateChallenge(summary: SurvivalSummary): boolean {
  return summary.score > 0 && isChallengeSeed(summary.seed) && isChallengeDifficulty(summary.difficulty);
}

function scoresOf(summary: SurvivalSummary): Record<string, number> {
  return {
    score: summary.score,
    maxChain: summary.maxChain,
    kpm: summary.kpm,
    accuracy: summary.accuracy,
    survivedMs: summary.survivedMs,
  };
}

export function parseBoard(value: unknown): ChallengeBoard {
  const data = (value ?? {}) as Omit<Partial<ChallengeBoard>, "challenge"> & {
    challenge?: Record<string, unknown>;
  };
  const raw: Record<string, unknown> = data.challenge ?? {};
  if (!isChallengeId(raw.id) || !isChallengeSeed(raw.seed) || !isChallengeDifficulty(raw.difficulty)) {
    throw new Error("challenge: malformed");
  }
  return {
    challenge: {
      id: raw.id,
      seed: raw.seed,
      difficulty: raw.difficulty,
      creatorNickname: typeof raw.creatorNickname === "string" ? raw.creatorNickname : "",
      targetScore: typeof raw.targetScore === "number" ? raw.targetScore : 0,
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
      expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : "",
    },
    entries: Array.isArray(data.entries) ? data.entries : [],
    total: typeof data.total === "number" ? data.total : 0,
    viewer: data.viewer ?? null,
  };
}

export function toChallengeRef(board: ChallengeBoard): ChallengeRef {
  const { id, seed, difficulty, creatorNickname, targetScore } = board.challenge;
  return { id, seed, difficulty, creatorNickname, targetScore };
}

/** 画面に出す相手の呼び名。名前なしで作られたリンクは「友だち」とする */
export function challengerName(ref: Pick<ChallengeRef, "creatorNickname">): string {
  return ref.creatorNickname ? `${ref.creatorNickname}さん` : "友だち";
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

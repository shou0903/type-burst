import type { VercelRequest, VercelResponse } from "@vercel/node";
import authHandler from "../_admin/auth.js";
import playersHandler from "../_admin/players.js";
import statsHandler from "../_admin/stats.js";

/**
 * 管理画面のAPIを1本の関数にまとめた入口(D-133)。
 *
 * Vercel Hobby の関数は12本までなので、運営者しか使わない3本(ログイン・全体の統計・プレイヤー別)を
 * ここで振り分ける。URL は従来どおり /api/admin/auth・/api/admin/stats・/api/admin/players。
 * 中身は `api/_admin/`(`_` 始まりは関数として公開されない)に置いている。
 */

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void> | void;

export const ADMIN_ENDPOINTS: Record<string, Handler> = {
  auth: authHandler,
  stats: statsHandler,
  players: playersHandler,
};

export function adminEndpointName(req: VercelRequest): string | null {
  const fromQuery = req.query?.endpoint;
  const queryName = Array.isArray(fromQuery) ? fromQuery[0] : fromQuery;
  let pathName: string | undefined;
  try {
    pathName = new URL(req.url ?? "", "http://localhost").pathname.split("/").filter(Boolean).pop();
  } catch {
    pathName = undefined;
  }
  const name = queryName ?? pathName ?? null;
  return name && Object.prototype.hasOwnProperty.call(ADMIN_ENDPOINTS, name) ? name : null;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const name = adminEndpointName(req);
  if (!name) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    res.status(404).json({ error: "Not found" });
    return;
  }
  await ADMIN_ENDPOINTS[name]!(req, res);
}

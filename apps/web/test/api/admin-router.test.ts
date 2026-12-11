import { describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import handler, { ADMIN_ENDPOINTS, adminEndpointName } from "../../api/admin/[endpoint]";

function request(url: string, query: Record<string, string> = {}): VercelRequest {
  return { url, query, method: "GET", headers: {} } as unknown as VercelRequest;
}

describe("admin API router (one function for three endpoints)", () => {
  it("keeps the existing URLs", () => {
    expect(Object.keys(ADMIN_ENDPOINTS).sort()).toEqual(["auth", "players", "stats"]);
    expect(adminEndpointName(request("/api/admin/auth"))).toBe("auth");
    expect(adminEndpointName(request("/api/admin/stats?from=x"))).toBe("stats");
    expect(adminEndpointName(request("/api/admin/players", { endpoint: "players" }))).toBe("players");
  });

  it("returns 404 for anything else, including prototype names", async () => {
    for (const url of ["/api/admin/unknown", "/api/admin/constructor", "/api/admin/__proto__"]) {
      expect(adminEndpointName(request(url))).toBeNull();
      const res = { statusCode: 0, body: null as unknown, headers: {} as Record<string, string> };
      const vres = {
        setHeader: (k: string, v: string) => ((res.headers[k.toLowerCase()] = v), vres),
        status: (code: number) => ((res.statusCode = code), vres),
        json: (body: unknown) => ((res.body = body), vres),
      } as unknown as VercelResponse;
      await handler(request(url), vres);
      expect(res.statusCode).toBe(404);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });
});

// REVIVAL P19 — Watchlist Radar, read-only. GET /api/radar?symbols=AAPL,NVDA
// → { ok, rows: RadarRow[], rules, asOf }. Works on the preview (no writes).
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { normalizeTicker } from "@/lib/follows";
import { RADAR_RULES, scanRadar } from "@/lib/radar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const RADAR_MAX = 12;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("radar", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const raw = (req.nextUrl.searchParams.get("symbols") ?? "").split(",");
  const symbols = [...new Set(raw.map((s) => normalizeTicker(s)).filter((s): s is string => !!s))].slice(0, RADAR_MAX);
  if (!symbols.length) return Response.json({ ok: true, rows: [], rules: RADAR_RULES, asOf: Date.now() });
  const rows = await scanRadar(symbols);
  return Response.json(
    { ok: true, rows, rules: RADAR_RULES, asOf: Date.now() },
    { headers: { "Cache-Control": "private, max-age=120" } },
  );
}

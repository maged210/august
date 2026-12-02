import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { getMovers, getSectors } from "@/lib/markets";
import { WIRE_DOWN_STATUS, causeOf } from "@/lib/wire";

// REVIVAL-P2 — WHAT'S MOVING, a public read for the front page: sector ETFs
// (15 min cache) and the day's top gainers / losers (5 min cache), both from
// Yahoo and labeled DELAYED. Each half fails on its own: a dead screener
// leaves the sectors standing and names the gap (L11). Both dead → 503.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const [sectors, movers] = await Promise.allSettled([getSectors(), getMovers()]);
  const sec = sectors.status === "fulfilled" ? sectors.value.filter((s) => Number.isFinite(s.chgPct)) : null;
  const mov = movers.status === "fulfilled" ? movers.value : null;
  if (movers.status === "rejected") console.error("[intel/moving] screener", causeOf(movers.reason));
  if (!sec?.length && !mov) {
    return Response.json({ ok: false, error: "the sector and mover sources didn't answer" }, { status: WIRE_DOWN_STATUS });
  }
  const degraded: string[] = [];
  if (!sec?.length) degraded.push("sectors didn't answer");
  if (!mov) degraded.push("the movers screener didn't answer");
  return Response.json(
    {
      ok: true,
      label: "DELAYED",
      source: "Yahoo Finance",
      sectors: sec ?? [],
      gainers: mov?.gainers ?? [],
      losers: mov?.losers ?? [],
      moversAsOf: mov ? new Date(mov.asOf).toISOString() : null,
      ...(degraded.length ? { degraded } : {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

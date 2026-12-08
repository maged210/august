import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { INSIDER_RULES, readInsiderBuys } from "@/lib/insiders";

// INSIDER BUYS (REVIVAL P24) — open-market purchases by company insiders,
// from the latest SEC Form 4 filings. Free public record, no key. Read-only.
//   GET → 200 { ok, buys, scanned, asOf, rules } | 503 { ok:false, error }
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const r = await readInsiderBuys();
  if (!r.ok) return Response.json({ ok: false, error: r.reason }, { status: 503 });
  return Response.json(
    { ok: true, buys: r.buys, scanned: r.scanned, asOf: r.asOf, source: "SEC EDGAR Form 4", rules: INSIDER_RULES },
    { headers: { "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=3600" } },
  );
}

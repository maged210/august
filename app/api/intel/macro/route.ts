import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { FRED_NOTICE, FRED_TERMS_URL, readMacro } from "@/lib/fred";

// RATES AND THE ECONOMY (REVIVAL P24) — a few public FRED series. Off until
// FRED_API_KEY is set; then read-only, held an hour.
//   GET → 200 { ok, rows, asOf, notice } | 200 { ok:false, configured:false } | 503
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const r = await readMacro();
  if (!r.ok) {
    return Response.json({ ok: false, configured: r.configured, error: r.reason }, { status: r.configured ? 503 : 200 });
  }
  return Response.json(
    { ok: true, rows: r.rows, asOf: r.asOf, source: "FRED, St. Louis Fed", notice: FRED_NOTICE, termsUrl: FRED_TERMS_URL },
    { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=7200" } },
  );
}

// REVIVAL P20 — MY NEWS. GET /api/news?symbols=AAPL,NVDA
// → { ok, rows: TickerNewsRow[], asOf }. Free public sources only (Yahoo
// search news, SEC EDGAR filings). Read-only, so it works on the preview.
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { normalizeTicker } from "@/lib/follows";
import { readNews } from "@/lib/ticker-news";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NEWS_MAX = 12;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("news", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const raw = (req.nextUrl.searchParams.get("symbols") ?? "").split(",");
  const symbols = [...new Set(raw.map((s) => normalizeTicker(s)).filter((s): s is string => !!s))].slice(0, NEWS_MAX);
  if (!symbols.length) return Response.json({ ok: true, rows: [], asOf: Date.now() });
  const rows = await readNews(symbols);
  return Response.json({ ok: true, rows, asOf: Date.now() }, { headers: { "Cache-Control": "private, max-age=300" } });
}

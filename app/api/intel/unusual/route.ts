import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { chainSource } from "@/lib/options-chain";
import {
  PREMIUM_FORMULA,
  UNUSUAL_LABEL,
  UNUSUAL_RULE,
  activitySource,
  activityUniverse,
  LEAN_RULE,
  flattenActivity,
  flowSummary,
  getFeedCache,
  readActivity,
  setFeedCache,
  summarizeActivity,
} from "@/lib/unusual-options";

// REVIVAL P9 — UNUSUAL OPTIONS ACTIVITY (public read).
//   GET                → the market feed across the core universe
//   GET ?symbol=NVDA   → one ticker's flagged contracts
// 200 { ok, asOf, source, label, rule, formulas, rows, skipped, summary }
// Rows may be empty (nothing unusual, a true empty). A symbol that couldn't be
// read is listed in `skipped` with its reason — never silently dropped.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** a few more heavily traded names for the market feed and its bull/bear summary */
const FEED_EXTRAS = ["AVGO", "NFLX", "PLTR", "INTC"];

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);

  const raw = (req.nextUrl.searchParams.get("symbol") ?? "").trim().toUpperCase();
  const one = /^[A-Z]{1,5}$/.test(raw) ? raw : null;
  if (raw && !one) return Response.json({ ok: false, error: "not a ticker" }, { status: 400 });

  const now = Date.now();
  if (!one) {
    const hit = getFeedCache(now);
    if (hit) return Response.json(hit, { headers: { "Cache-Control": "no-store" } });
  }

  const source = activitySource();
  const symbols = one ? [one] : activityUniverse(FEED_EXTRAS);
  const reads = await readActivity(symbols, now, source, one ? 8 : 3);
  const rows = flattenActivity(reads, one ? 8 : 20);
  const skipped = reads.filter((r) => !r.ok).map((r) => ({ symbol: r.symbol, reason: (r as { reason: string }).reason }));
  const stamp = reads.find((r) => r.ok && r.stamp)?.ok ? (reads.find((r) => r.ok && r.stamp) as { stamp: string | null }).stamp : null;
  const body = {
    ok: true,
    asOf: new Date(now).toISOString(),
    sourceStamp: stamp,
    source: source.name,
    sourceShort: chainSource().short,
    label: { quotes: UNUSUAL_LABEL, figures: "CALCULATED" },
    rule: UNUSUAL_RULE,
    formulas: [PREMIUM_FORMULA, "vol/OI = today's volume ÷ open interest"],
    screened: symbols.length,
    rows,
    skipped,
    summary: summarizeActivity(rows),
    flowSummary: one ? null : flowSummary(reads),
    leanRule: LEAN_RULE,
    note: "Side unknown on delayed data: a flagged contract may have been bought or sold.",
  };
  // a feed where every symbol failed is an outage, not a quiet day
  if (!one && skipped.length === symbols.length) {
    return Response.json({ ok: false, error: "the delayed options source didn't answer", skipped }, { status: 503 });
  }
  if (!one) setFeedCache(body, now);
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

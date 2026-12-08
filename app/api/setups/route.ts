import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { DISCLAIMER_CALLS } from "@/lib/disclaimer";
import { wireBody } from "@/lib/wire";
import { readSetups } from "@/lib/setups-read";
import { SETUP_RULE_LONG, SETUP_RULE_PULL_LONG, SETUP_RULE_PULL_SHORT, SETUP_RULE_SHORT } from "@/lib/setups";

// TODAY'S SETUPS (REVIVAL P11) — a public read of the fixed breakout and
// breakdown screen over free Yahoo daily bars. Every level is CALCULATED by
// written rules, labeled so, and carries the disclaimer. Nothing is written.
//   200 { ok: true, rows, rules, label, disclaimer } — rows may be empty (a true empty)
//   503 { ok: false, error } — Yahoo didn't answer for any symbol
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const read = await readSetups();
  const { body, status } = wireBody(read, "rows", {
    asOf: new Date().toISOString(),
    label: "SCREEN · CALCULATED",
    // preview only: rows with sample: true are MADE UP (lib/samples)
    sampleNote: "Rows with sample: true are made-up placeholders on the preview, not calls or screen results.",
    source: "Yahoo daily prices (delayed)",
    rules: { long: SETUP_RULE_LONG, short: SETUP_RULE_SHORT, pullbackLong: SETUP_RULE_PULL_LONG, pullbackShort: SETUP_RULE_PULL_SHORT },
    disclaimer: DISCLAIMER_CALLS,
  });
  return Response.json(body, { status, headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
}

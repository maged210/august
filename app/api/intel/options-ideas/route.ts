import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { readLiveIdeas } from "@/lib/ideas";
import { DISCLAIMER_CALLS } from "@/lib/disclaimer";
import { wireBody } from "@/lib/wire";
import { chainSource, getOptionChain } from "@/lib/options-chain";
import {
  BREAKEVEN_FORMULA,
  DEBIT_FORMULA,
  MAX_DTE,
  MAX_GAIN_FORMULA,
  MAX_LOSS_FORMULA,
  MIN_DTE,
  NOT_A_RECOMMENDATION,
  RR_FORMULA,
  buildOptionsIdeas,
} from "@/lib/options-ideas";

// OPTIONS IDEAS (revival/p3-options) — a public read. For each LIVE idea with a
// stated long/short and numeric entry, target and stop: the debit vertical
// toward the target, priced off a free DELAYED chain (Yahoo by default, see lib/options-chain), every figure
// CALCULATED from its quotes. Nothing is written anywhere.
//
// ANSWERS (lib/wire, DESIGN_LAWS L11):
//   200 { ok: true, asOf, source, labels, rows, skipped, disclaimer, ... }
//       rows may be empty — then `skipped` names why each live idea didn't
//       qualify, and `degraded` names any chain that didn't answer.
//   503 { ok: false, error } — the book couldn't be read, or every chain the
//       book needed failed. Never an empty list pretending to be data.
//
// The disclaimer rides on the answer (CLAUDE.md): a consumer of this wire is
// republishing spreads drawn from the desk's calls.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  // a public data read behind in-process caches — same profile and bucket as
  // the other /api/intel reads (bars, levels)
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);

  const book = await readLiveIdeas();
  const { read, skipped } = await buildOptionsIdeas(book, getOptionChain);
  const { body, status } = wireBody(read, "rows", {
    asOf: new Date().toISOString(),
    source: chainSource().name,
    sourceShort: chainSource().short,
    labels: { quotes: "DELAYED", figures: "CALCULATED" },
    shape: `debit vertical toward the target · nearest expiry ${MIN_DTE}–${MAX_DTE} days out · natural price`,
    formulas: [DEBIT_FORMULA, MAX_LOSS_FORMULA, MAX_GAIN_FORMULA, BREAKEVEN_FORMULA, RR_FORMULA],
    skipped,
    note: NOT_A_RECOMMENDATION,
    disclaimer: DISCLAIMER_CALLS,
  });
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

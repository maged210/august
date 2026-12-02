import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { chainSource, getOptionChain } from "@/lib/options-chain";
import { NOT_A_RECOMMENDATION } from "@/lib/options-ideas";
import { FINDER_RULES, slimChain } from "@/lib/strategy-finder";
import { POP_FORMULA } from "@/lib/payoff";

// STRATEGY FINDER — one ticker's delayed chain, trimmed to what the finder
// reads (±40% of the price). The finder runs in the browser so the outlook,
// target, date and slider answer instantly. Read-only; nothing is written.
//   GET ?symbol=NVDA → 200 { ok, chain, source, label, rules } | 4xx/503 with the cause
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const sym = (req.nextUrl.searchParams.get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z]{1,5}$/.test(sym)) return Response.json({ ok: false, error: "not a ticker" }, { status: 400 });

  const r = await getOptionChain(sym);
  if (!r.ok) return Response.json({ ok: false, error: r.reason }, { status: 503 });
  const src = chainSource();
  return Response.json(
    {
      ok: true,
      chain: slimChain(r.chain),
      source: src.name,
      sourceShort: src.short,
      label: { quotes: "DELAYED", figures: "CALCULATED" },
      rules: FINDER_RULES,
      chanceFormula: POP_FORMULA,
      disclaimer: NOT_A_RECOMMENDATION,
    },
    { headers: { "Cache-Control": "public, s-maxage=300" } },
  );
}

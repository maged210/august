import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { chainSource, getOptionChain } from "@/lib/options-chain";
import { MAGNET_RULES, chainExpiries, magnetsFor, thinRows } from "@/lib/magnets";

// PRICE MAGNETS (REVIVAL P13) — one ticker's open interest by strike for its
// nearest expiries, with the call wall, put wall and max pain. Read-only.
//   GET ?symbol=SPY → 200 { ok, symbol, underlying, expiries: Magnets[], rules } | 4xx/503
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
  const expiries = chainExpiries(r.chain)
    .slice(0, 5)
    .map((e) => {
      const m = magnetsFor(r.chain, e);
      return { ...m, rows: thinRows(m) };
    })
    .filter((m) => m.totalCallOI + m.totalPutOI > 0);
  if (!expiries.length) return Response.json({ ok: false, error: `the chain shows no open interest for ${sym}` }, { status: 503 });
  const src = chainSource();
  return Response.json(
    {
      ok: true,
      symbol: sym,
      underlying: r.chain.underlying,
      expiries,
      source: src.name,
      sourceShort: src.short,
      rules: MAGNET_RULES,
    },
    { headers: { "Cache-Control": "public, s-maxage=300" } },
  );
}

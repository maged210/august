import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { BOARD_STOCKS, getBoard } from "@/lib/market-board";
import { getOptionChain, chainSource } from "@/lib/options-chain";
import { getQuoteWithSpark } from "@/lib/markets";
import { EARNINGS_RULES, etDay, expectedMove, normalDayPct, type ExpectedMove } from "@/lib/earnings";

// EARNINGS AHEAD (REVIVAL P13) — the big names reporting in the next three
// weeks, soonest first, each with the move its options price in and a normal
// day for scale. Read-only; the chains and quotes are the cached ones.
//   GET → 200 { ok, rows, rules, source } | 503 with the cause
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const WINDOW_MS = 21 * 24 * 3600_000;
const MAX_ROWS = 10;

type Row = {
  symbol: string;
  name: string;
  price: number;
  earningsAt: number;
  estimated: boolean;
  move: ExpectedMove | null;
  normalDayPct: number | null;
  note?: string;
};

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const b = await getBoard();
  if (!b.ok) return Response.json({ ok: false, error: b.reason }, { status: 503 });
  if (b.source !== "quote") return Response.json({ ok: false, error: "earnings dates aren't in this read; Yahoo's quote list didn't answer" }, { status: 503 });

  const now = Date.now();
  const stocks = new Set(BOARD_STOCKS.map((s) => s.symbol));
  const soon = b.rows
    .filter((r) => stocks.has(r.symbol) && r.earningsAt != null && r.earningsAt >= now - 12 * 3600_000 && r.earningsAt <= now + WINDOW_MS)
    .sort((a, b2) => (a.earningsAt as number) - (b2.earningsAt as number))
    .slice(0, MAX_ROWS);

  const rows: Row[] = [];
  let i = 0;
  const worker = async () => {
    while (i < soon.length) {
      const r = soon[i++];
      const [chain, spark] = await Promise.all([getOptionChain(r.symbol), getQuoteWithSpark(r.symbol).catch(() => null)]);
      const move = chain.ok ? expectedMove(chain.chain, etDay(r.earningsAt as number)) : null;
      rows.push({
        symbol: r.symbol,
        name: r.name,
        price: chain.ok && chain.chain.underlying ? chain.chain.underlying : r.price,
        earningsAt: r.earningsAt as number,
        estimated: r.earningsEstimated,
        move,
        normalDayPct: spark ? normalDayPct(spark.closes) : null,
        ...(chain.ok ? (move ? {} : { note: "the options don't price a move for that date" }) : { note: chain.reason }),
      });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  rows.sort((a, b2) => a.earningsAt - b2.earningsAt);
  const src = chainSource();
  return Response.json(
    {
      ok: true,
      rows,
      watched: stocks.size,
      windowDays: 21,
      rules: EARNINGS_RULES,
      source: `Yahoo Finance (dates and quotes) · ${src.name} (options)`,
      sourceShort: "Yahoo",
      asOf: b.asOf,
    },
    { headers: { "Cache-Control": "public, s-maxage=600" } },
  );
}

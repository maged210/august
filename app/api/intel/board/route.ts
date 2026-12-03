import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { BOARD_INDEXES, BOARD_SECTORS, BOARD_STOCKS, getBoard } from "@/lib/market-board";

// THE MARKET BOARD (REVIVAL P13) — the heat map's read: the big names, the
// index funds and the sector funds, one delayed snapshot, cached 60s.
//   GET → 200 { ok, rows, groups, indexes, sectors, source, sourceShort, asOf } | 503 with the cause
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const b = await getBoard();
  if (!b.ok) return Response.json({ ok: false, error: b.reason }, { status: 503 });
  return Response.json(
    {
      ok: true,
      rows: b.rows,
      groups: Object.fromEntries(BOARD_STOCKS.map((s) => [s.symbol, s.group])),
      indexes: BOARD_INDEXES.map((x) => x.symbol),
      sectors: Object.fromEntries(BOARD_SECTORS.map((x) => [x.symbol, x.name])),
      source: b.source === "quote" ? "Yahoo Finance delayed quotes" : "Yahoo Finance delayed chart quotes (no market value)",
      sourceShort: "Yahoo",
      sized: b.source === "quote",
      asOf: b.asOf,
    },
    { headers: { "Cache-Control": "public, s-maxage=60" } },
  );
}

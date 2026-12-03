// THE DAILY BRIEF (REVIVAL P15) — SERVER read. One call gathers everything the
// brief shows; every piece is read on its own, and a piece that fails is
// named in `missing` while the rest still ships (DESIGN_LAWS L11).
// Sources: Yahoo delayed quotes (board, tape, SPY bars, movers), the free
// faireconomy weekly calendar, and the CNBC public feed. All free, no keys.

import { BOARD_INDEXES, BOARD_SECTORS, BOARD_STOCKS, getBoard, parseBoardQuotes, type BoardRow } from "@/lib/market-board";
import { briefHeadline, marketClock, moodScore, parseWeekEcon, sma, TAPE, type Mood, type WeekEvent } from "@/lib/brief";

export type TapeRow = { symbol: string; label: string; link: string | null; kind: "pct" | "yield"; price: number; chgPct: number };
export type Brief = {
  ok: true;
  asOf: number;
  clock: ReturnType<typeof marketClock>;
  headline: string;
  mood: Mood | null;
  tape: TapeRow[];
  indexes: { symbol: string; name: string; price: number; chgPct: number }[];
  sectors: { symbol: string; name: string; chgPct: number }[];
  stocks: { symbol: string; name: string; price: number; chgPct: number }[];
  gainers: { sym: string; price: number; chgPct: number }[];
  losers: { sym: string; price: number; chgPct: number }[];
  week: WeekEvent[];
  earnings: { symbol: string; name: string; at: number; estimated: boolean }[];
  headlines: { title: string; link: string; publisher: string; publishedAt: number | null }[];
  missing: string[];
  sources: string[];
};

let tapeCache: { at: number; rows: TapeRow[] } | null = null;

async function readTape(): Promise<TapeRow[]> {
  if (tapeCache && Date.now() - tapeCache.at < 60_000) return tapeCache.rows;
  const { yahooJson } = await import("./yahoo-options");
  const syms = TAPE.map((t) => t.symbol);
  const r = await yahooJson(`/v7/finance/quote?symbols=${encodeURIComponent(syms.join(","))}&fields=symbol,shortName,regularMarketPrice,regularMarketChangePercent`);
  let rows: TapeRow[] = [];
  if (r.ok) {
    const parsed = parseBoardQuotes(r.body, syms, Date.now()) ?? [];
    rows = parsed.map((p) => {
      const t = TAPE.find((x) => x.symbol === p.symbol)!;
      return { symbol: p.symbol, label: t.label, link: t.link, kind: t.kind, price: p.price, chgPct: p.chgPct };
    });
  }
  if (rows.length < syms.length / 2) {
    const { getQuoteWithSpark } = await import("./markets");
    const got = await Promise.all(syms.map((s) => getQuoteWithSpark(s).catch(() => null)));
    rows = [];
    got.forEach((q, i) => {
      if (!q || !(q.price > 0)) return;
      const t = TAPE[i];
      rows.push({ symbol: t.symbol, label: t.label, link: t.link, kind: t.kind, price: q.price, chgPct: Math.round(q.chgPct * 100) / 100 });
    });
  }
  if (rows.length) tapeCache = { at: Date.now(), rows };
  return rows;
}

const settle = async <T,>(p: Promise<T>): Promise<T | null> => {
  try {
    return await p;
  } catch {
    return null;
  }
};

export async function getBrief(): Promise<Brief> {
  const now = Date.now();
  const m = await import("./markets");
  const { getHeadlines } = await import("./headlines");
  const [board, tape, bars, movers, econRaw, heads] = await Promise.all([
    settle(getBoard()),
    settle(readTape()),
    settle(m.getDailyBars("SPY")),
    settle(m.getMovers()),
    settle(m.getEconWeekRaw()),
    settle(getHeadlines()),
  ]);
  const missing: string[] = [];
  const rows: BoardRow[] = board && board.ok ? board.rows : [];
  if (!rows.length) missing.push("the big-name board");
  if (!tape || !tape.length) missing.push("the ticker tape");
  if (!movers) missing.push("top movers");
  if (econRaw == null) missing.push("the economic calendar");
  if (!heads || !heads.length) missing.push("headlines");

  const bySym = new Map(rows.map((r) => [r.symbol, r]));
  const stockSet = new Set(BOARD_STOCKS.map((s) => s.symbol));
  const stocks = rows.filter((r) => stockSet.has(r.symbol));
  const sectors = BOARD_SECTORS.map((s) => bySym.get(s.symbol))
    .filter((r): r is BoardRow => !!r)
    .map((r) => ({ symbol: r.symbol, name: BOARD_SECTORS.find((s) => s.symbol === r.symbol)!.name, chgPct: r.chgPct }));
  const indexes = BOARD_INDEXES.map((x) => {
    const r = bySym.get(x.symbol);
    return r ? { symbol: x.symbol, name: x.name, price: r.price, chgPct: r.chgPct } : null;
  }).filter((x): x is NonNullable<typeof x> => !!x);

  const clock = marketClock(now);
  const spRow = bySym.get("SPY") ?? null;
  const vix = tape?.find((t) => t.symbol === "^VIX")?.price ?? null;
  const closes = (bars ?? []).map((b) => b.c);
  const spy50 = sma(closes, 50);
  const spyNow = spRow?.price ?? (closes.length ? closes[closes.length - 1] : null);
  const mood = moodScore({
    vix,
    stocksUp: stocks.filter((s) => s.chgPct > 0).length,
    stocksTotal: stocks.length,
    sectorsUp: sectors.filter((s) => s.chgPct > 0).length,
    sectorsTotal: sectors.length,
    spy: spyNow,
    spy50,
  });

  const headline = briefHeadline(
    spRow ? { symbol: "SPY", name: "S&P 500", chgPct: spRow.chgPct } : null,
    stocks.map((s) => ({ symbol: s.symbol, name: s.name, chgPct: s.chgPct })),
    sectors.map((s) => ({ symbol: s.symbol, name: s.name, chgPct: s.chgPct })),
    clock.open,
  );

  const weekEnd = now + 7 * 864e5;
  const earnings = stocks
    .filter((s) => s.earningsAt != null && s.earningsAt >= now - 864e5 && s.earningsAt <= weekEnd)
    .map((s) => ({ symbol: s.symbol, name: s.name, at: s.earningsAt as number, estimated: s.earningsEstimated }))
    .sort((a, b) => a.at - b.at);

  return {
    ok: true,
    asOf: now,
    clock,
    headline,
    mood,
    tape: tape ?? [],
    indexes,
    sectors: [...sectors].sort((a, b) => b.chgPct - a.chgPct),
    stocks: stocks.map((s) => ({ symbol: s.symbol, name: s.name, price: s.price, chgPct: s.chgPct })),
    gainers: movers?.gainers ?? [],
    losers: movers?.losers ?? [],
    week: parseWeekEcon(econRaw),
    earnings,
    headlines: (heads ?? []).slice(0, 5).map((h) => ({
      title: h.title,
      link: h.link,
      publisher: h.publisher,
      publishedAt: h.publishedAt || null,
    })),
    missing,
    sources: ["Yahoo Finance delayed quotes", "Forex Factory weekly calendar (faireconomy)", "CNBC public feed"],
  };
}

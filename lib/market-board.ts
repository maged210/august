// THE MARKET BOARD (REVIVAL P13) — one delayed snapshot of the big names, the
// index funds and the sector funds: price, today's move, market value and the
// next earnings date. Feeds the heat map and the earnings card.
//
// SOURCE: Yahoo Finance's free quote endpoint (one request for every symbol),
// on the same cookie + crumb session as the options chain. UNOFFICIAL and
// DELAYED; every surface says so. If that read fails, the board falls back to
// the chart quotes AUGUST already uses (price and move only: no market value,
// no earnings date), and says which source answered.
//
// PURE parts (parseBoardQuotes, nextEarnings) are tested; getBoard fetches.

export type BoardGroup = "Tech" | "Comm" | "Consumer" | "Finance" | "Health" | "Energy" | "Staples" | "Industrial";

export const BOARD_STOCKS: ReadonlyArray<{ symbol: string; group: BoardGroup }> = [
  { symbol: "AAPL", group: "Tech" },
  { symbol: "MSFT", group: "Tech" },
  { symbol: "NVDA", group: "Tech" },
  { symbol: "AVGO", group: "Tech" },
  { symbol: "ORCL", group: "Tech" },
  { symbol: "AMD", group: "Tech" },
  { symbol: "CRM", group: "Tech" },
  { symbol: "ADBE", group: "Tech" },
  { symbol: "PLTR", group: "Tech" },
  { symbol: "INTC", group: "Tech" },
  { symbol: "GOOGL", group: "Comm" },
  { symbol: "META", group: "Comm" },
  { symbol: "NFLX", group: "Comm" },
  { symbol: "DIS", group: "Comm" },
  { symbol: "AMZN", group: "Consumer" },
  { symbol: "TSLA", group: "Consumer" },
  { symbol: "HD", group: "Consumer" },
  { symbol: "MCD", group: "Consumer" },
  { symbol: "JPM", group: "Finance" },
  { symbol: "V", group: "Finance" },
  { symbol: "MA", group: "Finance" },
  { symbol: "BAC", group: "Finance" },
  { symbol: "GS", group: "Finance" },
  { symbol: "LLY", group: "Health" },
  { symbol: "UNH", group: "Health" },
  { symbol: "JNJ", group: "Health" },
  { symbol: "ABBV", group: "Health" },
  { symbol: "MRK", group: "Health" },
  { symbol: "XOM", group: "Energy" },
  { symbol: "CVX", group: "Energy" },
  { symbol: "WMT", group: "Staples" },
  { symbol: "COST", group: "Staples" },
  { symbol: "PG", group: "Staples" },
  { symbol: "KO", group: "Staples" },
  { symbol: "CAT", group: "Industrial" },
  { symbol: "BA", group: "Industrial" },
];

export const BOARD_INDEXES: ReadonlyArray<{ symbol: string; name: string }> = [
  { symbol: "SPY", name: "S&P 500" },
  { symbol: "QQQ", name: "Nasdaq 100" },
  { symbol: "DIA", name: "Dow" },
  { symbol: "IWM", name: "Small caps" },
];

export const BOARD_SECTORS: ReadonlyArray<{ symbol: string; name: string }> = [
  { symbol: "XLK", name: "Technology" },
  { symbol: "XLC", name: "Communication" },
  { symbol: "XLY", name: "Consumer disc." },
  { symbol: "XLF", name: "Financials" },
  { symbol: "XLV", name: "Health care" },
  { symbol: "XLE", name: "Energy" },
  { symbol: "XLP", name: "Staples" },
  { symbol: "XLI", name: "Industrials" },
  { symbol: "XLB", name: "Materials" },
  { symbol: "XLU", name: "Utilities" },
  { symbol: "XLRE", name: "Real estate" },
];

export const BOARD_SYMBOLS: readonly string[] = [
  ...BOARD_INDEXES.map((x) => x.symbol),
  ...BOARD_STOCKS.map((x) => x.symbol),
  ...BOARD_SECTORS.map((x) => x.symbol),
];

export type BoardRow = {
  symbol: string;
  name: string;
  price: number;
  /** today's move in percent, e.g. -1.24 */
  chgPct: number;
  /** dollars, when the source gave it */
  marketCap: number | null;
  /** epoch ms of the next earnings report, when known and not long past */
  earningsAt: number | null;
  /** true when the source marks that date as its own estimate */
  earningsEstimated: boolean;
};

export type BoardSource = "quote" | "chart";

const fin = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const raw = (v: unknown): number | null =>
  v && typeof v === "object" && "raw" in (v as Record<string, unknown>) ? fin((v as Record<string, unknown>).raw) : fin(v);

/** PURE. The next earnings report from the quote's own timestamps (epoch
 *  seconds): the earliest one no more than a day in the past. Null when none. */
export function nextEarnings(q: Record<string, unknown>, now: number): number | null {
  const cands = [q.earningsTimestamp, q.earningsTimestampStart, q.earningsTimestampEnd]
    .map(raw)
    .filter((s): s is number => s != null && s > 0)
    .map((s) => s * 1000)
    .filter((ms) => ms >= now - 24 * 3600_000);
  return cands.length ? Math.min(...cands) : null;
}

/** PURE. Yahoo's quote answer → board rows, in the order asked. A symbol the
 *  answer left out, or one without a sane price, is simply absent. */
export function parseBoardQuotes(body: unknown, asked: readonly string[], now: number): BoardRow[] | null {
  const res = (body as { quoteResponse?: { result?: unknown } } | null)?.quoteResponse?.result;
  if (!Array.isArray(res)) return null;
  const bySym = new Map<string, BoardRow>();
  for (const r of res) {
    if (!r || typeof r !== "object") continue;
    const q = r as Record<string, unknown>;
    const symbol = String(q.symbol ?? "").toUpperCase();
    const price = raw(q.regularMarketPrice);
    const chg = raw(q.regularMarketChangePercent);
    if (!symbol || price == null || price <= 0 || chg == null) continue;
    const cap = raw(q.marketCap);
    const name = String(q.shortName ?? q.longName ?? symbol).trim() || symbol;
    bySym.set(symbol, {
      symbol,
      name,
      price,
      chgPct: Math.round(chg * 100) / 100,
      marketCap: cap != null && cap > 0 ? cap : null,
      earningsAt: nextEarnings(q, now),
      earningsEstimated: q.isEarningsDateEstimate === true,
    });
  }
  return asked.map((s) => bySym.get(s)).filter((x): x is BoardRow => x != null);
}

// ── server ───────────────────────────────────────────────────────────────────

export const BOARD_TTL_MS = 60_000;
let cache: { at: number; rows: BoardRow[]; source: BoardSource } | null = null;
let inflight: Promise<{ rows: BoardRow[]; source: BoardSource; at: number } | { error: string }> | null = null;

const NAMES: Record<string, string> = Object.fromEntries([...BOARD_INDEXES, ...BOARD_SECTORS].map((x) => [x.symbol, x.name]));

async function readBoard(): Promise<{ rows: BoardRow[]; source: BoardSource; at: number } | { error: string }> {
  const now = Date.now();
  const { yahooJson } = await import("./yahoo-options");
  const fields = [
    "symbol",
    "shortName",
    "regularMarketPrice",
    "regularMarketChangePercent",
    "marketCap",
    "earningsTimestamp",
    "earningsTimestampStart",
    "earningsTimestampEnd",
    "isEarningsDateEstimate",
  ].join(",");
  const r = await yahooJson(`/v7/finance/quote?symbols=${encodeURIComponent(BOARD_SYMBOLS.join(","))}&fields=${fields}`);
  if (r.ok) {
    const rows = parseBoardQuotes(r.body, BOARD_SYMBOLS, now);
    if (rows && rows.length >= BOARD_SYMBOLS.length / 2) return { rows, source: "quote", at: now };
    console.error("[board] quote answer unreadable or thin:", rows?.length ?? "no rows");
  }
  // fallback: the chart quotes, price and move only
  const { getQuoteWithSpark } = await import("./markets");
  const got = await Promise.all(BOARD_SYMBOLS.map((s) => getQuoteWithSpark(s).catch(() => null)));
  const rows: BoardRow[] = [];
  got.forEach((q, i) => {
    if (!q) return;
    rows.push({
      symbol: BOARD_SYMBOLS[i],
      name: NAMES[BOARD_SYMBOLS[i]] ?? BOARD_SYMBOLS[i],
      price: q.price,
      chgPct: Math.round(q.chgPct * 100) / 100,
      marketCap: null,
      earningsAt: null,
      earningsEstimated: false,
    });
  });
  if (rows.length === 0) return { error: r.ok ? "Yahoo's quotes couldn't be read" : r.reason };
  return { rows, source: "chart", at: now };
}

/** The board, cached 60 seconds in-process. Never throws. */
export async function getBoard(): Promise<{ ok: true; rows: BoardRow[]; source: BoardSource; asOf: number } | { ok: false; reason: string }> {
  if (cache && Date.now() - cache.at < BOARD_TTL_MS) return { ok: true, rows: cache.rows, source: cache.source, asOf: cache.at };
  if (!inflight) {
    inflight = readBoard().finally(() => {
      inflight = null;
    });
  }
  const r = await inflight;
  if ("error" in r) return { ok: false, reason: r.error };
  cache = { at: r.at, rows: r.rows, source: r.source };
  return { ok: true, rows: r.rows, source: r.source, asOf: r.at };
}

export function groupOf(symbol: string): BoardGroup | null {
  return BOARD_STOCKS.find((s) => s.symbol === symbol)?.group ?? null;
}

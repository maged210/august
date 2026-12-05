// Live Markets data — SERVER ONLY. Free sources, mostly keyless, with per-source
// TTL caching so we never hammer the free APIs or hit rate limits.
//
// Sources (all free):
//   crypto    CoinGecko        keyless    price + 24h + 7d sparkline + OHLC history
//   quotes    Yahoo chart      keyless    price, prior-session close, OHLC, sparkline
//   levels    Yahoo chart      keyless    ^NDX prior-session OHLC -> pivots
//   movers    Yahoo screener   keyless    /v1/finance/screener/predefined/saved
//   econ      faireconomy      keyless    ff_calendar_thisweek.json (ForexFactory mirror)
//   fear/greed alternative.me  keyless    /fng (crypto fear & greed)
//   vix       Yahoo chart      keyless    ^VIX
//   sectors   Yahoo chart      keyless    sector SPDR ETFs
//   macro     FRED             FREE KEY   FRED_API_KEY — 10Y-2Y spread + financial stress
//
// Index/ETF quotes are DELAYED PROXIES, not the live CME tape — labeled as such.

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

// --- tiny TTL cache -------------------------------------------------------
// Every entry remembers WHEN its value came off the wire (`at`), because a
// cache hit and a serve-stale-on-error hit are otherwise indistinguishable
// from a fresh fetch (fix/quote-age). `at` is the observation time and NEVER
// moves on a hit: a price served from cache is exactly as old as its fetch.
type Entry = { exp: number; at: number; data: unknown };
const cache = new Map<string, Entry>();
async function cachedEntry<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
): Promise<{ data: T; at: number }> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.exp > now) return { data: hit.data as T, at: hit.at };
  try {
    const data = await fetcher();
    cache.set(key, { exp: now + ttlMs, data, at: Date.now() });
    return { data, at: cache.get(key)!.at };
  } catch (e) {
    // serve-stale keeps the ORIGINAL age — the caller decides what to do with
    // a price this old; it is never re-stamped as new
    if (hit) return { data: hit.data as T, at: hit.at };
    throw e;
  }
}
async function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  return (await cachedEntry<T>(key, ttlMs, fetcher)).data;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

const num = (x: unknown): number => {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
};
const etDate = (s: number): string =>
  new Date(s * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const nowEtDate = (): string =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

function downsample(arr: number[], target: number): number[] {
  const clean = arr.filter((n) => Number.isFinite(n));
  if (clean.length <= target) return clean;
  const step = clean.length / target;
  const out: number[] = [];
  for (let i = 0; i < target; i++) out.push(clean[Math.floor(i * step)]);
  out.push(clean[clean.length - 1]);
  return out;
}

// --- types ----------------------------------------------------------------
export type Quote = {
  sym: string;
  desc: string;
  last: number;
  chgPct: number;
  proxy: boolean;
  spark: number[];
  chartSym: string; // underlying symbol for the price chart
  kind: "yahoo" | "crypto";
};
export type Levels = {
  proxy: string;
  current: number;
  resistance: number;
  pivot: number;
  support: number;
  onHigh: number;
  onLow: number;
  above: boolean;
};
export type EconEvent = { time: string; title: string; impact: string };
export type Mover = { sym: string; price: number; chgPct: number };
/** volume / avgVol ride along (revival/p3-options) so the flow table can show
 *  the two numbers its multiple is calculated from — additive keys. */
export type FlowItem = {
  sym: string;
  price: number;
  chgPct: number;
  volMult: number;
  volume: number;
  avgVol: number;
};
export type Sector = { name: string; etf: string; chgPct: number };
export type Macro = { t10y2y: number | null; stress: number | null; fredAvailable: boolean };
export type Candle = { time: number; open: number; high: number; low: number; close: number; volume?: number };
export type Markets = {
  asOf: string;
  watchlist: Quote[];
  levels: Levels | null;
  econ: EconEvent[];
  movers: { gainers: Mover[]; losers: Mover[]; actives: Mover[] };
  flow: FlowItem[];
  vix: number | null;
  fng: { value: number; label: string } | null;
  macro: Macro;
  sectors: Sector[];
  briefLine: string;
  snapshot: string;
  errors: string[];
};

// --- Yahoo chart (price, prior-session close, prior OHLC, sparkline) -------
type Chart = {
  symbol: string;
  price: number;
  prevClose: number;
  chgPct: number;
  prior: { o: number; h: number; l: number; c: number } | null;
  closes: number[];
};
async function yahooChart(symbol: string): Promise<Chart> {
  return cached(`ychart:${symbol}`, 60_000, () => fetchYahooChart(symbol));
}
/** The same 60s-cached chart, with the moment it was actually fetched. */
async function yahooChartAt(symbol: string): Promise<{ chart: Chart; at: number }> {
  const e = await cachedEntry(`ychart:${symbol}`, 60_000, () => fetchYahooChart(symbol));
  return { chart: e.data, at: e.at };
}

// Crypto shorthands → Yahoo pairs; everything else passes through upper-cased
// (NVDA, AAPL, SPY, ^VIX, BTC-USD/ETH-USD, …).
function normalizeYahooSymbol(raw: string): string {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return "";
  const crypto: Record<string, string> = {
    BTC: "BTC-USD",
    BITCOIN: "BTC-USD",
    ETH: "ETH-USD",
    ETHEREUM: "ETH-USD",
    SOL: "SOL-USD",
    DOGE: "DOGE-USD",
    XRP: "XRP-USD",
  };
  return crypto[s] ?? s;
}

// A single live quote for an arbitrary symbol — reuses the existing Yahoo chart fetch
// (+ its 60s cache); adds NO new data source. Used by Market Intel (lib/intel) to
// enrich and validate tickers, and by the Watchers engine to evaluate market alerts
// on any ticker (stocks, ETFs, indices, crypto). null if the symbol doesn't resolve.
export async function getQuote(
  symbol: string,
): Promise<{ symbol: string; price: number; prevClose: number; chgPct: number } | null> {
  const sym = normalizeYahooSymbol(symbol);
  if (!sym) return null;
  try {
    const c = await yahooChart(sym);
    if (!Number.isFinite(c.price) || c.price <= 0) return null;
    return { symbol: sym, price: c.price, prevClose: c.prevClose, chgPct: c.chgPct };
  } catch {
    return null;
  }
}

// Classified quote lookup for the COMMAND BAR's ticker lane: the card must
// never say NO SUCH SYMBOL for a real symbol the source merely failed to
// serve (display honesty). Yahoo 404s a nonexistent symbol; rate limits and
// outages throw with other statuses — the distinction the null-returning
// helpers above deliberately flatten.
export async function probeSymbol(
  symbol: string,
): Promise<
  | { state: "ok"; price: number; prevClose: number; chgPct: number }
  | { state: "no-such-symbol" }
  | { state: "unavailable" }
> {
  const sym = normalizeYahooSymbol(symbol);
  if (!sym) return { state: "no-such-symbol" };
  try {
    const c = await yahooChart(sym); // rides the same 60s cache
    if (!Number.isFinite(c.price) || c.price <= 0) return { state: "unavailable" };
    return { state: "ok", price: c.price, prevClose: c.prevClose, chgPct: c.chgPct };
  } catch (e) {
    // getJson throws Error(String(status)); 404/400 = the symbol does not
    // exist at the source. Anything else (429, 5xx, timeout, odd payload) is
    // the source failing — say so, don't fabricate nonexistence.
    const msg = e instanceof Error ? e.message : "";
    return msg === "404" || msg === "400" ? { state: "no-such-symbol" } : { state: "unavailable" };
  }
}

/** fix/ticker-validation — the same probe as above, but carrying WHAT the
 *  symbol actually is. The extractor needs the resolved instrument's NAME:
 *  a symbol resolving is not proof it is the right symbol, and the failure
 *  that prompted this (SPCE emitted for SpaceX) resolves perfectly well —
 *  as Virgin Galactic. Only the name exposes the substitution.
 *
 *  Deliberately NOT built on Yahoo's /v1/finance/search: verified live
 *  2026-09-10, searching "SpaceX" returns SPCX, LOFF and SPCF (synthetic
 *  pre-IPO and leveraged vehicles) and "OpenAI" returns tokenized-stock
 *  and mutual-fund wrappers. Name-to-symbol search would hand back a
 *  confident, wrong ticker for exactly the private companies that must be
 *  refused — it is a substitution engine, which is the one thing forbidden.
 *
 *  Cached an hour: a listing's name and existence don't move intraday. */
export type InstrumentProbe =
  | { state: "ok"; symbol: string; name: string; instrumentType: string }
  | { state: "no-such-symbol" }
  | { state: "unavailable" };

/** This probe runs inside the transcript route, AFTER a paid model call, and
 *  fans out over every extracted symbol at once. `getJson` has no timeout, so
 *  one hung socket would hold the whole fan-out until the platform killed the
 *  route and the extraction was lost. Fetched directly with a deadline
 *  instead — a slow answer becomes "unavailable", which flags rather than
 *  deletes, and the run survives. */
const PROBE_TIMEOUT_MS = 6_000;

export async function probeInstrument(symbol: string): Promise<InstrumentProbe> {
  const sym = normalizeYahooSymbol(symbol);
  if (!sym) return { state: "no-such-symbol" };
  try {
    return await cached(`yinstr:${sym}`, 60 * 60_000, async () => {
      const res = await fetch(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1d`,
        { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) },
      );
      if (!res.ok) throw new Error(`${res.status}`);
      const j = await res.json();
      const meta = j?.chart?.result?.[0]?.meta;
      // Thrown, not returned: the in-process cache stores whatever the fetcher
      // RETURNS, and holding "unavailable" for an hour would flag a healthy
      // symbol all that time. A throw is not cached.
      if (!meta) throw new Error("no meta");
      const name =
        (typeof meta.longName === "string" && meta.longName) ||
        (typeof meta.shortName === "string" && meta.shortName) ||
        "";
      return {
        state: "ok",
        symbol: typeof meta.symbol === "string" ? meta.symbol : sym,
        name,
        instrumentType: typeof meta.instrumentType === "string" ? meta.instrumentType : "",
      } as InstrumentProbe;
    });
  } catch (e) {
    // getJson throws Error(String(status)). 404/400 is the source saying the
    // symbol does not exist; anything else is the source failing, which must
    // never be reported as nonexistence.
    const msg = e instanceof Error ? e.message : "";
    return msg === "404" || msg === "400" ? { state: "no-such-symbol" } : { state: "unavailable" };
  }
}

// Like getQuote but also returns the closes array for sparkline rendering.
// Reuses the same 60s-cached yahooChart fetch — no extra network calls.
export async function getQuoteWithSpark(
  symbol: string,
): Promise<{
  symbol: string;
  price: number;
  prevClose: number;
  chgPct: number;
  closes: number[];
  /** when this price came off the wire (epoch ms) — a cache hit carries the
   *  age of the fetch behind it, not the age of this call (fix/quote-age) */
  asOf: number;
} | null> {
  const sym = normalizeYahooSymbol(symbol);
  if (!sym) return null;
  try {
    const { chart: c, at } = await yahooChartAt(sym);
    if (!Number.isFinite(c.price) || c.price <= 0) return null;
    return { symbol: sym, price: c.price, prevClose: c.prevClose, chgPct: c.chgPct, closes: c.closes, asOf: at };
  } catch {
    return null;
  }
}
async function fetchYahooChart(symbol: string): Promise<Chart> {
  const j = await getJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1mo`,
  );
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error("no result");
  const meta = r.meta || {};
  const ts: number[] = r.timestamp || [];
  const q = r.indicators?.quote?.[0] || {};
  const price = num(meta.regularMarketPrice);
  const today = nowEtDate();
  // crypto trades around the clock and Yahoo's daily bars run on UTC days, so
  // the newest bar is the one still forming (it starts the evening before in
  // New York time): the prior close is the bar before it, which is how Yahoo
  // itself measures crypto's day change (REVIVAL P15 fix: crypto read ~0%)
  const crypto = /-USD$/.test(String(meta.symbol || symbol));
  let pi = -1;
  let skipped = false;
  for (let i = ts.length - 1; i >= 0; i--) {
    if (q.close?.[i] == null) continue;
    if (crypto && !skipped) {
      skipped = true;
      continue;
    }
    if (crypto || etDate(ts[i]) < today) {
      pi = i;
      break;
    }
  }
  if (pi === -1) {
    for (let i = ts.length - 1; i >= 0; i--)
      if (q.close?.[i] != null) {
        pi = i;
        break;
      }
  }
  const prior =
    pi >= 0 ? { o: num(q.open[pi]), h: num(q.high[pi]), l: num(q.low[pi]), c: num(q.close[pi]) } : null;
  // the day change runs from the close BEFORE the session the price belongs to:
  // on a weekend or holiday the price is Friday's close, so the change is
  // Friday against Thursday (POLISH: it read +0.00% all weekend). The `prior`
  // bar above stays the last finished day, which is what the levels want.
  let prevClose = prior ? prior.c : num(meta.chartPreviousClose);
  const mt = num(meta.regularMarketTime);
  if (!crypto && mt > 0) {
    const session = etDate(mt);
    if (session < today) {
      for (let i = ts.length - 1; i >= 0; i--) {
        if (q.close?.[i] != null && etDate(ts[i]) < session) {
          prevClose = num(q.close[i]);
          break;
        }
      }
    }
  }
  const chgPct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
  const closes: number[] = (q.close || []).filter((c: unknown) => c != null).map(num);
  return { symbol: meta.symbol || symbol, price, prevClose, chgPct, prior, closes };
}

// --- daily OHLC bars (G3 chart dock) ---------------------------------------
// SAME provider + endpoint family as every quote above (Yahoo v8 chart, free,
// keyless) — the existing pipeline stores daily granularity, so the chart dock
// gets daily bars: 3 months of them for a readable candle count (~64). Its own
// cache key (the 1mo quote fetch stays byte-identical for every other caller);
// 5-minute TTL — daily bars barely move intraday and this halves upstream load.

export type DailyBar = { t: number; o: number; h: number; l: number; c: number };

async function fetchYahooBars(symbol: string): Promise<DailyBar[]> {
  const j = await getJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=3mo`,
  );
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error("no result");
  const ts: number[] = r.timestamp || [];
  const q = r.indicators?.quote?.[0] || {};
  const bars: DailyBar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    // partial bars happen (halts, thin sessions) — only fully-formed candles ship
    if (o == null || h == null || l == null || c == null) continue;
    bars.push({ t: ts[i], o: num(o), h: num(h), l: num(l), c: num(c) });
  }
  return bars;
}

/** Daily candles for an arbitrary symbol — [] when the symbol doesn't resolve. */
export async function getDailyBars(symbol: string): Promise<DailyBar[]> {
  const sym = normalizeYahooSymbol(symbol);
  if (!sym) return [];
  try {
    return await cached(`ybars:${sym}`, 300_000, () => fetchYahooBars(sym));
  } catch {
    return [];
  }
}

// --- crypto ---------------------------------------------------------------
// CoinGecko ids for price/24h/sparkline (one keyless call); Coinbase products for
// OHLC chart candles (keyless, US-friendly).
const CRYPTO: Array<{ id: string; sym: string; cb: string }> = [
  { id: "bitcoin", sym: "BTC", cb: "BTC-USD" },
  { id: "ethereum", sym: "ETH", cb: "ETH-USD" },
  { id: "solana", sym: "SOL", cb: "SOL-USD" },
  { id: "ripple", sym: "XRP", cb: "XRP-USD" },
  { id: "cardano", sym: "ADA", cb: "ADA-USD" },
  { id: "dogecoin", sym: "DOGE", cb: "DOGE-USD" },
  { id: "avalanche-2", sym: "AVAX", cb: "AVAX-USD" },
  { id: "chainlink", sym: "LINK", cb: "LINK-USD" },
];
type CryptoRow = { id: string; sym: string; cb: string; last: number; chgPct: number; spark: number[] };
async function getCrypto(): Promise<CryptoRow[]> {
  return cached("crypto", 45_000, async () => {
    const ids = CRYPTO.map((c) => c.id).join(",");
    const j: any[] = await getJson(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids}&sparkline=true&price_change_percentage=24h`,
    );
    const byId = new Map((Array.isArray(j) ? j : []).map((c) => [c.id, c]));
    return CRYPTO.map((c) => {
      const m = byId.get(c.id);
      return {
        id: c.id,
        sym: c.sym,
        cb: c.cb,
        last: num(m?.current_price),
        chgPct: num(m?.price_change_percentage_24h),
        spark: downsample((m?.sparkline_in_7d?.price as number[]) || [], 48),
      };
    });
  });
}

// --- index / commodity proxies -------------------------------------------
// Scale factors map ETF prices to approximate futures-equivalent levels so a
// trader sees numbers in the right range (NQ ~21k, not QQQ ~530).
//   NQ ≈ QQQ × 40  (QQQ NAV = NDX/40 since launch; NQ converges to NDX at expiry)
//   ES ≈ SPY × 10  (SPY NAV = SPX/10)
//   YM ≈ DIA × 100 (DIA NAV = DJIA/100)
//   GC ≈ GLD × 10  (GLD holds 0.1 troy oz per share)
//   USO has no clean multiplier to CL futures due to roll costs — shown as ETF price
const PROXIES: Array<{ y: string; sym: string; desc: string; scale: number }> = [
  { y: "QQQ", sym: "NQ", desc: "QQQ × 40 est.", scale: 40 },
  { y: "SPY", sym: "ES", desc: "SPY × 10 est.", scale: 10 },
  { y: "DIA", sym: "YM", desc: "DIA × 100 est.", scale: 100 },
  { y: "USO", sym: "USO", desc: "Crude · USO ETF", scale: 1 },
  { y: "GLD", sym: "GC", desc: "GLD × 10 est.", scale: 10 },
];
async function getProxies(): Promise<Quote[]> {
  // No outer cache — each yahooChart is cached per-symbol, so the QQQ here and the
  // QQQ in getLevels read the exact same entry (headline level == watchlist NQ).
  return Promise.all(
    PROXIES.map(async (p) => {
      const c = await yahooChart(p.y);
      return {
        sym: p.sym,
        desc: p.desc,
        last: c.price * p.scale,
        chgPct: c.chgPct,
        proxy: true,
        spark: downsample(c.closes, 24),
        chartSym: p.y,
        kind: "yahoo" as const,
      };
    }),
  );
}

async function getLevels(): Promise<Levels | null> {
  // Derive pivot levels from QQQ, then scale × 40 so levels appear in NQ futures
  // range (~21k) rather than ETF range (~530). Same multiplier as the watchlist NQ
  // row so the price and levels are on the same scale.
  const SCALE = 40;
  const c = await yahooChart("QQQ");
  if (!c.prior) return null;
  const { h, l, c: close } = c.prior;
  const pivot = (h + l + close) / 3;
  return {
    proxy: "NQ · QQQ × 40 est.",
    current: c.price * SCALE,
    resistance: (2 * pivot - l) * SCALE,
    pivot: pivot * SCALE,
    support: (2 * pivot - h) * SCALE,
    onHigh: h * SCALE,
    onLow: l * SCALE,
    above: c.price >= pivot,
  };
}

async function getEcon(): Promise<EconEvent[]> {
  return cached("econ", 30 * 60_000, async () => {
    const list: any[] = await getJson("https://nfs.faireconomy.media/ff_calendar_thisweek.json");
    const today = nowEtDate();
    return (Array.isArray(list) ? list : [])
      .filter((e) => e?.country === "USD" && e?.date && etDate(Date.parse(e.date) / 1000) === today)
      .map((e) => ({
        time: new Date(e.date).toLocaleTimeString("en-US", {
          timeZone: "America/New_York",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
        title: String(e.title || ""),
        impact: String(e.impact || "").toLowerCase(),
      }))
      .slice(0, 8);
  });
}

/** REVIVAL P15 — the whole week's free calendar, raw, cached 30 minutes.
 *  lib/brief parses it. THROWS when the feed didn't answer. */
export async function getEconWeekRaw(): Promise<unknown> {
  return cached("econ-week", 30 * 60_000, () => getJson("https://nfs.faireconomy.media/ff_calendar_thisweek.json"));
}

export type ScreenQuote = { sym: string; price: number; chgPct: number; volume: number; avgVol: number };
type Screeners = { gainers: ScreenQuote[]; losers: ScreenQuote[]; actives: ScreenQuote[] };
async function getScreeners(): Promise<Screeners> {
  return (await getScreenersEntry()).data;
}
/** The screeners WITH the moment they came off the wire (cache hits keep
 *  their original age — fix/quote-age), for surfaces that print an as-of. */
async function getScreenersEntry(): Promise<{ data: Screeners; at: number }> {
  return cachedEntry("screeners", 5 * 60_000, async () => {
    const pull = async (scrId: string): Promise<ScreenQuote[]> => {
      const j = await getJson(
        `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?count=8&scrIds=${scrId}`,
      );
      const quotes: any[] = j?.finance?.result?.[0]?.quotes || [];
      return quotes.map((q) => ({
        sym: String(q.symbol || ""),
        price: num(q.regularMarketPrice),
        chgPct: num(q.regularMarketChangePercent),
        volume: num(q.regularMarketVolume),
        avgVol: num(q.averageDailyVolume3Month),
      }));
    };
    const [gainers, losers, actives] = await Promise.all([
      pull("day_gainers"),
      pull("day_losers"),
      pull("most_actives"),
    ]);
    return { gainers, losers, actives };
  });
}

async function getVix(): Promise<number | null> {
  return cached("vix", 5 * 60_000, async () => (await yahooChart("^VIX")).price);
}

async function getFng(): Promise<{ value: number; label: string } | null> {
  return cached("fng", 30 * 60_000, async () => {
    const j = await getJson("https://api.alternative.me/fng/");
    const d = j?.data?.[0];
    if (!d) return null;
    return { value: num(d.value), label: String(d.value_classification || "") };
  });
}

// --- macro via FRED (FREE KEY required) -----------------------------------
async function getMacro(): Promise<Macro> {
  const key = (process.env.FRED_API_KEY || "").trim();
  // Real FRED keys are 32 alphanumeric chars; reject empty/placeholder keys up front
  // so the gauges show a clear "needs FRED key" instead of a broken value.
  if (key.length < 16) return { t10y2y: null, stress: null, fredAvailable: false };
  return cached("macro", 60 * 60_000, async () => {
    const series = async (id: string): Promise<number | null> => {
      try {
        const j = await getJson(
          `https://api.stlouisfed.org/fred/series/observations?series_id=${id}&api_key=${key}&file_type=json&sort_order=desc&limit=1`,
        );
        const n = Number(j?.observations?.[0]?.value);
        return Number.isFinite(n) ? n : null;
      } catch {
        return null;
      }
    };
    const [t10y2y, stress] = await Promise.all([series("T10Y2Y"), series("STLFSI4")]);
    return { t10y2y, stress, fredAvailable: t10y2y != null || stress != null };
  });
}

const SECTORS: Array<{ etf: string; name: string }> = [
  { etf: "XLK", name: "Technology" },
  { etf: "XLF", name: "Financials" },
  { etf: "XLE", name: "Energy" },
  { etf: "XLV", name: "Health Care" },
  { etf: "XLY", name: "Cons. Disc." },
  { etf: "XLP", name: "Cons. Staples" },
  { etf: "XLI", name: "Industrials" },
  { etf: "XLB", name: "Materials" },
  { etf: "XLU", name: "Utilities" },
  { etf: "XLRE", name: "Real Estate" },
  { etf: "XLC", name: "Comm. Svcs." },
];
// Sector ETF snapshot — keyless Yahoo fetch behind the 15-min cached("sectors")
// entry. (Its /api/intel/desk consumer went with the owner desk.)
export async function getSectors(): Promise<Sector[]> {
  return cached("sectors", 15 * 60_000, async () => {
    const out = await Promise.all(
      SECTORS.map(async (s) => {
        try {
          const c = await yahooChart(s.etf);
          return { name: s.name, etf: s.etf, chgPct: c.chgPct };
        } catch {
          return { name: s.name, etf: s.etf, chgPct: NaN };
        }
      }),
    );
    return out.filter((s) => Number.isFinite(s.chgPct));
  });
}

// --- FLOW · LITE ----------------------------------------------------------
// Real options flow (sweeps, blocks, premium) is a PAID feed. This is an honest
// free stand-in: "unusual volume" among the most-active EQUITIES — today's volume
// vs the 3-month average. It is NOT institutional options flow.
//
// UPGRADE: to swap in real options flow, replace the body of buildFlow() at your
// provider — Unusual Whales / FlowAlgo / CBOE LiveVol — and map to FlowItem[].
export function buildFlow(actives: ScreenQuote[]): FlowItem[] {
  return actives
    .map((a) => ({
      sym: a.sym,
      price: a.price,
      chgPct: a.chgPct,
      volMult: a.avgVol > 0 ? a.volume / a.avgVol : 0,
      volume: a.volume,
      avgVol: a.avgVol,
    }))
    .filter((f) => f.volMult > 0)
    .sort((a, b) => b.volMult - a.volMult)
    .slice(0, 7);
}

/** The flow proxy as one read (revival/p3-options, /api/intel/flow): the rows
 *  buildFlow derives from Yahoo's most-active screener, plus the moment the
 *  screener answered. THROWS when the screener didn't answer (and nothing is
 *  cached) — the route turns that into UNAVAILABLE, never an empty table
 *  (DESIGN_LAWS L11). `screened` is how many most-actives the screener
 *  returned, so a surface can say what the table was drawn from. */
export async function getFlow(): Promise<{ rows: FlowItem[]; asOf: number; screened: number }> {
  const { data, at } = await getScreenersEntry();
  return { rows: buildFlow(data.actives), asOf: at, screened: data.actives.length };
}

/** REVIVAL-P2 — WHAT'S MOVING: the day's top gainers and losers from the
 *  same screener, with its as-of. THROWS when the screener didn't answer. */
export async function getMovers(): Promise<{ gainers: Mover[]; losers: Mover[]; asOf: number }> {
  const { data, at } = await getScreenersEntry();
  const m = (q: ScreenQuote): Mover => ({ sym: q.sym, price: q.price, chgPct: q.chgPct });
  return { gainers: data.gainers.filter((q) => q.sym).slice(0, 5).map(m), losers: data.losers.filter((q) => q.sym).slice(0, 5).map(m), asOf: at };
}

// --- price-chart history (for the main chart widget) ----------------------
const TF_YAHOO: Record<string, { interval: string; range: string }> = {
  "1D": { interval: "5m", range: "1d" },
  // 5m bars across the week — the calendar reaction window needs 5m
  // granularity BEYOND today (Yahoo's 1d range starts at midnight ET, so a
  // prior-evening print loses its bars); same endpoint, additive key.
  "5D": { interval: "5m", range: "5d" },
  "1W": { interval: "30m", range: "5d" },
  "1M": { interval: "1d", range: "1mo" },
};
const TF_CB: Record<string, { gran: number; n: number }> = {
  "1D": { gran: 300, n: 288 },
  "5D": { gran: 300, n: 1440 },
  "1W": { gran: 3600, n: 168 },
  "1M": { gran: 21600, n: 120 },
};
const TF_TTL: Record<string, number> = { "1D": 120_000, "5D": 300_000, "1W": 600_000, "1M": 3_600_000 };

export async function getHistory(sym: string, kind: string, tf: string): Promise<Candle[]> {
  const t = TF_YAHOO[tf] ? tf : "1D";
  const k = kind === "crypto" ? "crypto" : "yahoo";
  return cached(`hist:${k}:${sym}:${t}`, TF_TTL[t], async () => {
    if (k === "crypto") {
      // Coinbase candles: [time(sec), low, high, open, close, volume], newest first.
      const g = TF_CB[t];
      const j: any[] = await getJson(
        `https://api.exchange.coinbase.com/products/${encodeURIComponent(sym)}/candles?granularity=${g.gran}`,
      );
      const rows: Candle[] = (Array.isArray(j) ? j : [])
        .map((r) => ({
          time: num(r[0]),
          low: num(r[1]),
          high: num(r[2]),
          open: num(r[3]),
          close: num(r[4]),
        }))
        .sort((a, b) => a.time - b.time);
      return rows.slice(-g.n);
    }
    const { interval, range } = TF_YAHOO[t];
    const j = await getJson(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${interval}&range=${range}`,
    );
    const r = j?.chart?.result?.[0];
    const ts: number[] = r?.timestamp || [];
    const q = r?.indicators?.quote?.[0] || {};
    const out: Candle[] = [];
    for (let i = 0; i < ts.length; i++) {
      if (q.open?.[i] == null || q.close?.[i] == null) continue;
      out.push({
        time: ts[i],
        open: num(q.open[i]),
        high: num(q.high[i]),
        low: num(q.low[i]),
        close: num(q.close[i]),
        // R2 — same Yahoo payload, previously discarded: volume feeds an
        // honest VWAP (A5-approved reuse; no new source)
        ...(q.volume?.[i] != null ? { volume: num(q.volume[i]) } : {}),
      });
    }
    return out;
  });
}

// --- assembly -------------------------------------------------------------
function buildWatchlist(proxies: Quote[], crypto: CryptoRow[]): Quote[] {
  const cryptoRows: Quote[] = crypto.map((c) => ({
    sym: c.sym,
    desc: "crypto · spot",
    last: c.last,
    chgPct: c.chgPct,
    proxy: false,
    spark: c.spark,
    chartSym: c.cb,
    kind: "crypto" as const,
  }));
  return [...proxies, ...cryptoRows];
}

const fmt = (n: number, dp = 2) =>
  n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;

function buildBriefLine(levels: Levels | null, vix: number | null, fng: { label: string } | null): string {
  if (!levels) return "Markets — feed's warming up; numbers in a moment.";
  const nq = Math.round(levels.current).toLocaleString();
  const where =
    levels.current >= levels.resistance
      ? "pressing resistance"
      : levels.current >= levels.pivot
        ? "holding above the pivot"
        : levels.current >= levels.support
          ? "below pivot, above support"
          : "leaning on support";
  const tail = vix ? ` VIX ${vix.toFixed(1)}${fng ? `, ${fng.label.toLowerCase()}` : ""}.` : "";
  return `NQ ~${nq} (est.), ${where}.${tail}`;
}

function buildSnapshot(
  levels: Levels | null,
  watchlist: Quote[],
  vix: number | null,
  fng: { value: number; label: string } | null,
  macro: Macro,
  sectors: Sector[],
): string {
  const lines: string[] = [];
  lines.push("MARKETS — live, delayed free proxies (NOT the live CME tape):");
  lines.push(
    // COMMAND-BAR era: the model has NO tools and cannot navigate — the bar's
    // command lane does that. Never claim to open or switch anything.
    "When the question is where something is trading, about levels, or \"where's NQ vs my levels\", ANSWER directly from these numbers in your own voice. You cannot open screens or navigate — if a screen is what's wanted, say which bar command shows it (terminal, pit, call, coming, why) instead of claiming to open it.",
  );
  lines.push(
    "CRITICAL: these are the CURRENT live numbers. Use ONLY them for any market price or level. IGNORE any specific market figures you may remember from past conversations — those are stale and wrong (markets move). Never say \"based on our last conversation\" for prices; quote the live values below.",
  );
  lines.push(
    "NOTE ON SCALE: NQ/ES/YM/GC prices below are ETF-proxy estimates (QQQ×40, SPY×10, DIA×100, GLD×10) scaled to futures-equivalent range — NOT the live CME tape. USO is the raw ETF price. % changes are accurate; absolute levels are approximate.",
  );
  if (levels) {
    lines.push(
      `His NQ levels — the daily pivot levels on his desk surface; when he says "my levels" he means THESE: ` +
        `resistance ${fmt(levels.resistance)}, pivot ${fmt(levels.pivot)}, support ${fmt(levels.support)}; ` +
        `prior session high ${fmt(levels.onHigh)}, low ${fmt(levels.onLow)} (PROXY: QQQ×40, daily bar). ` +
        `NQ (${levels.proxy}) is ~${fmt(levels.current)} right now — ${levels.above ? "above" : "below"} the pivot.`,
    );
  }
  const w = (s: string) => watchlist.find((q) => q.sym === s);
  const idx = ["ES", "NQ", "YM", "USO", "GC"].map((s) => (w(s) ? `${s} ${pct(w(s)!.chgPct)}` : null)).filter(Boolean);
  if (idx.length) lines.push(`Index/commodity proxies: ${idx.join(", ")}.`);
  const cr = ["BTC", "ETH"].map((s) => (w(s) ? `${s} ${fmt(w(s)!.last, 0)} (${pct(w(s)!.chgPct)})` : null)).filter(Boolean);
  if (cr.length) lines.push(`Crypto: ${cr.join(", ")}.`);
  if (vix != null) lines.push(`VIX ${vix.toFixed(2)}.`);
  if (fng) lines.push(`Crypto Fear & Greed ${fng.value} (${fng.label}).`);
  if (macro.fredAvailable && macro.t10y2y != null) {
    lines.push(
      `Yield curve (10Y-2Y) ${macro.t10y2y.toFixed(2)}%${macro.t10y2y < 0 ? " — inverted" : ""}` +
        (macro.stress != null ? `; financial stress index ${macro.stress.toFixed(2)}.` : "."),
    );
  }
  if (sectors.length) {
    const sorted = [...sectors].sort((a, b) => b.chgPct - a.chgPct);
    lines.push(
      `Sectors: ${sorted[0].name} leads (${pct(sorted[0].chgPct)}), ${sorted[sorted.length - 1].name} lags (${pct(sorted[sorted.length - 1].chgPct)}).`,
    );
  }
  return "\n\n---\n" + lines.join("\n");
}

export async function getMarkets(): Promise<Markets> {
  const errors: string[] = [];
  const settle = async <T>(label: string, p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : "error"}`);
      return fallback;
    }
  };

  const [crypto, proxies, levels, econ, screeners, vix, fng, macro, sectors] = await Promise.all([
    settle("crypto", getCrypto(), [] as CryptoRow[]),
    settle("quotes", getProxies(), [] as Quote[]),
    settle("levels", getLevels(), null as Levels | null),
    settle("econ", getEcon(), [] as EconEvent[]),
    settle("movers", getScreeners(), { gainers: [], losers: [], actives: [] }),
    settle("vix", getVix(), null as number | null),
    settle("fng", getFng(), null as { value: number; label: string } | null),
    settle("macro", getMacro(), { t10y2y: null, stress: null, fredAvailable: false } as Macro),
    settle("sectors", getSectors(), [] as Sector[]),
  ]);

  const watchlist = buildWatchlist(proxies, crypto);
  const flow = buildFlow(screeners.actives);
  const toMover = (q: ScreenQuote): Mover => ({ sym: q.sym, price: q.price, chgPct: q.chgPct });

  return {
    asOf: new Date().toISOString(),
    watchlist,
    levels,
    econ,
    movers: {
      gainers: screeners.gainers.map(toMover).slice(0, 6),
      losers: screeners.losers.map(toMover).slice(0, 6),
      actives: screeners.actives.map(toMover).slice(0, 6),
    },
    flow,
    vix,
    fng,
    macro,
    sectors,
    briefLine: buildBriefLine(levels, vix, fng),
    snapshot: buildSnapshot(levels, watchlist, vix, fng, macro, sectors),
    errors,
  };
}

export async function getMarketsSnapshot(): Promise<string> {
  try {
    return (await getMarkets()).snapshot || "";
  } catch {
    return "";
  }
}

// R1 A1 — the module-load cache warmer is GONE: it fired six external
// upstreams on every server boot before any request existed. Callers pay the
// first-fetch cost inside their own timeboxes instead.

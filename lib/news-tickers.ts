// NEWS TICKERS (revival/p4-news) — which instruments a headline is about.
// PURE: no fetch, no store, no clock. The headlines route tags rows with it and
// any surface may call it on the client.
//
// Replaces HomeBrief's hard-coded TICKER_WHITELIST regex. A symbol is matched
// from three places, in order of trust:
//   1. a cashtag — "$NVDA" — always, for any symbol the desk knows;
//   2. a bare UPPER-CASE symbol in a sentence-case headline — "NVDA slides";
//   3. a company-name alias — "Nvidia" → NVDA.
// Known symbols = the maintained list below PLUS the live book's instruments,
// so a headline about something the desk is actually calling chips without a
// code change.
//
// FALSE POSITIVES ARE THE FAILURE MODE THAT MATTERS. A chip on the wrong row
// tells a reader the desk thinks a story is about a stock it is not about. So:
//   • symbols that are also English words or common abbreviations ("AI",
//     "ON", "IT", "NOW", "CEO", "GDP") match ONLY as a cashtag — never bare;
//   • bare symbols are case-sensitive and never read from a SHOUTED headline
//     (mostly upper-case), where every word looks like a ticker;
//   • two-letter symbols (GS, MU, ES, NQ) match bare only when the headline is
//     sentence case, same rule — and the ambiguous ones never do;
//   • aliases are exact-case names (plus their all-caps spelling), with guards
//     for the known collisions ("Big Apple", "Amazon rainforest").

/** The maintained list — the ~40 symbols TICKER_WHITELIST carried, plus a few
 *  mega-caps headlines name constantly. Upper-case, canonical desk shorthand. */
export const KNOWN_TICKERS: readonly string[] = [
  "AAPL", "MSFT", "AMZN", "GOOGL", "NVDA", "META", "PLTR", "CRM", "AMD", "AVGO",
  "MU", "SMCI", "JPM", "GS", "BAC", "WFC", "XOM", "CVX", "OXY", "SLB",
  "WMT", "MCD", "NKE", "SBUX", "LLY", "UNH", "PFE", "MRK", "COIN", "MSTR",
  "HOOD", "RIOT", "TSLA", "GME", "AFRM", "UPST", "SPY", "QQQ", "BTC", "ETH",
  "NQ", "ES", "VIX",
  // added p4-news — named in market headlines often enough to earn a chip
  "NFLX", "INTC", "ORCL", "BA", "DIS",
];

/** Symbols that are also words or everyday abbreviations. Never matched bare —
 *  only as "$SYM". Applies to the live book's instruments too: an idea on ON
 *  Semiconductor must not chip every headline containing "ON". */
export const AMBIGUOUS_SYMBOLS: ReadonlySet<string> = new Set([
  "A", "AI", "AN", "AM", "ANY", "ARE", "AT", "BA", "BE", "BIG", "BY", "CAN", "CAR",
  "CEO", "CFO", "CPI", "DO", "EU", "EV", "ET", "ETF", "FED", "FOR", "FUN", "GDP",
  "GO", "HAS", "HE", "IPO", "IS", "IT", "KEY", "LIFE", "LOVE", "LOW", "MAIN", "ME",
  "NEW", "NOW", "ONE", "ON", "OPEN", "OR", "PC", "PM", "PPI", "REAL", "SEE", "SO",
  "TRUE", "TV", "UK", "UN", "US", "USA", "WE", "YOU",
]);

/** Company / asset names → symbol. `re` is matched against the raw headline;
 *  each pattern is exact-case (the name as written, or its all-caps form). */
type Alias = { re: RegExp; ticker: string };

/** name → a pattern matching "Name" and "NAME", word-bounded, possessive ok. */
function nameRe(names: string[], guard: { notBefore?: string; notAfter?: string } = {}): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]");
  const forms = names.flatMap((n) => [esc(n), esc(n.toUpperCase())]);
  const before = guard.notBefore ? `(?<!${guard.notBefore})` : "";
  const after = guard.notAfter ? `(?!${guard.notAfter})` : "";
  return new RegExp(`${before}(?<![A-Za-z0-9])(?:${forms.join("|")})(?![A-Za-z0-9])${after}`);
}

const ALIASES: readonly Alias[] = [
  { re: nameRe(["Nvidia"]), ticker: "NVDA" },
  { re: nameRe(["Apple"], { notBefore: "Big ", notAfter: "s? (?:pie|juice|orchard)" }), ticker: "AAPL" },
  { re: nameRe(["Microsoft"]), ticker: "MSFT" },
  { re: nameRe(["Amazon"], { notAfter: " (?:rainforest|river|basin|jungle)" }), ticker: "AMZN" },
  { re: nameRe(["Alphabet", "Google"]), ticker: "GOOGL" },
  { re: nameRe(["Meta Platforms", "Meta"], { notAfter: "-" }), ticker: "META" },
  { re: nameRe(["Palantir"]), ticker: "PLTR" },
  { re: nameRe(["Salesforce"]), ticker: "CRM" },
  { re: nameRe(["Advanced Micro Devices"]), ticker: "AMD" },
  { re: nameRe(["Broadcom"]), ticker: "AVGO" },
  { re: nameRe(["Micron"]), ticker: "MU" },
  { re: nameRe(["Super Micro", "Supermicro"]), ticker: "SMCI" },
  { re: nameRe(["JPMorgan", "JP Morgan"]), ticker: "JPM" },
  { re: nameRe(["Goldman Sachs", "Goldman"]), ticker: "GS" },
  { re: nameRe(["Bank of America"]), ticker: "BAC" },
  { re: nameRe(["Wells Fargo"]), ticker: "WFC" },
  { re: nameRe(["ExxonMobil", "Exxon Mobil", "Exxon"]), ticker: "XOM" },
  { re: nameRe(["Chevron"]), ticker: "CVX" },
  { re: nameRe(["Occidental Petroleum"]), ticker: "OXY" },
  { re: nameRe(["Schlumberger"]), ticker: "SLB" },
  { re: nameRe(["Walmart"]), ticker: "WMT" },
  { re: nameRe(["McDonald's"]), ticker: "MCD" },
  { re: nameRe(["Nike"]), ticker: "NKE" },
  { re: nameRe(["Starbucks"]), ticker: "SBUX" },
  { re: nameRe(["Eli Lilly"]), ticker: "LLY" },
  { re: nameRe(["UnitedHealth"]), ticker: "UNH" },
  { re: nameRe(["Pfizer"]), ticker: "PFE" },
  { re: nameRe(["Merck"]), ticker: "MRK" },
  { re: nameRe(["Coinbase"]), ticker: "COIN" },
  { re: nameRe(["MicroStrategy"]), ticker: "MSTR" },
  { re: nameRe(["Robinhood"]), ticker: "HOOD" },
  { re: nameRe(["Riot Platforms"]), ticker: "RIOT" },
  { re: nameRe(["Tesla"]), ticker: "TSLA" },
  { re: nameRe(["GameStop"]), ticker: "GME" },
  { re: nameRe(["Bitcoin"]), ticker: "BTC" },
  { re: nameRe(["Ethereum", "Ether"]), ticker: "ETH" },
  { re: nameRe(["Netflix"]), ticker: "NFLX" },
  { re: nameRe(["Intel"]), ticker: "INTC" },
  { re: nameRe(["Oracle"]), ticker: "ORCL" },
  { re: nameRe(["Boeing"]), ticker: "BA" },
  { re: nameRe(["Disney"]), ticker: "DIS" },
  { re: nameRe(["ServiceNow"]), ticker: "NOW" },
];

/** A live-book instrument usable as a symbol: "NVDA", "BRK.B", "BTC-USD".
 *  Free-form instruments ("Nasdaq futures") are not symbols and are skipped. */
const SYMBOL_SHAPE = /^[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,4})?$/;

/** PURE. Normalize a live-book instrument to a matchable symbol, or null. */
export function bookSymbol(instrument: string): string | null {
  const s = instrument.trim().toUpperCase();
  return SYMBOL_SHAPE.test(s) ? s : null;
}

/** PURE. True when a headline is shouted — most of its letters upper-case.
 *  Bare-symbol matching is off there: "STOCKS RIOT AS ..." is not about RIOT. */
export function isShouted(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (letters.length < 12) return false;
  const upper = letters.replace(/[^A-Z]/g, "").length;
  return upper / letters.length > 0.6;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** PURE. The symbols a headline names, upper-case, unique, in order of first
 *  appearance. `book` is the live book's instruments (free-form; non-symbols
 *  are ignored). */
export function matchTickers(text: string, book: readonly string[] = []): string[] {
  if (!text) return [];
  const known = new Set<string>(KNOWN_TICKERS);
  for (const i of book) {
    const s = bookSymbol(i);
    if (s) known.add(s);
  }

  const hits: { at: number; ticker: string }[] = [];
  const shouted = isShouted(text);

  for (const sym of known) {
    const e = escRe(sym);
    // 1. cashtag — explicit, always trusted
    const cash = new RegExp(`(?<![A-Za-z0-9$])\\$${e}(?![A-Za-z0-9])`).exec(text);
    if (cash) hits.push({ at: cash.index, ticker: sym });
    // 2. bare, case-sensitive, never for word-like symbols or shouted text
    if (!shouted && !AMBIGUOUS_SYMBOLS.has(sym)) {
      const bare = new RegExp(`(?<![A-Za-z0-9$.\\-])${e}(?![A-Za-z0-9]|[.\\-][A-Za-z0-9])`).exec(text);
      if (bare) hits.push({ at: bare.index, ticker: sym });
    }
  }
  // 3. names
  for (const a of ALIASES) {
    const m = a.re.exec(text);
    if (m) hits.push({ at: m.index, ticker: a.ticker });
  }

  hits.sort((x, y) => x.at - y.at);
  const out: string[] = [];
  for (const h of hits) if (!out.includes(h.ticker)) out.push(h.ticker);
  return out;
}

/** The slice of a live idea the matcher needs (PublicIdea satisfies it). */
export type BookIdea = { id: string; instrument: string; updatedAt?: number };

/** PURE. The live idea a headline relates to: the first matched ticker that is
 *  in the book. Among several ideas on one instrument, the most recently
 *  updated wins. undefined when none — absent stays absent. */
export function relatedIdeaFor(
  tickers: readonly string[],
  ideas: readonly BookIdea[],
): { id: string; ticker: string } | undefined {
  for (const t of tickers) {
    let best: BookIdea | undefined;
    for (const i of ideas) {
      if (bookSymbol(i.instrument) !== t) continue;
      if (!best || (i.updatedAt ?? 0) > (best.updatedAt ?? 0)) best = i;
    }
    if (best) return { id: best.id, ticker: t };
  }
  return undefined;
}

/** What a tagged headline adds to the wire. `relatedIdeaId` and
 *  `relatedTicker` are ABSENT (no key) when no matched ticker is in the live
 *  book; when present, `relatedTicker` is the chip the idea belongs to. */
export type HeadlineTags = { tickers: string[]; relatedIdeaId?: string; relatedTicker?: string };

/** PURE. Tag rows with their tickers and related live idea. Never mutates. */
export function tagHeadlines<T extends { title: string }>(
  rows: readonly T[],
  ideas: readonly BookIdea[] = [],
): (T & HeadlineTags)[] {
  const book = ideas.map((i) => i.instrument);
  return rows.map((h) => {
    const tickers = matchTickers(h.title, book);
    const related = relatedIdeaFor(tickers, ideas);
    return { ...h, tickers, ...(related ? { relatedIdeaId: related.id, relatedTicker: related.ticker } : {}) };
  });
}

/** PURE. Rows carrying `ticker` — the NewsList filter. null/"" = every row. */
export function filterByTicker<T extends { tickers?: readonly string[] }>(rows: readonly T[], ticker: string | null): T[] {
  if (!ticker) return [...rows];
  const t = ticker.toUpperCase();
  return rows.filter((r) => (r.tickers ?? []).includes(t));
}

/** PURE. Every ticker across rows, most-mentioned first (ties: first seen). */
export function tickerCounts(rows: readonly { tickers?: readonly string[] }[]): { ticker: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) for (const t of r.tickers ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()]
    .map(([ticker, count]) => ({ ticker, count }))
    .sort((a, b) => b.count - a.count);
}

/** Where a ticker chip goes: the related live idea when there is one (the
 *  terminal's existing ?idea=live:<id> deep link), else the terminal on the
 *  symbol. */
export function chipHref(ticker: string, relatedIdeaId?: string): string {
  if (relatedIdeaId) return `/?view=terminal&idea=${encodeURIComponent(`live:${relatedIdeaId}`)}`;
  // REVIVAL P9: a plain ticker opens its own page (/t/SYM)
  if (/^[A-Z]{1,5}$/.test(ticker)) return `/t/${ticker}`;
  return `/?view=terminal&ticker=${encodeURIComponent(ticker)}`;
}

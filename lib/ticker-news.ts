// REVIVAL P20 — MY NEWS. Headlines and company filings for the tickers a
// person cares about, from two free public sources:
//   - Yahoo Finance's search endpoint (news that names the ticker), read on
//     the same cookie + crumb session the options chain uses;
//   - SEC EDGAR's public filing lists (JSON, Atom as a fallback), for 8-K news filings, quarterly
//     and annual reports, insider trade reports and big-stake filings.
// No account, no key, no paid feed. A source that fails is NAMED beside what
// the other one returned (lib/wire), never read as a quiet day.

import { causeOf, wireDown, wireOk, type SourceFailure, type WireRead } from "@/lib/wire";
import { yahooJson } from "@/lib/yahoo-options";
import { isDeskHeadline } from "@/lib/headlines";
import { mergeNews, type NewsItem } from "@/lib/news-items";

import type { TickerNewsRow } from "@/lib/news-items";
export { agoText, mergeNews, type NewsItem, type NewsKind, type TickerNewsRow } from "@/lib/news-items";

export const NEWS_PER_TICKER = 8;
const MAX_TITLE = 200;
const CACHE_MS = 10 * 60_000;
const SEC_TIMEOUT_MS = 6_000;
/** SEC asks automated readers to say who they are. A generic client name;
 *  never a person's contact details. */
const SEC_UA = "AUGUST news reader (august-wiiz.vercel.app)";
/** filings older than this are history, not news */
const FILING_MAX_AGE_MS = 45 * 864e5;
const NEWS_MAX_AGE_MS = 14 * 864e5;

// --- pure parsers (exported for tests) ---------------------------------------

function clean(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const c = Number(n);
      return c > 31 && c < 0x10000 ? String.fromCharCode(c) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

const isHttp = (s: unknown): s is string => typeof s === "string" && /^https:\/\//i.test(s);

/** Index funds: the words a headline uses for them. */
const FUND_WORDS: Record<string, string[]> = {
  SPY: ["S&P 500", "S&P500", "stock market", "Wall Street", "stocks"],
  VOO: ["S&P 500", "S&P500"],
  QQQ: ["Nasdaq", "tech stocks"],
  IWM: ["Russell 2000", "small caps", "small-cap"],
  DIA: ["Dow"],
};

/** Names headlines use that Yahoo's company name doesn't carry. */
const ALIASES: Record<string, string[]> = { GOOGL: ["Google"], GOOG: ["Google"], BRK: ["Berkshire"], META: ["Facebook", "Instagram"] };

const CORP = /\b(?:inc|incorporated|corp|corporation|co|company|ltd|plc|holdings?|group|class [a-z]|common stock|the)\b\.?/gi;

/** PURE. The words a headline would use for this company: the ticker, the
 *  name Yahoo gives it without "Inc." and the like, and its first word. */
export function nameWords(symbol: string, shortName: string | null): string[] {
  const sym = symbol.toUpperCase();
  const words = new Set<string>([sym, ...(FUND_WORDS[sym] ?? []), ...(ALIASES[sym] ?? [])]);
  const name = (shortName ?? "").replace(/[,.]/g, " ").replace(CORP, " ").replace(/\s+/g, " ").trim();
  if (name && !FUND_WORDS[sym]) {
    words.add(name);
    const first = name.split(" ")[0];
    if (first.length >= 3) words.add(first);
  }
  return [...words];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** PURE. Yahoo /v1/finance/search news → items that are about `symbol`:
 *  Yahoo's related-ticker tag isn't enough on its own (it tags market wraps
 *  with every big name), so the headline has to name the company too. */
export function parseYahooNews(body: unknown, symbol: string, now = Date.now(), words: string[] = [symbol]): NewsItem[] {
  const news = (body as { news?: unknown })?.news;
  if (!Array.isArray(news)) return [];
  const sym = symbol.toUpperCase();
  const names = new RegExp(`(?:^|[^A-Za-z0-9])(?:${words.map(escapeRe).join("|")})(?:$|[^A-Za-z0-9])`, "i");
  const out: NewsItem[] = [];
  for (const raw of news) {
    const n = raw as Record<string, unknown>;
    const title = typeof n.title === "string" ? clean(n.title).slice(0, MAX_TITLE) : "";
    if (!title || !isHttp(n.link)) continue;
    const related = Array.isArray(n.relatedTickers) ? n.relatedTickers.map((t) => String(t).toUpperCase()) : null;
    if (related && related.length && !related.includes(sym)) continue;
    if (!names.test(title)) continue;
    if (!isDeskHeadline({ title, link: n.link })) continue;
    const sec = Number(n.providerPublishTime);
    const at = Number.isFinite(sec) && sec > 0 ? sec * 1000 : 0;
    if (at && now - at > NEWS_MAX_AGE_MS) continue;
    const source = typeof n.publisher === "string" && n.publisher.trim() ? clean(n.publisher).slice(0, 60) : "Yahoo Finance";
    out.push({ kind: "news", symbol: sym, title, link: n.link, source, at });
  }
  return out;
}

/** The filing kinds a trader cares about, in plain words. Anything else drops. */
const FORMS: Record<string, string> = {
  "8-K": "Company news filing",
  "10-Q": "Quarterly report",
  "10-K": "Annual report",
  "4": "Insider trade report",
  "SC 13D": "Big stake report",
  "SC 13G": "Big stake report",
  "SCHEDULE 13D": "Big stake report",
  "SCHEDULE 13G": "Big stake report",
  "S-1": "Share sale registration",
  "424B5": "Share sale",
};

/** 8-K item numbers people actually care about */
const ITEMS: Array<[string, string]> = [
  ["2.02", "earnings results"],
  ["1.01", "a major agreement"],
  ["2.01", "a deal closed"],
  ["5.02", "a leadership change"],
  ["2.05", "job cuts or exit costs"],
  ["2.06", "a write-down"],
  ["4.02", "restated results"],
  ["1.03", "bankruptcy"],
  ["3.01", "a listing notice"],
  ["5.07", "a shareholder vote"],
  ["7.01", "an investor update"],
  ["8.01", "other company news"],
];

/** PURE. One plain line for a filing. */
export function filingTitle(form: string, itemsDesc: string): string {
  const base = FORMS[form] ?? form;
  if (form !== "8-K") return `${base} (${form === "4" ? "Form 4" : form})`;
  const found = ITEMS.filter(([n]) => itemsDesc.includes(n)).map(([, w]) => w);
  return found.length ? `8-K: ${found.slice(0, 2).join(" and ")}` : `${base} (8-K)`;
}

/** PURE. SEC EDGAR company Atom feed → filings we keep, newest first.
 *  Insider trade reports are capped at two, so a busy insider week doesn't
 *  bury the company's own news. */
export function parseSecAtom(xml: string, symbol: string, now = Date.now()): NewsItem[] {
  const sym = symbol.toUpperCase();
  const entries = xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  const out: NewsItem[] = [];
  let insiders = 0;
  for (const e of entries) {
    const form = (e.match(/<category[^>]*\bterm="([^"]+)"/i)?.[1] ?? "").trim().toUpperCase();
    if (!(form in FORMS)) continue;
    const href = clean(e.match(/<link[^>]*\bhref="([^"]+)"/i)?.[1] ?? "");
    if (!/^https:\/\/www\.sec\.gov\//i.test(href)) continue;
    const t = Date.parse(clean(e.match(/<updated>([\s\S]*?)<\/updated>/i)?.[1] ?? ""));
    const at = Number.isFinite(t) ? t : 0;
    if (at && now - at > FILING_MAX_AGE_MS) continue;
    if (form === "4") {
      if (insiders >= 2) continue;
      insiders += 1;
    }
    const items = clean(e.match(/<items-desc>([\s\S]*?)<\/items-desc>/i)?.[1] ?? "");
    out.push({ kind: "filing", symbol: sym, title: filingTitle(form, items), link: href, source: "SEC filing", at, form });
  }
  return out.sort((a, b) => b.at - a.at);
}

// --- reads ----------------------------------------------------------------------

async function readYahoo(symbol: string): Promise<WireRead<NewsItem>> {
  const r = await yahooJson(`/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=3&newsCount=20&enableFuzzyQuery=false`);
  if (!r.ok) return wireDown(r.reason);
  const body = r.body as { news?: unknown; quotes?: Array<{ symbol?: string; shortname?: string; longname?: string }> };
  if (!Array.isArray(body?.news)) return wireDown("Yahoo's answer had no news list in it");
  const q = (body.quotes ?? []).find((x) => String(x.symbol ?? "").toUpperCase() === symbol.toUpperCase());
  return wireOk(parseYahooNews(r.body, symbol, Date.now(), nameWords(symbol, q?.shortname ?? q?.longname ?? null)));
}

/** PURE. data.sec.gov submissions JSON → filings we keep, newest first.
 *  Same rules as the Atom feed: known forms only, 45 days, two insider reports. */
export function parseSecSubmissions(body: unknown, symbol: string, now = Date.now()): NewsItem[] {
  const b = body as { cik?: unknown; filings?: { recent?: Record<string, unknown> } };
  const r = b?.filings?.recent;
  const cik = String(b?.cik ?? "").replace(/^0+/, "");
  if (!r || !/^\d+$/.test(cik)) return [];
  const col = (k: string) => (Array.isArray(r[k]) ? (r[k] as unknown[]) : []);
  const forms = col("form");
  const acc = col("accessionNumber");
  const docs = col("primaryDocument");
  const dates = col("filingDate");
  const accepted = col("acceptanceDateTime");
  const items = col("items");
  const sym = symbol.toUpperCase();
  const out: NewsItem[] = [];
  let insiders = 0;
  for (let i = 0; i < forms.length && out.length < 12; i++) {
    const form = String(forms[i] ?? "").trim().toUpperCase();
    if (!(form in FORMS)) continue;
    const a = String(acc[i] ?? "");
    if (!/^[\d-]+$/.test(a)) continue;
    const t = Date.parse(String(accepted[i] ?? "") || `${String(dates[i] ?? "")}T12:00:00Z`);
    const at = Number.isFinite(t) ? t : 0;
    if (!at || now - at > FILING_MAX_AGE_MS) continue;
    if (form === "4") {
      if (insiders >= 2) continue;
      insiders += 1;
    }
    const doc = String(docs[i] ?? "");
    const folder = `https://www.sec.gov/Archives/edgar/data/${cik}/${a.replace(/-/g, "")}/`;
    // a Form 4's primary document is raw XML; the filing's index page reads better
    const link = doc && !/\.xml$/i.test(doc) && /^[\w./-]+$/.test(doc) ? folder + doc.replace(/^.*\//, "") : `${folder}${a}-index.htm`;
    out.push({ kind: "filing", symbol: sym, title: filingTitle(form, String(items[i] ?? "")), link, source: "SEC filing", at, form });
  }
  return out.sort((x, y) => y.at - x.at);
}

const secHeaders = { "User-Agent": SEC_UA, Accept: "application/json" };
let cikMap: { at: number; map: Map<string, number> } | null = null;

/** SEC's ticker → company number list, held a day. */
async function cikFor(symbol: string): Promise<number | null | "down"> {
  if (!cikMap || Date.now() - cikMap.at > 864e5) {
    try {
      const res = await fetch("https://www.sec.gov/files/company_tickers.json", {
        headers: secHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(SEC_TIMEOUT_MS),
      });
      if (!res.ok) return "down";
      const j = (await res.json()) as Record<string, { cik_str?: number; ticker?: string }>;
      const map = new Map<string, number>();
      for (const v of Object.values(j)) if (v?.ticker && v.cik_str) map.set(v.ticker.toUpperCase(), v.cik_str);
      if (!map.size) return "down";
      cikMap = { at: Date.now(), map };
    } catch {
      return "down";
    }
  }
  return cikMap.map.get(symbol.toUpperCase().replace(".", "-")) ?? null;
}

async function readSecAtom(symbol: string): Promise<WireRead<NewsItem>> {
  const url = `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(symbol)}&type=&dateb=&owner=include&count=40&output=atom`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": SEC_UA, Accept: "application/atom+xml" },
      cache: "no-store",
      signal: AbortSignal.timeout(SEC_TIMEOUT_MS),
    });
    if (!res.ok) return wireDown(`SEC answered HTTP ${res.status}`);
    const body = await res.text();
    if (!/<feed[\s>]/i.test(body)) {
      // EDGAR answers an unknown ticker (most ETFs, foreign listings) with an
      // HTML page: no company filings to show, which is a fact, not a failure.
      return /No matching (?:Ticker Symbol|CIK)/i.test(body) ? wireOk([]) : wireDown("SEC answered with no feed in it");
    }
    return wireOk(parseSecAtom(body, symbol));
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return wireDown(timeout ? `SEC gave no answer in ${SEC_TIMEOUT_MS / 1000}s` : causeOf(e));
  }
}

/** Filings from the SEC's JSON list (fast, a year deep); the older Atom feed
 *  only when the ticker list itself can't be read. A ticker the SEC doesn't
 *  list (most funds) has no company filings: an empty answer, not a failure. */
async function readSec(symbol: string): Promise<WireRead<NewsItem>> {
  const cik = await cikFor(symbol);
  if (cik === "down") return readSecAtom(symbol);
  if (cik === null) return wireOk([]);
  try {
    const res = await fetch(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, {
      headers: secHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(SEC_TIMEOUT_MS),
    });
    if (!res.ok) return wireDown(`SEC answered HTTP ${res.status}`);
    return wireOk(parseSecSubmissions(await res.json(), symbol));
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return wireDown(timeout ? `SEC gave no answer in ${SEC_TIMEOUT_MS / 1000}s` : causeOf(e));
  }
}

const _cache = new Map<string, { at: number; read: WireRead<NewsItem> }>();

/** News and filings for one ticker. `unavailable` only when BOTH sources
 *  failed; one down rides as a named failure beside the other's rows. */
export async function readTickerNews(symbol: string, max = NEWS_PER_TICKER): Promise<WireRead<NewsItem>> {
  const sym = symbol.toUpperCase();
  const hit = _cache.get(sym);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.read;

  const [y, s] = await Promise.all([readYahoo(sym), readSec(sym)]);
  const lists: NewsItem[][] = [];
  const failed: SourceFailure[] = [];
  // keep room for up to three filings, so a busy news day doesn't bury them
  const filings = s.state === "ok" ? s.rows.slice(0, 3) : [];
  if (y.state === "ok") lists.push(y.rows.slice(0, Math.max(1, max - filings.length)));
  else failed.push({ source: "Yahoo Finance news", reason: y.reason });
  if (s.state === "ok") lists.push(y.state === "ok" ? filings : s.rows);
  else failed.push({ source: "SEC filings", reason: s.reason });

  const read: WireRead<NewsItem> = lists.length
    ? wireOk(mergeNews(lists, max), failed)
    : wireDown(failed.map((f) => `${f.source}: ${f.reason}`).join("; "));
  // cache only a full answer; a partial or a blackout retries next time
  if (read.state === "ok" && !failed.length) _cache.set(sym, { at: Date.now(), read });
  if (_cache.size > 200) _cache.delete(_cache.keys().next().value as string);
  return read;
}

/** Several tickers at once, four at a time so Yahoo and SEC aren't flooded. */
export async function readNews(symbols: string[]): Promise<TickerNewsRow[]> {
  const out: TickerNewsRow[] = [];
  for (let i = 0; i < symbols.length; i += 4) {
    const chunk = symbols.slice(i, i + 4);
    const reads = await Promise.all(chunk.map((s) => readTickerNews(s)));
    reads.forEach((r, j) =>
      out.push(r.state === "ok" ? { symbol: chunk[j], ok: true, items: r.rows, failed: r.failed } : { symbol: chunk[j], ok: false, reason: r.reason }),
    );
  }
  return out;
}

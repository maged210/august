// REVIVAL P24 — INSIDER BUYS, from SEC EDGAR (free, no key, public record).
// Maged asked for more sources than Yahoo and CNBC. EDGAR is the one free source
// whose terms allow showing it to everyone, also in a paid app: "information
// presented on sec.gov is considered public information and may be copied or
// further distributed". We read the latest Form 4 filings (a company insider
// reporting a trade in their own company's stock) and keep only open-market
// purchases (transaction code P): an officer or director spending their own
// money on the stock. Sales are left out on purpose: insiders sell for many
// reasons (taxes, a house, planned sales), so a sale says little.
// SEC asks for at most 10 requests a second and a User-Agent that names the
// app; we stay well under that and cache the answer at the edge for 30 minutes.

export const SEC_UA = "AUGUST market reader (august-wiiz.vercel.app)";
export const INSIDER_MIN_USD = 25_000;
export const INSIDER_RULES =
  "Form 4 filings from SEC EDGAR, latest first. Kept: open-market purchases (code P) of common stock worth $25,000 or more. Left out: sales, option exercises, grants and gifts. Value = shares × price as filed.";

export type InsiderBuy = {
  symbol: string;
  company: string;
  who: string;
  role: string;
  shares: number;
  price: number;
  value: number;
  tradedOn: string; // YYYY-MM-DD as filed
  filedAt: number; // ms
  link: string; // the filing's index page on sec.gov
};

export type FeedFiling = { acc: string; cik: string; form: string; filedAt: number; link: string; file?: string };

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();

/** PURE. EDGAR "latest filings" Atom feed → one entry per Form 4 filing. EDGAR
 *  lists each filing twice (issuer and reporting owner); we keep the first. */
export function parseCurrentFeed(xml: string): FeedFiling[] {
  const out: FeedFiling[] = [];
  const seen = new Set<string>();
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const form = decode(e.match(/<category[^>]*term="([^"]+)"/)?.[1] ?? "").toUpperCase();
    if (form !== "4") continue;
    const href = e.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? "";
    const parts = href.match(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\/\d+\/([\d-]+)-index\.html?$/);
    if (!parts) continue;
    const acc = parts[2];
    if (seen.has(acc)) continue;
    seen.add(acc);
    const t = Date.parse(decode(e.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] ?? ""));
    out.push({ acc, cik: parts[1], form, filedAt: Number.isFinite(t) ? t : 0, link: href });
  }
  return out;
}

/** PURE. EDGAR full-text search index (JSON, filtered to form 4) → one entry
 *  per filing, with the path of its XML document. This is the same index
 *  sec.gov's own filing search uses; unlike the "latest filings" feed it holds
 *  Form 4s only (that feed's type filter also matches 424B2 and other forms). */
export function parseSearchIndex(body: unknown): FeedFiling[] {
  const hits = (body as { hits?: { hits?: Array<{ _id?: string; _source?: Record<string, unknown> }> } })?.hits?.hits;
  if (!Array.isArray(hits)) return [];
  const out: FeedFiling[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const src = h?._source ?? {};
    const form = String(src.form ?? src.file_type ?? "").toUpperCase();
    if (form !== "4") continue;
    const acc = String(src.adsh ?? "");
    if (!/^\d{10}-\d{2}-\d{6}$/.test(acc) || seen.has(acc)) continue;
    const ciks = Array.isArray(src.ciks) ? (src.ciks as unknown[]).map((c) => String(c).replace(/^0+/, "")) : [];
    const cik = ciks.find((c) => /^\d{1,10}$/.test(c));
    const file = String(h?._id ?? "").split(":")[1] ?? "";
    if (!cik || !/^[\w.-]+\.xml$/i.test(file)) continue;
    seen.add(acc);
    const t = Date.parse(String(src.file_date ?? ""));
    out.push({
      acc,
      cik,
      form,
      filedAt: Number.isFinite(t) ? t : 0,
      link: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, "")}/${acc}-index.htm`,
      file,
    });
  }
  return out;
}

const tag = (xml: string, name: string): string => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  if (!m) return "";
  const v = m[1].match(/<value>([\s\S]*?)<\/value>/);
  return decode(v ? v[1] : m[1].replace(/<[^>]+>/g, ""));
};
const isOn = (v: string) => v === "1" || v.toLowerCase() === "true";

/** "SMITH JOHN A" → "John A Smith" (EDGAR files names last name first). */
export function tidyName(raw: string): string {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return "An insider";
  const title = (w: string) => (w.length <= 2 && /^[A-Z.]+$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase());
  const words = s.split(" ");
  if (words.length < 2 || /\b(LLC|LP|INC|CORP|TRUST|FUND|L\.P\.|CAPITAL|PARTNERS|HOLDINGS)\b/i.test(s)) return s;
  const [last, ...rest] = words;
  return [...rest, last].map(title).join(" ");
}

/** PURE. One Form 4 (the filing's full text, which carries its XML) → the
 *  open-market purchases in it, summed per filing. Null when it holds none. */
export function parseForm4(text: string, filing: { filedAt: number; link: string }): InsiderBuy | null {
  const doc = text.match(/<ownershipDocument>[\s\S]*?<\/ownershipDocument>/)?.[0];
  if (!doc) return null;
  const symbol = tag(doc, "issuerTradingSymbol").toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z][A-Z.-]{0,5}$/.test(symbol) || symbol === "NONE") return null;
  const company = tag(doc, "issuerName");
  const owner = doc.match(/<reportingOwner>[\s\S]*?<\/reportingOwner>/)?.[0] ?? "";
  const who = tidyName(tag(owner, "rptOwnerName"));
  const officerTitle = tag(owner, "officerTitle");
  const role = officerTitle
    ? officerTitle
    : isOn(tag(owner, "isDirector"))
      ? "Director"
      : isOn(tag(owner, "isTenPercentOwner"))
        ? "Owns 10%+"
        : isOn(tag(owner, "isOfficer"))
          ? "Officer"
          : "Insider";

  let shares = 0;
  let value = 0;
  let tradedOn = "";
  const table = doc.match(/<nonDerivativeTable>[\s\S]*?<\/nonDerivativeTable>/)?.[0] ?? "";
  for (const t of table.matchAll(/<nonDerivativeTransaction>([\s\S]*?)<\/nonDerivativeTransaction>/g)) {
    const tx = t[1];
    if (tag(tx, "transactionCode").toUpperCase() !== "P") continue;
    if (tag(tx, "transactionAcquiredDisposedCode").toUpperCase() !== "A") continue;
    const n = Number(tag(tx, "transactionShares").replace(/,/g, ""));
    const p = Number(tag(tx, "transactionPricePerShare").replace(/,/g, ""));
    if (!(n > 0) || !(p > 0)) continue;
    shares += n;
    value += n * p;
    const d = tag(tx, "transactionDate").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > tradedOn) tradedOn = d;
  }
  if (!(shares > 0) || value < INSIDER_MIN_USD) return null;
  return {
    symbol,
    company,
    who,
    role,
    shares: Math.round(shares),
    price: Math.round((value / shares) * 100) / 100,
    value: Math.round(value),
    tradedOn,
    filedAt: filing.filedAt,
    link: filing.link,
  };
}

/** PURE. Biggest first; one row per person per stock. */
export function rankBuys(buys: InsiderBuy[], max = 12): InsiderBuy[] {
  const best = new Map<string, InsiderBuy>();
  for (const b of buys) {
    const k = `${b.symbol}|${b.who}`;
    const had = best.get(k);
    if (!had) best.set(k, { ...b });
    else {
      had.value += b.value;
      had.shares += b.shares;
      had.price = Math.round((had.value / had.shares) * 100) / 100;
      if (b.tradedOn > had.tradedOn) had.tradedOn = b.tradedOn;
    }
  }
  return [...best.values()].sort((a, b) => b.value - a.value).slice(0, max);
}

// ---------------------------------------------------------------- network

const TIMEOUT_MS = 5_000;
const SEARCH_PAGES = [0, 100];
const FEED_PAGES = [0, 100, 200];
const MAX_FILINGS = 60;
const CONCURRENCY = 3;
const HOLD_MS = 30 * 60_000;

/** YYYY-MM-DD in New York, `back` days before `now`. */
function nyDay(now: number, back: number): string {
  return new Date(now - back * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

let held: { at: number; buys: InsiderBuy[]; scanned: number } | null = null;

async function get(url: string, accept: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": SEC_UA, Accept: accept }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

export type InsiderRead = { ok: true; buys: InsiderBuy[]; scanned: number; asOf: number } | { ok: false; reason: string };

export async function readInsiderBuys(): Promise<InsiderRead> {
  if (held && Date.now() - held.at < HOLD_MS) return { ok: true, buys: held.buys, scanned: held.scanned, asOf: held.at };
  // 1) SEC's filing search: Form 4s only, newest days first (4 days covers a weekend).
  const now = Date.now();
  const search = await Promise.all(
    SEARCH_PAGES.map((from) =>
      get(`https://efts.sec.gov/LATEST/search-index?forms=4&dateRange=custom&startdt=${nyDay(now, 4)}&enddt=${nyDay(now, 0)}&from=${from}`, "application/json"),
    ),
  );
  let found: FeedFiling[] = search.flatMap((p) => {
    if (!p) return [];
    try {
      return parseSearchIndex(JSON.parse(p));
    } catch {
      return [];
    }
  });
  // 2) Fallback: the "latest filings" feed.
  if (!found.length) {
    const pages = await Promise.all(
      FEED_PAGES.map((start) =>
        get(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=4&owner=include&start=${start}&count=100&output=atom`, "application/atom+xml"),
      ),
    );
    found = pages.flatMap((p) => (p ? parseCurrentFeed(p) : []));
  }
  if (!found.length) {
    return held ? { ok: true, buys: held.buys, scanned: held.scanned, asOf: held.at } : { ok: false, reason: "SEC EDGAR didn't answer" };
  }
  const seen = new Set<string>();
  const filings = found
    .filter((f) => (seen.has(f.acc) ? false : (seen.add(f.acc), true)))
    .sort((a, b) => b.filedAt - a.filedAt)
    .slice(0, MAX_FILINGS);

  const buys: InsiderBuy[] = [];
  let next = 0;
  let scanned = 0;
  const worker = async () => {
    while (next < filings.length) {
      const f = filings[next++];
      const base = `https://www.sec.gov/Archives/edgar/data/${f.cik}/${f.acc.replace(/-/g, "")}`;
      const txt = await get(f.file ? `${base}/${f.file}` : `${base}/${f.acc}.txt`, f.file ? "application/xml" : "text/plain");
      if (txt) {
        scanned += 1;
        const b = parseForm4(txt, f);
        if (b) buys.push(b);
      }
      await new Promise((r) => setTimeout(r, 350)); // 3 readers with a pause each: well under SEC's 10 a second
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (!scanned) return held ? { ok: true, buys: held.buys, scanned: held.scanned, asOf: held.at } : { ok: false, reason: "SEC EDGAR didn't send the filings" };
  held = { at: Date.now(), buys: rankBuys(buys), scanned };
  return { ok: true, buys: held.buys, scanned, asOf: held.at };
}

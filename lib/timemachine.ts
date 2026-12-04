// REVIVAL P19 — TIME MACHINE. "If you'd put $1,000 into NVDA on the day of the
// COVID low, you'd have $X today." Pick a ticker and a date; August reads the
// close on that day (or the first trading day after it) and today's price
// from Yahoo's free chart, and shows the growth with the path in between.
//
// HONESTY: split-adjusted closes; dividends are NOT included (said on the
// card). Delayed prices. History, not a forecast and not advice.
//
// PURE: growthOf, firstCloseOnOrAfter, normalizeTmSymbol, presetDates,
// validTmDate, fmtMoney. readTimeMachine fetches.

export type TmPoint = { t: number; c: number };
export type TmResult = {
  symbol: string;
  /** the display name of the instrument, when Yahoo gave one */
  name: string | null;
  asked: string;
  /** the trading day actually used for "then" (YYYY-MM-DD) */
  fromDay: string;
  thenPrice: number;
  nowPrice: number;
  amount: number;
  value: number;
  pct: number;
  multiple: number;
  /** monthly closes from then to now, oldest first, for the chart */
  path: number[];
  /** set when the ticker started trading well after the asked date */
  startedLater: boolean;
  asOf: number;
};

export const TM_AMOUNT = 1000;
export const TM_NOTE = "Split-adjusted closes. Dividends not included. Delayed prices. History, not a forecast.";
export const TM_MIN_DATE = "1985-01-01";

const CRYPTO: Record<string, string> = { BTC: "BTC-USD", ETH: "ETH-USD", SOL: "SOL-USD", DOGE: "DOGE-USD", XRP: "XRP-USD" };

/** PURE. A ticker as Yahoo spells it, or null. BTC → BTC-USD. */
export function normalizeTmSymbol(raw: unknown): { display: string; yahoo: string } | null {
  const s = String(raw ?? "").trim().toUpperCase();
  if (CRYPTO[s]) return { display: s, yahoo: CRYPTO[s] };
  if (!/^[A-Z]{1,5}(\.[A-Z])?$/.test(s)) return null;
  return { display: s, yahoo: s.replace(".", "-") };
}

const ymd = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** PURE. A YYYY-MM-DD between TM_MIN_DATE and yesterday, or null. */
export function validTmDate(raw: unknown, now: number): string | null {
  const s = String(raw ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T12:00:00Z`);
  if (!Number.isFinite(t) || ymd(t) !== s) return null;
  if (s < TM_MIN_DATE || s >= ymd(now)) return null;
  return s;
}

/** PURE. The quick picks, with dates relative to `now`. */
export function presetDates(now: number): Array<{ id: string; label: string; date: string }> {
  const d = new Date(now);
  const yearsAgo = (n: number) => {
    const x = new Date(Date.UTC(d.getUTCFullYear() - n, d.getUTCMonth(), d.getUTCDate(), 12));
    return x.toISOString().slice(0, 10);
  };
  return [
    { id: "1y", label: "1 year ago", date: yearsAgo(1) },
    { id: "5y", label: "5 years ago", date: yearsAgo(5) },
    { id: "covid", label: "COVID low", date: "2020-03-23" },
    { id: "10y", label: "10 years ago", date: yearsAgo(10) },
    { id: "iphone", label: "First iPhone", date: "2007-06-29" },
  ];
}

/** PURE. The first point on or after `day`. */
export function firstCloseOnOrAfter(points: readonly TmPoint[], day: string): TmPoint | null {
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    if (p.c > 0 && ymd(p.t * 1000) >= day) return p;
  }
  return null;
}

/** PURE. What `amount` became. */
export function growthOf(thenPrice: number, nowPrice: number, amount = TM_AMOUNT): { value: number; pct: number; multiple: number } | null {
  if (!(thenPrice > 0) || !(nowPrice > 0)) return null;
  const multiple = nowPrice / thenPrice;
  return { value: Math.round(amount * multiple * 100) / 100, pct: Math.round((multiple - 1) * 10000) / 100, multiple: Math.round(multiple * 100) / 100 };
}

/** PURE. $1,234 or $1.2M. */
export function fmtMoney(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

// ── server ───────────────────────────────────────────────────────────────────

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
const cache = new Map<string, { at: number; r: TmRead }>();
const TTL = 30 * 60_000;

export type TmRead = { ok: true; result: TmResult } | { ok: false; reason: string };

async function chart(yahoo: string, qs: string): Promise<{ points: TmPoint[]; name: string | null; price: number | null } | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8_000);
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahoo)}?${qs}`, {
      headers: { "User-Agent": UA },
      cache: "no-store",
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { chart?: { result?: Array<Record<string, any>> } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = j?.chart?.result?.[0];
    if (!r) return null;
    const ts: number[] = r.timestamp ?? [];
    const cl: Array<number | null> = r.indicators?.quote?.[0]?.close ?? [];
    const points: TmPoint[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = cl[i];
      if (c != null && Number.isFinite(c) && c > 0) points.push({ t: ts[i], c });
    }
    const name = typeof r.meta?.longName === "string" ? r.meta.longName : typeof r.meta?.shortName === "string" ? r.meta.shortName : null;
    const price = Number(r.meta?.regularMarketPrice);
    return { points, name, price: Number.isFinite(price) && price > 0 ? price : null };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** $1,000 into `symbol` on `day`, worth what today. Never throws. */
export async function readTimeMachine(symbolRaw: unknown, dayRaw: unknown, now: number = Date.now()): Promise<TmRead> {
  const sym = normalizeTmSymbol(symbolRaw);
  if (!sym) return { ok: false, reason: "Type a ticker like NVDA." };
  const day = validTmDate(dayRaw, now);
  if (!day) return { ok: false, reason: `Pick a date between ${TM_MIN_DATE.slice(0, 4)} and yesterday.` };
  const key = `${sym.yahoo}|${day}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL) return hit.r;

  const p1 = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000) - 3 * 86_400;
  const [start, months] = await Promise.all([
    chart(sym.yahoo, `interval=1d&period1=${p1}&period2=${p1 + 20 * 86_400}`),
    chart(sym.yahoo, `interval=1mo&period1=${p1}&period2=${Math.floor(now / 1000)}`),
  ]);
  let r: TmRead;
  const first = start ? firstCloseOnOrAfter(start.points, day) : null;
  // listed after the asked date: start from its first month instead
  const startedLater = !first && !!months?.points.length;
  const then = first ?? (months?.points.length ? [...months.points].sort((a, b) => a.t - b.t)[0] : null);
  const nowPrice = months?.price ?? start?.price ?? null;
  const g = then && nowPrice ? growthOf(then.c, nowPrice) : null;
  if (!then || !nowPrice || !g) {
    r = { ok: false, reason: `No price history for ${sym.display} around then.` };
  } else {
    // start the line at the "then" close, then each month end after it
    const path = [then.c, ...(months?.points ?? []).filter((p) => p.t > then.t).map((p) => p.c)];
    r = {
      ok: true,
      result: {
        symbol: sym.display,
        name: months?.name ?? start?.name ?? null,
        asked: day,
        fromDay: ymd(then.t * 1000),
        thenPrice: Math.round(then.c * 100) / 100,
        nowPrice: Math.round(nowPrice * 100) / 100,
        amount: TM_AMOUNT,
        ...g,
        path: [...path.slice(0, -1), nowPrice],
        startedLater,
        asOf: now,
      },
    };
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: now, r });
  return r;
}

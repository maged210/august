// REVIVAL P19 — WATCHLIST RADAR. For each ticker someone follows, August looks
// for the few things worth a tap on the shoulder, and says each in one line:
//
//   earnings   it reports within the next few days; the move its options
//              price in (lib/earnings expectedMove), and whether the date is
//              Yahoo's estimate
//   options    contracts trading far above their open interest (the existing
//              unusual-options read, lib/unusual-options)
//   move       today's move is at least 2.5× a normal day and at least 3%
//   high/low   the price is beyond every close of the past month
//
// Congress trades are NOT a signal here: the free House index lists who filed,
// not which tickers (lib/congress), so a ticker can't be matched honestly.
//
// Everything is DELAYED free data (Yahoo quotes and options). The cron checks
// a few set times a trading day (vercel.json), never minute by minute.
//
// PURE: radarSignals, composeRadarPush, whenLabel. scanRadar fetches.

import type { ExpectedMove } from "./earnings";
import { changeWhen } from "./brief";
import type { UnusualRow } from "./unusual-options";

export type RadarKind = "earnings" | "options" | "move" | "high" | "low";

export type RadarSignal = {
  kind: RadarKind;
  symbol: string;
  /** short headline, no ticker */
  title: string;
  /** one plain sentence */
  body: string;
  /** higher first */
  rank: number;
};

export type RadarInput = {
  symbol: string;
  now: number;
  price: number | null;
  chgPct: number | null;
  /** daily closes, oldest first; the last one may be today's forming close */
  closes: readonly number[];
  earningsAt: number | null;
  earningsEstimated: boolean;
  move: ExpectedMove | null;
  unusual: readonly UnusualRow[];
};

export const RADAR_RULES =
  "Earnings: a report in the next 4 days, with the move the options price in. Options: contracts with 2+ days left trading at least 2× their open interest (at least 500 traded). Big move: today's move is at least 2.5× a normal day and at least 3%. New high or low: past every close of the last month. Delayed data.";

export const EARNINGS_DAYS = 4;
export const MOVE_MULT = 2.5;
export const MOVE_MIN_PCT = 3;
export const RANGE_DAYS = 20;
export const RADAR_MIN_DTE = 2;
export const RADAR_MIN_VOL_OI = 2;

const DAY = 86_400_000;

function etYmd(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
function ymdDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
}

/** PURE. "today", "tomorrow" or a weekday like "Monday", in New York time. */
export function whenLabel(at: number, now: number): string {
  const d = ymdDiff(etYmd(now), etYmd(at));
  if (d <= 0) return "today";
  if (d === 1) return "tomorrow";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long" }).format(new Date(at));
}

/** PURE. Before the open, after the close, or no time given. */
export function sessionOf(at: number): "before the open" | "after the close" | null {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(new Date(at));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? NaN) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? NaN);
  if (!Number.isFinite(h)) return null;
  const mins = h * 60 + (Number.isFinite(m) ? m : 0);
  if (mins === 0) return null; // a bare date, no time of day
  if (mins < 9 * 60 + 30) return "before the open";
  if (mins >= 16 * 60) return "after the close";
  return null;
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}
const pct = (n: number) => `${Math.abs(n).toFixed(1)}%`;
const usd = (n: number) => `$${n >= 100 ? n.toFixed(0) : n.toFixed(2)}`;

/** PURE. The typical (median) size of a daily move, from closes before today.
 *  The median keeps one wild day from making every later move look normal. */
/** "2026-12-11" to "Dec 11"; anything else passes through */
export function shortDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function normalDay(closes: readonly number[]): number | null {
  const c = closes.filter((x) => Number.isFinite(x) && x > 0);
  if (c.length < 6) return null;
  const m: number[] = [];
  for (let i = 1; i < c.length; i++) m.push(Math.abs(c[i] / c[i - 1] - 1) * 100);
  m.sort((a, b) => a - b);
  const h = Math.floor(m.length / 2);
  return m.length % 2 ? m[h] : (m[h - 1] + m[h]) / 2;
}

/** PURE. Every signal for one ticker, most important first. */
export function radarSignals(i: RadarInput): RadarSignal[] {
  const out: RadarSignal[] = [];
  const sym = i.symbol;

  if (i.earningsAt != null && i.earningsAt >= i.now - 12 * 3600_000) {
    const days = ymdDiff(etYmd(i.now), etYmd(i.earningsAt));
    if (days >= 0 && days <= EARNINGS_DAYS) {
      const when = whenLabel(i.earningsAt, i.now);
      const sess = sessionOf(i.earningsAt);
      const est = i.earningsEstimated ? " (date is an estimate)" : "";
      const mv = i.move ? ` Options price in a move of about ${pct(i.move.movePct)} either way.` : "";
      out.push({
        kind: "earnings",
        symbol: sym,
        title: `reports ${when}`,
        body: `${sym} reports ${when}${sess ? ` ${sess}` : ""}${est}.${mv}`,
        rank: days <= 1 ? 40 : 30,
      });
    }
  }

  // same-day and next-day contracts trade huge on any given day (0DTE), so
  // only contracts with a few days left and at least 2× their open interest
  const unusual = i.unusual.filter((u) => u.dte >= RADAR_MIN_DTE && u.volOi != null && u.volOi >= RADAR_MIN_VOL_OI);
  if (unusual.length) {
    const top = unusual[0];
    const kind = top.right === "C" ? "calls" : "puts";
    const prem = top.premium != null ? `, about ${money(top.premium)}` : "";
    const ratio = top.volOi != null && top.volOi >= 1.5 ? ` That's ${top.volOi.toFixed(1)}× the open interest.` : "";
    const more = unusual.length > 1 ? ` ${unusual.length - 1} more flagged.` : "";
    out.push({
      kind: "options",
      symbol: sym,
      title: `unusual ${kind}`,
      body: `$${top.strike} ${kind} for ${shortDay(top.expiry)}: ${top.volume.toLocaleString("en-US")} contracts traded${prem}.${ratio}${more}`,
      rank: 35,
    });
  }

  const closes = i.closes.filter((x) => Number.isFinite(x) && x > 0);
  const prior = closes.slice(0, -1);
  if (i.chgPct != null && Number.isFinite(i.chgPct)) {
    const nd = normalDay(prior);
    const a = Math.abs(i.chgPct);
    if (nd != null && nd > 0 && a >= MOVE_MIN_PCT && a >= MOVE_MULT * nd) {
      const x = a / nd;
      const dayWord = changeWhen(i.now);
      out.push({
        kind: "move",
        symbol: sym,
        title: `${i.chgPct >= 0 ? "up" : "down"} ${pct(i.chgPct)} ${dayWord}`,
        body: `${sym} ${dayWord === "today" ? "is" : "was"} ${i.chgPct >= 0 ? "up" : "down"} ${pct(i.chgPct)} ${dayWord === "today" ? "today" : `on ${dayWord}`}, about ${x.toFixed(1)}× a normal day (${nd.toFixed(1)}%).`,
        rank: 30,
      });
    }
  }

  const window = prior.slice(-RANGE_DAYS);
  if (i.price != null && i.price > 0 && window.length >= 15) {
    const hi = Math.max(...window);
    const lo = Math.min(...window);
    if (i.price > hi) {
      out.push({ kind: "high", symbol: sym, title: "new 1-month high", body: `${sym} is at ${usd(i.price)}, above every close of the past month (top was ${usd(hi)}).`, rank: 20 });
    } else if (i.price < lo) {
      out.push({ kind: "low", symbol: sym, title: "new 1-month low", body: `${sym} is at ${usd(i.price)}, below every close of the past month (bottom was ${usd(lo)}).`, rank: 20 });
    }
  }

  return out.sort((a, b) => b.rank - a.rank);
}

/** PURE. One push for one ticker's new signals, or null. */
export function composeRadarPush(symbol: string, signals: readonly RadarSignal[]): { title: string; body: string; url: string; tag: string } | null {
  if (!signals.length) return null;
  const [top, ...rest] = signals;
  const also = rest.length ? ` Also: ${rest.map((s) => s.title).join(", ")}.` : "";
  return {
    title: `${symbol}: ${top.title}`,
    body: `${top.body}${also} Delayed data.`,
    url: `/t/${encodeURIComponent(symbol)}`,
    tag: `radar-${symbol}`,
  };
}

// ── server ───────────────────────────────────────────────────────────────────

export type RadarRow =
  | { symbol: string; ok: true; price: number | null; chgPct: number | null; signals: RadarSignal[] }
  | { symbol: string; ok: false; reason: string };

type Facts = { earningsAt: number | null; estimated: boolean };
const factsCache = new Map<string, { at: number; f: Facts }>();
const FACTS_TTL = 10 * 60_000;

/** Earnings dates for any tickers, from Yahoo's quote list. Never throws. */
async function readFacts(symbols: readonly string[], now: number): Promise<Map<string, Facts>> {
  const out = new Map<string, Facts>();
  const need: string[] = [];
  for (const s of symbols) {
    const hit = factsCache.get(s);
    if (hit && now - hit.at < FACTS_TTL) out.set(s, hit.f);
    else need.push(s);
  }
  if (!need.length) return out;
  try {
    const { yahooJson } = await import("./yahoo-options");
    const { parseBoardQuotes } = await import("./market-board");
    const fields = "symbol,shortName,regularMarketPrice,regularMarketChangePercent,earningsTimestamp,earningsTimestampStart,earningsTimestampEnd,isEarningsDateEstimate";
    const r = await yahooJson(`/v7/finance/quote?symbols=${encodeURIComponent(need.join(","))}&fields=${fields}`);
    if (r.ok) {
      for (const row of parseBoardQuotes(r.body, need, now) ?? []) {
        const f = { earningsAt: row.earningsAt, estimated: row.earningsEstimated };
        out.set(row.symbol, f);
        factsCache.set(row.symbol, { at: now, f });
      }
    }
  } catch (e) {
    console.error("[radar] facts:", e);
  }
  return out;
}

/** Every ticker's signals. Never throws; a ticker that can't be read says why. */
export async function scanRadar(symbols: readonly string[], now: number = Date.now()): Promise<RadarRow[]> {
  const { getOptionChain } = await import("./options-chain");
  const { getQuoteWithSpark } = await import("./markets");
  const { expectedMove, etDay } = await import("./earnings");
  const { scoreUnusual, chainHasVolume } = await import("./unusual-options");
  const facts = await readFacts(symbols, now);
  const out: RadarRow[] = new Array(symbols.length);
  let n = 0;
  const worker = async () => {
    while (n < symbols.length) {
      const idx = n++;
      const symbol = symbols[idx];
      try {
        const [q, chain] = await Promise.all([getQuoteWithSpark(symbol).catch(() => null), getOptionChain(symbol)]);
        if (!q && !chain.ok) {
          out[idx] = { symbol, ok: false, reason: "no price or options read for it just now" };
          continue;
        }
        const f = facts.get(symbol) ?? { earningsAt: null, estimated: false };
        const move = chain.ok && f.earningsAt != null ? expectedMove(chain.chain, etDay(f.earningsAt)) : null;
        const unusual = chain.ok && chainHasVolume(chain.chain) ? scoreUnusual(chain.chain, now) : [];
        out[idx] = {
          symbol,
          ok: true,
          price: q?.price ?? null,
          chgPct: q ? Math.round(q.chgPct * 100) / 100 : null,
          signals: radarSignals({
            symbol,
            now,
            price: q?.price ?? null,
            chgPct: q?.chgPct ?? null,
            closes: q?.closes ?? [],
            earningsAt: f.earningsAt,
            earningsEstimated: f.estimated,
            move,
            unusual,
          }),
        };
      } catch (e) {
        console.error(`[radar] ${symbol}:`, e);
        out[idx] = { symbol, ok: false, reason: "the read failed" };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, symbols.length) }, worker));
  return out;
}

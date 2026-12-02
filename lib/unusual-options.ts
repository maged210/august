// REVIVAL P9 — UNUSUAL OPTIONS ACTIVITY. Contracts trading far more today than
// they normally hold open, read from the free DELAYED chain (Yahoo by default) (lib/options-
// chain). Every row says DELAYED, and every number is either the source's own
// (volume, open interest, prices) or CALCULATED here (the ratio, the premium).
//
// WHAT THIS IS NOT: real-time flow. A delayed public chain has no trade prints,
// so it cannot tell a buyer from a seller, a sweep from a block, or the exact
// premium paid. Rows say "side unknown" and premium is an ESTIMATE (volume ×
// mid × 100). A paid real-time source plugs in at the ActivitySource seam
// below (FLOW_PROVIDER), replacing cboeDelayedSource without touching a card.
//
// PURE: scoreUnusual, summarizeActivity, dteOf. The runner fetches.

import { chainSource, getOptionChain } from "@/lib/options-chain";
import type { ChainResult, OptionChain, OptionRight } from "@/lib/options-ideas";
import { CORE_UNIVERSE } from "@/lib/ai-ideas";

export const UNUSUAL_LABEL = "DELAYED";
/** the configured chain source's name (Yahoo by default; see lib/options-chain) */
export const UNUSUAL_SOURCE = chainSource().name;
export const UNUSUAL_RULE =
  "unusual = today's volume at least 500 contracts and above the open interest, or an estimated premium of $1M or more";
export const PREMIUM_FORMULA = "estimated premium = volume × mid price × 100 (side unknown on delayed data)";

/** thresholds — exported so the tests and the page say the same thing */
export const MIN_VOLUME = 500;
export const MIN_VOL_OI = 1;
export const BIG_PREMIUM = 1_000_000;
export const MAX_DTE = 120;
export const PER_SYMBOL = 3;

export type UnusualRow = {
  symbol: string;
  right: OptionRight;
  strike: number;
  expiry: string;
  dte: number;
  volume: number;
  /** null when the source gave no open interest */
  oi: number | null;
  /** volume ÷ open interest, null when OI is 0 or absent */
  volOi: number | null;
  /** mid of bid/ask, else last trade */
  price: number | null;
  /** CALCULATED estimate, null without a price */
  premium: number | null;
  /** strike vs the underlying: + above, − below, null without a price */
  moneyness: number | null;
  /** short plain-English reason it was flagged */
  why: string;
};

const DAY = 86_400_000;

/** PURE. Calendar days from `now` to a YYYY-MM-DD expiry (New York close ≈
 *  the date itself; a same-day expiry is 0). */
export function dteOf(expiry: string, now: number): number {
  const t = Date.parse(`${expiry}T21:00:00Z`);
  if (!Number.isFinite(t)) return -1;
  return Math.max(0, Math.round((t - now) / DAY));
}

function mid(bid: number | null, ask: number | null, last: number | undefined): number | null {
  if (bid != null && ask != null && ask > 0 && ask >= bid) return (bid + ask) / 2;
  if (last != null && last > 0) return last;
  return null;
}

/** PURE. The chain's unusual contracts, biggest estimated premium first, at
 *  most `max`. A chain whose quotes carry no volume at all yields [] (the
 *  caller says so — it is not "nothing unusual"). */
export function scoreUnusual(chain: OptionChain, now: number, max = PER_SYMBOL): UnusualRow[] {
  const rows: UnusualRow[] = [];
  for (const q of chain.quotes) {
    const volume = q.volume;
    if (volume == null || volume < MIN_VOLUME) continue;
    const dte = dteOf(q.expiry, now);
    if (dte < 0 || dte > MAX_DTE) continue;
    const oi = q.oi ?? null;
    const volOi = oi && oi > 0 ? volume / oi : null;
    const price = mid(q.bid, q.ask, q.last);
    const premium = price != null ? Math.round(volume * price * 100) : null;
    const overOi = oi === 0 || (volOi != null && volOi > MIN_VOL_OI);
    const big = premium != null && premium >= BIG_PREMIUM;
    if (!overOi && !big) continue;
    const moneyness = chain.underlying ? (q.strike - chain.underlying) / chain.underlying : null;
    const why =
      oi === 0
        ? "new position: no open interest before today"
        : volOi != null && volOi > MIN_VOL_OI
          ? `volume is ${volOi >= 10 ? Math.round(volOi) : volOi.toFixed(1)}× open interest`
          : "large estimated premium";
    rows.push({
      symbol: chain.symbol,
      right: q.right,
      strike: q.strike,
      expiry: q.expiry,
      dte,
      volume,
      oi,
      volOi,
      price,
      premium,
      moneyness,
      why,
    });
  }
  rows.sort((a, b) => (b.premium ?? 0) - (a.premium ?? 0) || b.volume - a.volume);
  return rows.slice(0, max);
}

/** PURE. Whether a chain carries activity fields at all. */
export function chainHasVolume(chain: OptionChain): boolean {
  return chain.quotes.some((q) => q.volume != null);
}

/** PURE. Call vs put tilt of the flagged rows by estimated premium — a lean,
 *  not a direction (side is unknown on delayed data). */
export function summarizeActivity(rows: readonly UnusualRow[]): { calls: number; puts: number; lean: "calls" | "puts" | "mixed" | null } {
  let calls = 0;
  let puts = 0;
  for (const r of rows) {
    const p = r.premium ?? 0;
    if (r.right === "C") calls += p;
    else puts += p;
  }
  if (calls + puts === 0) return { calls, puts, lean: null };
  const share = calls / (calls + puts);
  return { calls, puts, lean: share >= 0.65 ? "calls" : share <= 0.35 ? "puts" : "mixed" };
}

/** PURE. A clean ticker list for the feed: plain A–Z, deduped, capped. */
export function activityUniverse(extra: readonly string[] = [], cap = 16): string[] {
  const out: string[] = [];
  for (const s of [...CORE_UNIVERSE, ...extra]) {
    const t = String(s ?? "").trim().toUpperCase();
    if (/^[A-Z]{1,5}$/.test(t) && !out.includes(t)) out.push(t);
    if (out.length >= cap) break;
  }
  return out;
}

// ── the source seam ─────────────────────────────────────────────────────────

export type ActivitySource = {
  name: string;
  label: string;
  chain(symbol: string): Promise<ChainResult>;
};

/** the free default: the configured delayed chain (Yahoo unless OPTIONS_PROVIDER=cboe).
 *  The export keeps its first name so callers and tests stay put. */
export const cboeDelayedSource: ActivitySource = {
  name: UNUSUAL_SOURCE,
  label: UNUSUAL_LABEL,
  chain: getOptionChain,
};

/** FLOW_PROVIDER picks the source. Only "cboe-delayed" (the default) exists
 *  today; a paid real-time feed is added here, never in a component. */
export function activitySource(env: Record<string, string | undefined> = process.env): ActivitySource {
  const p = (env.FLOW_PROVIDER ?? "").trim().toLowerCase();
  if (p === "" || p === "cboe-delayed") return cboeDelayedSource;
  console.error(`[unusual] FLOW_PROVIDER="${p}" is not wired; using the free delayed feed`);
  return cboeDelayedSource;
}

export type ChainTotals = {
  /** CALCULATED estimate: Σ volume × mid × 100 over calls (puts) out to MAX_DTE days */
  callPremium: number;
  putPremium: number;
  callVolume: number;
  putVolume: number;
  /** contracts the unusual rule flags on this chain */
  flagged: number;
};

/** PURE. Today's estimated money in calls vs puts across the whole chain
 *  (same premium estimate as the rows: volume × mid × 100). */
export function chainTotals(chain: OptionChain, now: number): ChainTotals {
  const t: ChainTotals = { callPremium: 0, putPremium: 0, callVolume: 0, putVolume: 0, flagged: 0 };
  for (const q of chain.quotes) {
    const v = q.volume;
    if (v == null || v <= 0) continue;
    const dte = dteOf(q.expiry, now);
    if (dte < 0 || dte > MAX_DTE) continue;
    const p = mid(q.bid, q.ask, q.last);
    const prem = p != null ? v * p * 100 : 0;
    if (q.right === "C") {
      t.callPremium += prem;
      t.callVolume += v;
    } else {
      t.putPremium += prem;
      t.putVolume += v;
    }
  }
  t.callPremium = Math.round(t.callPremium);
  t.putPremium = Math.round(t.putPremium);
  t.flagged = scoreUnusual(chain, now, Number.MAX_SAFE_INTEGER).length;
  return t;
}

/** the share of estimated premium that must sit on one side to call a lean */
export const LEAN_SHARE = 0.6;
export const LEAN_RULE =
  "a lean = 60% or more of today's estimated option premium on one side (calls = bullish lean, puts = bearish lean). Delayed data can't show who bought or sold, so a lean is not a direction.";

export type LeanRow = {
  symbol: string;
  /** estimated premium on the leaning side */
  premium: number;
  /** contracts traded on the leaning side */
  volume: number;
  /** that side's share of the symbol's estimated premium, 0–1 */
  share: number;
  flagged: number;
};

export type FlowSummary = { bullish: LeanRow[]; bearish: LeanRow[]; mixed: string[] };

/** PURE. Split the read symbols into call-heavy and put-heavy columns, the
 *  most money first. A symbol with no clear lean is listed as mixed. */
export function flowSummary(reads: readonly SymbolActivity[]): FlowSummary {
  const out: FlowSummary = { bullish: [], bearish: [], mixed: [] };
  for (const r of reads) {
    if (!r.ok || !r.totals) continue;
    const t = r.totals;
    const all = t.callPremium + t.putPremium;
    if (!(all > 0)) continue;
    const callShare = t.callPremium / all;
    if (callShare >= LEAN_SHARE)
      out.bullish.push({ symbol: r.symbol, premium: t.callPremium, volume: t.callVolume, share: callShare, flagged: t.flagged });
    else if (1 - callShare >= LEAN_SHARE)
      out.bearish.push({ symbol: r.symbol, premium: t.putPremium, volume: t.putVolume, share: 1 - callShare, flagged: t.flagged });
    else out.mixed.push(r.symbol);
  }
  out.bullish.sort((a, b) => b.premium - a.premium);
  out.bearish.sort((a, b) => b.premium - a.premium);
  return out;
}

export type SymbolActivity =
  | { symbol: string; ok: true; rows: UnusualRow[]; stamp: string | null; underlying: number | null; totals?: ChainTotals }
  | { symbol: string; ok: false; reason: string };

/** Run a few at a time — each chain is a large payload. Never throws. */
export async function readActivity(
  symbols: readonly string[],
  now: number = Date.now(),
  source: ActivitySource = activitySource(),
  perSymbol = PER_SYMBOL,
): Promise<SymbolActivity[]> {
  const out: SymbolActivity[] = new Array(symbols.length);
  let i = 0;
  async function worker() {
    while (i < symbols.length) {
      const idx = i++;
      const sym = symbols[idx];
      try {
        const r = await source.chain(sym);
        if (!r.ok) {
          out[idx] = { symbol: sym, ok: false, reason: r.reason };
        } else if (!chainHasVolume(r.chain)) {
          out[idx] = { symbol: sym, ok: false, reason: "the delayed chain carried no volume figures" };
        } else {
          out[idx] = {
            symbol: sym,
            ok: true,
            rows: scoreUnusual(r.chain, now, perSymbol),
            stamp: r.chain.stamp,
            underlying: r.chain.underlying,
            totals: chainTotals(r.chain, now),
          };
        }
      } catch (e) {
        console.error(`[unusual] ${sym}:`, e);
        out[idx] = { symbol: sym, ok: false, reason: "the chain read failed" };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, symbols.length) }, worker));
  return out;
}

/** PURE. Every symbol's rows flattened, biggest estimated premium first. */
export function flattenActivity(reads: readonly SymbolActivity[], max = 20): UnusualRow[] {
  const rows: UnusualRow[] = [];
  for (const r of reads) if (r.ok) rows.push(...r.rows);
  rows.sort((a, b) => (b.premium ?? 0) - (a.premium ?? 0) || b.volume - a.volume);
  return rows.slice(0, max);
}

// in-process cache for the public feed (the chains are cached too; this
// saves re-scoring and the fan-out on every viewer)
let feedCache: { exp: number; body: unknown } | null = null;
export const FEED_TTL_MS = 5 * 60_000;
export function getFeedCache(now: number): unknown | null {
  return feedCache && feedCache.exp > now ? feedCache.body : null;
}
export function setFeedCache(body: unknown, now: number): void {
  feedCache = { exp: now + FEED_TTL_MS, body };
}

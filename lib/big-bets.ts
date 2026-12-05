// REVIVAL P20 — THE BIG BETS BOARD. The ten biggest unusual options trades
// across the market's most traded names, ranked by estimated dollars, each in
// one plain sentence. Stricter than the unusual feed: no contracts expiring in
// the next two days (that's mostly same-day noise), and the volume has to be
// at least twice the open interest, or a brand-new position, or a seven-figure
// bet. Free delayed Yahoo chains; the side (bought or sold) isn't known.

import { CORE_UNIVERSE } from "./ai-ideas";
import { BOARD_STOCKS } from "./market-board";
import { activitySource, readActivity, type SymbolActivity, type UnusualRow } from "./unusual-options";

export const BIG_MIN_PREMIUM = 250_000;
export const BIG_MIN_DTE = 2;
export const BIG_MIN_VOL_OI = 2;
export const BIG_SEVEN_FIGURES = 1_000_000;
export const BIG_MAX = 10;
export const BIG_UNIVERSE_CAP = 30;
/** deeper in the money than this is mostly stock swaps and hedges, and the
 *  dollar figure is mostly the stock's own value, not a bet on a move */
export const BIG_MAX_ITM = 0.1;

export const BIG_RULE =
  "Contracts with at least $250K traded today (volume × mid price × 100), expiring in more than two days, no more than 10% in the money (deeper ones are mostly hedges and stock swaps), with volume at least twice the open interest, a brand-new position, or $1M or more. Ranked by estimated dollars. Delayed data; whether each trade was a buy or a sell isn't known.";

export type BigBet = UnusualRow & {
  /** one plain sentence */
  line: string;
  /** 0–100, size against the board's biggest */
  bar: number;
};

/** PURE. The names the board scans: the core list, then the big stocks. */
export function bigUniverse(cap = BIG_UNIVERSE_CAP): string[] {
  const out: string[] = [];
  for (const s of [...CORE_UNIVERSE, ...BOARD_STOCKS.map((b) => b.symbol)]) {
    if (/^[A-Z]{1,5}$/.test(s) && !out.includes(s)) out.push(s);
    if (out.length >= cap) break;
  }
  return out;
}

/** PURE. Does this flagged contract make the big bets board? */
export function isBigBet(r: UnusualRow): boolean {
  if (r.premium == null || r.premium < BIG_MIN_PREMIUM) return false;
  if (r.dte < BIG_MIN_DTE) return false;
  if (r.moneyness == null) return false;
  const itm = r.right === "C" ? -r.moneyness : r.moneyness;
  if (itm > BIG_MAX_ITM) return false;
  const fresh = r.oi === 0;
  const lopsided = r.volOi != null && r.volOi >= BIG_MIN_VOL_OI;
  return fresh || lopsided || r.premium >= BIG_SEVEN_FIGURES;
}

/** PURE. "$4.2M", "$850K". */
export function bigMoney(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  return `$${Math.round(n / 1e3)}K`;
}

const shortDay = (expiry: string) =>
  new Date(`${expiry}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const strikeText = (k: number) => `$${Number.isInteger(k) ? k : k.toFixed(2)}`;

/** PURE. One plain sentence for a big bet. */
export function betLine(r: UnusualRow): string {
  const kind = r.right === "C" ? "calls" : "puts";
  const size = bigMoney(r.premium ?? 0);
  let where = "";
  if (r.moneyness != null) {
    where =
      Math.abs(r.moneyness) < 0.01
        ? ", right at the stock's price"
        : `, ${Math.round(Math.abs(r.moneyness) * 100)}% ${r.moneyness > 0 ? "above" : "below"} the stock's price`;
  }
  let why = "One of the biggest trades of the day.";
  if (r.oi === 0) why = "All new: none of these were open before.";
  else if (r.volOi != null && r.volOi >= BIG_MIN_VOL_OI) {
    why = `That's ${r.volOi >= 10 ? Math.round(r.volOi) : r.volOi.toFixed(1)}× the contracts already open.`;
  }
  return `About ${size} of ${r.symbol} ${strikeText(r.strike)} ${kind} expiring ${shortDay(r.expiry)}${where}. ${why}`;
}

/** PURE. The board: every symbol's big bets, biggest first, top `max`. */
export function rankBigBets(reads: readonly SymbolActivity[], max = BIG_MAX): BigBet[] {
  const rows: UnusualRow[] = [];
  for (const r of reads) if (r.ok) rows.push(...r.rows.filter(isBigBet));
  rows.sort((a, b) => (b.premium ?? 0) - (a.premium ?? 0) || b.volume - a.volume);
  const top = rows.slice(0, max);
  const biggest = top[0]?.premium ?? 1;
  return top.map((r) => ({ ...r, line: betLine(r), bar: Math.max(4, Math.round(((r.premium ?? 0) / biggest) * 100)) }));
}

export type BetTilt = { calls: number; puts: number; lean: "calls" | "puts" | "mixed" | null };

/** PURE. Calls vs puts on the board, by dollars. */
export function betTilt(rows: readonly BigBet[]): BetTilt {
  let calls = 0;
  let puts = 0;
  for (const r of rows) {
    if (r.right === "C") calls += r.premium ?? 0;
    else puts += r.premium ?? 0;
  }
  if (!calls && !puts) return { calls, puts, lean: null };
  const share = calls / (calls + puts);
  return { calls, puts, lean: share >= 0.65 ? "calls" : share <= 0.35 ? "puts" : "mixed" };
}

export type BigBetsBody =
  | { ok: true; asOf: number; rows: BigBet[]; tilt: BetTilt; screened: number; skipped: Array<{ symbol: string; reason: string }>; rule: string }
  | { ok: false; error: string };

let cache: { exp: number; body: BigBetsBody } | null = null;
const TTL_MS = 10 * 60_000;

/** The board, cached ten minutes. Every scanned name failing is an outage,
 *  said as one; some failing are named under the list. */
export async function readBigBets(now = Date.now()): Promise<BigBetsBody> {
  if (cache && cache.exp > now) return cache.body;
  const symbols = bigUniverse();
  const reads = await readActivity(symbols, now, activitySource(), 80);
  const skipped = reads
    .filter((r): r is Extract<SymbolActivity, { ok: false }> => !r.ok)
    .map((r) => ({ symbol: r.symbol, reason: r.reason }));
  if (skipped.length === symbols.length) return { ok: false, error: "the delayed options source didn't answer" };
  const rows = rankBigBets(reads);
  const body: BigBetsBody = { ok: true, asOf: now, rows, tilt: betTilt(rows), screened: symbols.length, skipped, rule: BIG_RULE };
  cache = { exp: now + TTL_MS, body };
  return body;
}

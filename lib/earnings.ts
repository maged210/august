// EARNINGS AHEAD (REVIVAL P13) — for each big name reporting soon: the date,
// the move the options already price in, and how that compares with a normal
// day. PURE parts here; the route fetches.
//
// THE MATH (fixed, documented, nothing tuned):
//   expected move = the at-the-money straddle (call + put at the strike
//     nearest the price) in the first expiry ON OR AFTER the report date,
//     each leg at its mid (bid and ask averaged; the ask when no bid).
//     As a percent of the price; the range is price ± that move.
//   a normal day = the average size of a daily move over the last month of
//     closes (up or down, ignoring the sign).
// HONESTY: the straddle prices the move to that expiry, which includes the
// days around the report, not the report alone. An estimate of size, never of
// direction.

import type { OptionChain } from "./options-ideas";

export type ExpectedMove = {
  expiry: string;
  strike: number;
  /** dollars per share */
  straddle: number;
  /** percent of the price */
  movePct: number;
  low: number;
  high: number;
};

export const EARNINGS_RULES =
  "Expected move = the at-the-money straddle (call + put at the strike nearest the price, each at its mid) in the first expiry on or after the report, as a % of the price. It covers every day to that expiry, not the report alone. A normal day = the average daily move over the last month, ignoring direction. Size only, never direction.";

const r2 = (n: number) => Math.round(n * 100) / 100;
const mid = (bid: number | null, ask: number | null): number | null =>
  ask != null && ask > 0 ? (bid != null && bid > 0 ? (bid + ask) / 2 : ask) : null;

/** PURE. YYYY-MM-DD in New York for an epoch ms. */
export function etDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** PURE. The expected move into the first expiry on or after `onOrAfter`
 *  (YYYY-MM-DD), or null when the chain can't price one. */
export function expectedMove(chain: OptionChain, onOrAfter: string): ExpectedMove | null {
  const u = chain.underlying;
  if (u == null || !(u > 0)) return null;
  const expiries = [...new Set(chain.quotes.map((q) => q.expiry))].filter((e) => e >= onOrAfter).sort();
  for (const expiry of expiries) {
    const calls = new Map<number, number>();
    const puts = new Map<number, number>();
    for (const q of chain.quotes) {
      if (q.expiry !== expiry) continue;
      const m = mid(q.bid, q.ask);
      if (m == null) continue;
      (q.right === "C" ? calls : puts).set(q.strike, m);
    }
    const both = [...calls.keys()].filter((k) => puts.has(k));
    if (!both.length) continue;
    const strike = both.reduce((a, b) => (Math.abs(b - u) < Math.abs(a - u) ? b : a));
    const straddle = r2(calls.get(strike)! + puts.get(strike)!);
    return { expiry, strike, straddle, movePct: r2((straddle / u) * 100), low: r2(u - straddle), high: r2(u + straddle) };
  }
  return null;
}

/** PURE. The average size of a daily move, in percent, from daily closes
 *  (oldest first). Null with fewer than 5 closes. */
export function normalDayPct(closes: readonly number[]): number | null {
  const c = closes.filter((x) => Number.isFinite(x) && x > 0);
  if (c.length < 5) return null;
  let s = 0;
  for (let i = 1; i < c.length; i++) s += Math.abs(c[i] / c[i - 1] - 1);
  return r2((s / (c.length - 1)) * 100);
}

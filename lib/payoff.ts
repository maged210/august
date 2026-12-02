// PAYOFF AT EXPIRY — the profit and loss of an options position across the
// underlying's possible prices on expiry day. PURE: no network, no React.
// Used by the payoff chart on every options slip and by the strategy finder.
//
// THE MATH (fixed, documented, nothing tuned):
//   value at price S = Σ qty × intrinsic(leg, S) − net cost, × 100 per contract
//   intrinsic(call K, S) = max(0, S − K);  intrinsic(put K, S) = max(0, K − S)
//   The line only bends at strikes, so the strikes and two end points draw it
//   exactly. Breakevens are where it crosses zero, found on those straight
//   pieces. Beyond the highest strike it moves by (Σ call qty) per dollar.
//   Chance of profit is the lognormal chance (no drift) that the price lands
//   in a profitable stretch, from one implied volatility — an ESTIMATE.
//
// HONESTY: every figure here is CALCULATED from quotes the caller passes in.

import { normCdf, type OptionRight } from "./options-ideas";

export const CONTRACT = 100;

export type PayLeg = {
  right: OptionRight;
  strike: number;
  /** +1 bought, −1 sold (2 / −2 for a butterfly's middle) */
  qty: number;
};

export type Position = {
  legs: PayLeg[];
  /** per share, at the price paid: positive = paid (a debit), negative = received (a credit) */
  net: number;
};

export type PayoffStats = {
  /** best result per contract in dollars, null when it has no ceiling */
  maxGain: number | null;
  /** worst result per contract as a POSITIVE number of dollars, null when it has no floor */
  maxLoss: number | null;
  breakevens: number[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function intrinsic(right: OptionRight, strike: number, s: number): number {
  return right === "C" ? Math.max(0, s - strike) : Math.max(0, strike - s);
}

/** PURE. Profit or loss per contract (dollars) if the underlying ends at `s`. */
export function valueAt(pos: Position, s: number): number {
  let v = -pos.net;
  for (const l of pos.legs) v += l.qty * intrinsic(l.right, l.strike, s);
  return v * CONTRACT;
}

/** PURE. The strikes, sorted and unique: the only places the line bends. */
export function kinks(pos: Position): number[] {
  return [...new Set(pos.legs.map((l) => l.strike))].sort((a, b) => a - b);
}

/** dollars per contract the line moves per $1 above the highest strike */
function slopeAbove(pos: Position): number {
  return pos.legs.filter((l) => l.right === "C").reduce((s, l) => s + l.qty, 0) * CONTRACT;
}

/** PURE. Max gain, max loss and every breakeven. */
export function payoffStats(pos: Position): PayoffStats {
  const ks = kinks(pos);
  const xs = [0, ...ks];
  const vs = xs.map((x) => valueAt(pos, x));
  const up = slopeAbove(pos);
  const hiV = Math.max(...vs);
  const loV = Math.min(...vs);
  const maxGain = up > 1e-9 ? null : r2(hiV);
  const worst = up < -1e-9 ? null : loV;
  const maxLoss = worst == null ? null : r2(Math.max(0, -worst));

  const be: number[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = vs[i];
    const b = vs[i + 1];
    if (a === 0 && i > 0) be.push(xs[i]);
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) be.push(xs[i] + ((xs[i + 1] - xs[i]) * -a) / (b - a));
  }
  const last = xs[xs.length - 1];
  const lastV = vs[vs.length - 1];
  if (lastV === 0 && xs.length > 1) be.push(last);
  else if ((lastV < 0 && up > 0) || (lastV > 0 && up < 0)) be.push(last - lastV / up);
  return { maxGain, maxLoss, breakevens: [...new Set(be.map(r2))].sort((a, b) => a - b) };
}

export type PayPoint = { x: number; y: number };

/** PURE. The payoff line from `lo` to `hi`: exact, because it is straight
 *  between strikes. Breakevens are included so the colour flips land on them. */
export function payoffPath(pos: Position, lo: number, hi: number): PayPoint[] {
  const xs = new Set<number>([lo, hi]);
  for (const k of kinks(pos)) if (k > lo && k < hi) xs.add(k);
  for (const b of payoffStats(pos).breakevens) if (b > lo && b < hi) xs.add(b);
  return [...xs].sort((a, b) => a - b).map((x) => ({ x, y: r2(valueAt(pos, x)) }));
}

/** PURE. A price window that shows every marked price with room around it
 *  (at least ±15% of the middle), never below zero. */
export function chartRange(prices: ReadonlyArray<number | null | undefined>, pad = 0.15): [number, number] {
  const ps = prices.filter((p): p is number => p != null && Number.isFinite(p) && p > 0);
  if (ps.length === 0) return [0, 1];
  const lo = Math.min(...ps);
  const hi = Math.max(...ps);
  const mid = (lo + hi) / 2;
  const half = Math.max((hi - lo) / 2 * (1 + pad * 2), mid * pad);
  return [Math.max(0, r2(mid - half)), r2(mid + half)];
}

/** PURE. Chance the price ends above `x` at expiry (lognormal, no drift). */
export function chanceAbove(price: number, x: number, iv: number, dte: number): number {
  if (x <= 0) return 1;
  const t = dte / 365;
  const d2 = (Math.log(price / x) - (iv * iv * t) / 2) / (iv * Math.sqrt(t));
  return normCdf(d2);
}

export const POP_FORMULA =
  "chance of profit ≈ lognormal chance the price ends where the position makes money, from one implied volatility (no drift), t = days ÷ 365";

/** PURE. Chance the position finishes with a profit, 0–1, or null when an
 *  input is missing or not sane. Sums every profitable stretch between the
 *  breakevens. */
export function chanceOfProfit(pos: Position, price: number | null, iv: number | null | undefined, dte: number): number | null {
  if (price == null || !(price > 0) || iv == null || !(iv > 0) || !(dte > 0)) return null;
  const { breakevens } = payoffStats(pos);
  const edges = [0, ...breakevens.filter((b) => b > 0), Infinity];
  let p = 0;
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i];
    const b = edges[i + 1];
    const probe = b === Infinity ? a * 1.5 + 1 : (a + b) / 2;
    if (valueAt(pos, probe) <= 0) continue;
    const pa = chanceAbove(price, a, iv, dte);
    const pb = b === Infinity ? 0 : chanceAbove(price, b, iv, dte);
    p += pa - pb;
  }
  return Math.round(Math.min(1, Math.max(0, p)) * 1000) / 1000;
}

/** PURE. A debit vertical (the options slips' shape) as a Position. */
export function verticalPosition(v: { long: { right: OptionRight; strike: number }; short: { right: OptionRight; strike: number }; debit: number }): Position {
  return {
    legs: [
      { right: v.long.right, strike: v.long.strike, qty: 1 },
      { right: v.short.right, strike: v.short.strike, qty: -1 },
    ],
    net: v.debit,
  };
}

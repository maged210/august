// STRATEGY FINDER — pick an outlook, a target price and a date, and get the
// defined-risk options trades that pay most (or most often) if you're right.
// PURE: it reads a delayed chain the caller already fetched. No network.
//
// THE RULES (fixed, documented, the same for every symbol):
//   · every price is NATURAL: pay the ask on a bought leg, take the bid on a
//     sold leg. A leg with no two-sided market is never used.
//   · only DEFINED-RISK shapes are built — nothing here can lose more than
//     the max loss it prints (no naked short options).
//   · profit at target = the position's value at expiry if the price ends at
//     the target. Return on risk = that profit ÷ max loss.
//   · chance of profit is an ESTIMATE from the bought legs' implied
//     volatility (lib/payoff). Shown as "—" when the chain gave none.
//   · ranking blends the two by the slider: 0 = biggest return, 1 = best
//     chance. The best of each shape is shown, never the same shape twice.
//
// HONESTY: arithmetic on someone else's delayed quotes, not advice. Every
// surface says "Not a recommendation".

import type { OptionChain, OptionQuote, OptionRight } from "./options-ideas";
import { chanceOfProfit, payoffStats, valueAt, type PayLeg, type Position } from "./payoff";

export type Outlook = "very-bearish" | "bearish" | "neutral" | "either" | "bullish" | "very-bullish";

export const OUTLOOKS: ReadonlyArray<{ id: Outlook; label: string; move: number }> = [
  { id: "very-bearish", label: "Big drop", move: -0.1 },
  { id: "bearish", label: "Drop", move: -0.04 },
  { id: "neutral", label: "Stays put", move: 0 },
  { id: "either", label: "Big move", move: 0.08 },
  { id: "bullish", label: "Rise", move: 0.04 },
  { id: "very-bullish", label: "Big rise", move: 0.1 },
];

export type Shape =
  | "long-call"
  | "long-put"
  | "call-debit"
  | "put-debit"
  | "bull-put-credit"
  | "bear-call-credit"
  | "iron-condor"
  | "call-butterfly"
  | "put-butterfly"
  | "straddle"
  | "strangle";

export const SHAPE_NAME: Record<Shape, string> = {
  "long-call": "Buy a call",
  "long-put": "Buy a put",
  "call-debit": "Call debit spread",
  "put-debit": "Put debit spread",
  "bull-put-credit": "Bull put spread",
  "bear-call-credit": "Bear call spread",
  "iron-condor": "Iron condor",
  "call-butterfly": "Call butterfly",
  "put-butterfly": "Put butterfly",
  straddle: "Straddle",
  strangle: "Strangle",
};

export const SHAPE_PLAIN: Record<Shape, string> = {
  "long-call": "Pays more the higher it goes. Lose only what you paid.",
  "long-put": "Pays more the lower it goes. Lose only what you paid.",
  "call-debit": "Cheaper than a call, with the gain capped at the target.",
  "put-debit": "Cheaper than a put, with the gain capped at the target.",
  "bull-put-credit": "Get paid now; keep it if the price stays above the sold put.",
  "bear-call-credit": "Get paid now; keep it if the price stays below the sold call.",
  "iron-condor": "Get paid now; keep it if the price stays inside a range.",
  "call-butterfly": "Cheap, and pays most if the price ends right at the target.",
  "put-butterfly": "Cheap, and pays most if the price ends right at the target.",
  straddle: "Pays if the price moves far either way.",
  strangle: "Cheaper than a straddle; needs a bigger move either way.",
};

export const FINDER_RULES =
  "Defined-risk shapes only. Natural price: pay the ask, take the bid. Profit at target is the value at expiry if the price ends at the target; return on risk = that profit ÷ max loss.";

export type Idea = {
  shape: Shape;
  name: string;
  /** "Buy 190 C · Sell 200 C" */
  legsText: string;
  pos: Position;
  /** per contract, dollars: positive = paid, negative = received */
  cost: number;
  maxLoss: number;
  maxGain: number | null;
  breakevens: number[];
  profitAtTarget: number;
  returnOnRisk: number;
  chance: number | null;
};

export type FinderInput = {
  chain: OptionChain;
  outlook: Outlook;
  target: number;
  expiry: string;
  dte: number;
  /** 0 = biggest return … 1 = best chance */
  tilt: number;
  max?: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const ok = (n: number | null | undefined): n is number => n != null && Number.isFinite(n);

type Book = { calls: Map<number, OptionQuote>; puts: Map<number, OptionQuote>; strikes: number[] };

function bookOf(quotes: readonly OptionQuote[], expiry: string): Book {
  const calls = new Map<number, OptionQuote>();
  const puts = new Map<number, OptionQuote>();
  for (const q of quotes) {
    if (q.expiry !== expiry) continue;
    // a usable market: a real ask, a bid no higher than it
    if (!ok(q.ask) || q.ask <= 0 || (ok(q.bid) && q.bid > q.ask)) continue;
    (q.right === "C" ? calls : puts).set(q.strike, q);
  }
  const strikes = [...new Set([...calls.keys(), ...puts.keys()])].sort((a, b) => a - b);
  return { calls, puts, strikes };
}

type Pick = { right: OptionRight; strike: number; qty: number };

/** natural price of a set of legs, per share, or null when a leg has no market */
function priceOf(book: Book, legs: Pick[]): number | null {
  let net = 0;
  for (const l of legs) {
    const q = (l.right === "C" ? book.calls : book.puts).get(l.strike);
    if (!q) return null;
    if (l.qty > 0) net += l.qty * (q.ask as number);
    else {
      if (!ok(q.bid) || q.bid <= 0) return null;
      net += l.qty * q.bid;
    }
  }
  return net;
}

/** the bought legs' average implied volatility, or any leg's when none bought */
function ivOf(book: Book, legs: Pick[]): number | null {
  const ivs = (pick: Pick[]) =>
    pick
      .map((l) => (l.right === "C" ? book.calls : book.puts).get(l.strike)?.iv)
      .filter((v): v is number => ok(v) && v > 0.01 && v < 5);
  const bought = ivs(legs.filter((l) => l.qty > 0));
  const all = bought.length ? bought : ivs(legs);
  return all.length ? all.reduce((s, v) => s + v, 0) / all.length : null;
}

const kTxt = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));

function legsText(legs: Pick[]): string {
  return legs
    .map((l) => `${l.qty > 0 ? "Buy" : "Sell"}${Math.abs(l.qty) > 1 ? ` ${Math.abs(l.qty)}×` : ""} ${kTxt(l.strike)} ${l.right}`)
    .join(" · ");
}

/** strikes nearest `x`, closest first */
function near(strikes: readonly number[], x: number, n: number): number[] {
  return [...strikes].sort((a, b) => Math.abs(a - x) - Math.abs(b - x) || a - b).slice(0, n);
}

/** candidate leg sets for one outlook */
function candidates(book: Book, u: number, outlook: Outlook, target: number): Array<{ shape: Shape; legs: Pick[] }> {
  const out: Array<{ shape: Shape; legs: Pick[] }> = [];
  const S = book.strikes.filter((k) => k > u * 0.6 && k < u * 1.4);
  const C = S.filter((k) => book.calls.has(k));
  const P = S.filter((k) => book.puts.has(k));
  const bull = outlook === "bullish" || outlook === "very-bullish";
  const bear = outlook === "bearish" || outlook === "very-bearish";

  if (bull) {
    for (const k of C.filter((k) => k >= u * 0.85 && k < target)) out.push({ shape: "long-call", legs: [{ right: "C", strike: k, qty: 1 }] });
    const shorts = near(C.filter((k) => k > u * 0.9), target, 3);
    for (const k2 of shorts)
      for (const k1 of C.filter((k) => k < k2 && k >= u * 0.85))
        out.push({ shape: "call-debit", legs: [{ right: "C", strike: k1, qty: 1 }, { right: "C", strike: k2, qty: -1 }] });
    if (outlook === "bullish") {
      for (const k2 of P.filter((k) => k <= Math.min(u, target) && k >= u * 0.85))
        for (const k1 of P.filter((k) => k < k2 && k >= k2 * 0.85))
          out.push({ shape: "bull-put-credit", legs: [{ right: "P", strike: k2, qty: -1 }, { right: "P", strike: k1, qty: 1 }] });
    }
  }
  if (bear) {
    for (const k of P.filter((k) => k <= u * 1.15 && k > target)) out.push({ shape: "long-put", legs: [{ right: "P", strike: k, qty: 1 }] });
    const shorts = near(P.filter((k) => k < u * 1.1), target, 3);
    for (const k2 of shorts)
      for (const k1 of P.filter((k) => k > k2 && k <= u * 1.15))
        out.push({ shape: "put-debit", legs: [{ right: "P", strike: k1, qty: 1 }, { right: "P", strike: k2, qty: -1 }] });
    if (outlook === "bearish") {
      for (const k2 of C.filter((k) => k >= Math.max(u, target) && k <= u * 1.15))
        for (const k1 of C.filter((k) => k > k2 && k <= k2 * 1.15))
          out.push({ shape: "bear-call-credit", legs: [{ right: "C", strike: k2, qty: -1 }, { right: "C", strike: k1, qty: 1 }] });
    }
  }
  if (outlook === "neutral") {
    // butterflies centred near the target, three widths
    for (const mid of near(S, target, 2)) {
      for (const w of [1, 2, 3]) {
        const i = S.indexOf(mid);
        const lo = S[i - w];
        const hi = S[i + w];
        if (lo == null || hi == null || Math.abs(mid - lo - (hi - mid)) > 1e-9) continue;
        if (book.calls.has(lo) && book.calls.has(mid) && book.calls.has(hi))
          out.push({ shape: "call-butterfly", legs: [{ right: "C", strike: lo, qty: 1 }, { right: "C", strike: mid, qty: -2 }, { right: "C", strike: hi, qty: 1 }] });
        if (book.puts.has(lo) && book.puts.has(mid) && book.puts.has(hi))
          out.push({ shape: "put-butterfly", legs: [{ right: "P", strike: lo, qty: 1 }, { right: "P", strike: mid, qty: -2 }, { right: "P", strike: hi, qty: 1 }] });
      }
    }
    // iron condors: short strikes a few % either side of the target, equal wings
    for (const gap of [0.03, 0.05, 0.08]) {
      const sp = near(P.filter((k) => k < target), target * (1 - gap), 1)[0];
      const sc = near(C.filter((k) => k > target), target * (1 + gap), 1)[0];
      if (sp == null || sc == null) continue;
      for (const w of [1, 2]) {
        const lp = P[P.indexOf(sp) - w];
        const hc = C[C.indexOf(sc) + w];
        if (lp == null || hc == null) continue;
        out.push({
          shape: "iron-condor",
          legs: [
            { right: "P", strike: lp, qty: 1 },
            { right: "P", strike: sp, qty: -1 },
            { right: "C", strike: sc, qty: -1 },
            { right: "C", strike: hc, qty: 1 },
          ],
        });
      }
    }
  }
  if (outlook === "either") {
    for (const k of near(S.filter((k) => book.calls.has(k) && book.puts.has(k)), u, 2))
      out.push({ shape: "straddle", legs: [{ right: "C", strike: k, qty: 1 }, { right: "P", strike: k, qty: 1 }] });
    for (const g of [0.03, 0.05, 0.08]) {
      const kc = near(C.filter((k) => k > u), u * (1 + g), 1)[0];
      const kp = near(P.filter((k) => k < u), u * (1 - g), 1)[0];
      if (kc != null && kp != null)
        out.push({ shape: "strangle", legs: [{ right: "C", strike: kc, qty: 1 }, { right: "P", strike: kp, qty: 1 }] });
    }
  }
  return out;
}

/** PURE. The strategies that fit an outlook, best first, one per shape.
 *  For "Big move" the target is a price on one side; the other side's
 *  mirror is counted too, and profit at target is the smaller of the two. */
export function findStrategies(input: FinderInput): Idea[] {
  const { chain, outlook, target, expiry, dte } = input;
  const u = chain.underlying;
  if (!ok(u) || u <= 0 || !ok(target) || target <= 0 || !(dte > 0)) return [];
  const book = bookOf(chain.quotes, expiry);
  if (book.strikes.length < 2) return [];
  const tilt = Math.min(1, Math.max(0, input.tilt));

  const ideas: Idea[] = [];
  for (const c of candidates(book, u, outlook, target)) {
    const net = priceOf(book, c.legs);
    if (net == null) continue;
    const pos: Position = { legs: c.legs as PayLeg[], net };
    const st = payoffStats(pos);
    if (st.maxLoss == null || !(st.maxLoss > 0)) continue;
    // a credit wider than the wings, or a debit at or above what it can pay, is a bad quote
    if (st.maxGain != null && !(st.maxGain > 0)) continue;
    const mirror = 2 * u - target;
    const atT = outlook === "either" ? Math.min(valueAt(pos, target), mirror > 0 ? valueAt(pos, mirror) : -Infinity) : valueAt(pos, target);
    if (!(atT > 0)) continue;
    const chance = chanceOfProfit(pos, u, ivOf(book, c.legs), dte);
    ideas.push({
      shape: c.shape,
      name: SHAPE_NAME[c.shape],
      legsText: legsText(c.legs),
      pos,
      cost: r2(net * 100),
      maxLoss: st.maxLoss,
      maxGain: st.maxGain,
      breakevens: st.breakevens,
      profitAtTarget: r2(atT),
      returnOnRisk: r2(atT / st.maxLoss),
      chance,
    });
  }
  if (ideas.length === 0) return [];

  // rank by percentile on each measure, then blend by the slider
  const pct = (vals: number[], v: number) => (vals.length <= 1 ? 1 : vals.filter((x) => x < v).length / (vals.length - 1));
  const rors = ideas.map((i) => i.returnOnRisk);
  const chs = ideas.map((i) => i.chance ?? 0);
  const scored = ideas.map((i) => ({ i, s: (1 - tilt) * pct(rors, i.returnOnRisk) + tilt * pct(chs, i.chance ?? 0) }));
  scored.sort((a, b) => b.s - a.s || b.i.returnOnRisk - a.i.returnOnRisk);

  const seen = new Set<Shape>();
  const best: Idea[] = [];
  for (const { i } of scored) {
    if (seen.has(i.shape)) continue;
    seen.add(i.shape);
    best.push(i);
    if (best.length >= (input.max ?? 3)) break;
  }
  return best;
}

/** PURE. The default target for an outlook: the price moved by its preset, rounded to cents. */
export function defaultTarget(price: number, outlook: Outlook): number {
  const m = OUTLOOKS.find((o) => o.id === outlook)?.move ?? 0;
  return r2(price * (1 + m));
}

/** PURE. The chain's expiries 1+ days out, with days to go, soonest first. */
export function expiriesOf(chain: OptionChain, today: string): Array<{ expiry: string; dte: number }> {
  const p = (d: string) => {
    const [y, m, dd] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return [...new Set(chain.quotes.map((q) => q.expiry))]
    .map((e) => ({ expiry: e, dte: Math.round((p(e) - p(today)) / 86_400_000) }))
    .filter((e) => e.dte >= 1)
    .sort((a, b) => a.dte - b.dte);
}

/** PURE. The default expiry: the first one 21+ days out, else the last. */
export function defaultExpiry(list: ReadonlyArray<{ expiry: string; dte: number }>): { expiry: string; dte: number } | null {
  return list.find((e) => e.dte >= 21) ?? list[list.length - 1] ?? null;
}

/** PURE. Trim a chain to what the finder reads (±40% of the price, with a
 *  real ask) so the route sends a small payload. */
export function slimChain(chain: OptionChain): OptionChain {
  const u = chain.underlying;
  const quotes = chain.quotes
    .filter((q) => ok(q.ask) && q.ask > 0 && (!ok(u) || (q.strike > u * 0.6 && q.strike < u * 1.4)))
    .map((q) => ({ right: q.right, strike: q.strike, expiry: q.expiry, bid: q.bid, ask: q.ask, ...(ok(q.iv) ? { iv: Math.round(q.iv * 10000) / 10000 } : {}) }));
  return { ...chain, quotes };
}

/** PURE. For "Big move": a target 1.25× the at-the-money straddle's price
 *  away (the move the market already prices in, plus a quarter), so a
 *  straddle or strangle can show a profit. Falls back to the preset move. */
export function bigMoveTarget(chain: OptionChain, expiry: string): number | null {
  const u = chain.underlying;
  if (!ok(u) || u <= 0) return null;
  const book = bookOf(chain.quotes, expiry);
  const both = book.strikes.filter((k) => book.calls.has(k) && book.puts.has(k));
  const k = near(both, u, 1)[0];
  if (k == null) return defaultTarget(u, "either");
  const straddle = (book.calls.get(k)!.ask as number) + (book.puts.get(k)!.ask as number);
  return r2(u + 1.25 * straddle);
}

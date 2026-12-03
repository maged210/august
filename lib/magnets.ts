// PRICE MAGNETS (REVIVAL P13) — where one expiry's open contracts are stacked,
// strike by strike, from the delayed chain's open interest. PURE.
//
// THE MATH (fixed, documented, nothing tuned):
//   open interest = contracts still open at the prior close (the source's own
//   figure; it updates once a day).
//   call wall = the strike at or above the price, within the shown window,
//     with the most call OI.
//   put wall  = the strike at or below the price, within the shown window,
//     with the most put OI.
//   max pain  = the expiry price at which the options' holders, all together,
//     would collect the least: the strike S minimising
//     Σ callOI(k) × max(0, S − k) + Σ putOI(k) × max(0, k − S).
//   put/call = total put OI ÷ total call OI.
// HONESTY: these are where contracts sit, not where the price will go. Some
// traders watch them; that's the whole of the claim.

import type { OptionChain } from "./options-ideas";

export type MagnetRow = { strike: number; callOI: number; putOI: number };

export type Magnets = {
  expiry: string;
  rows: MagnetRow[];
  maxPain: number | null;
  callWall: number | null;
  putWall: number | null;
  totalCallOI: number;
  totalPutOI: number;
  /** total put OI ÷ total call OI, 2 places; null with no call OI */
  putCall: number | null;
};

export const MAGNET_RULES =
  "Open interest is the contracts still open at the prior close. Call wall: the strike at or above the price (within 15%) with the most call open interest. Put wall: the strike at or below it (within 15%) with the most put open interest. Max pain: the expiry price at which option holders together would collect the least. Where contracts sit, not where the price will go.";

/** PURE. The expiries the chain holds, soonest first. */
export function chainExpiries(chain: OptionChain): string[] {
  return [...new Set(chain.quotes.map((q) => q.expiry))].sort();
}

/** PURE. The open-interest map for one expiry. `window` keeps rows within
 *  ±window of the price for display (max pain and the totals use every strike). */
export function magnetsFor(chain: OptionChain, expiry: string, window = 0.15): Magnets {
  const by = new Map<number, MagnetRow>();
  for (const q of chain.quotes) {
    if (q.expiry !== expiry) continue;
    const oi = q.oi ?? 0;
    const row = by.get(q.strike) ?? { strike: q.strike, callOI: 0, putOI: 0 };
    if (q.right === "C") row.callOI += oi;
    else row.putOI += oi;
    by.set(q.strike, row);
  }
  const all = [...by.values()].sort((a, b) => a.strike - b.strike);
  const totalCallOI = all.reduce((s, r) => s + r.callOI, 0);
  const totalPutOI = all.reduce((s, r) => s + r.putOI, 0);

  let maxPain: number | null = null;
  if (totalCallOI + totalPutOI > 0) {
    let best = Infinity;
    for (const c of all) {
      let pain = 0;
      for (const r of all) pain += r.callOI * Math.max(0, c.strike - r.strike) + r.putOI * Math.max(0, r.strike - c.strike);
      if (pain < best) {
        best = pain;
        maxPain = c.strike;
      }
    }
  }

  const u = chain.underlying;
  let callWall: number | null = null;
  let putWall: number | null = null;
  if (u != null && u > 0) {
    let cMax = 0;
    let pMax = 0;
    for (const r of all) {
      if (r.strike < u * (1 - window) || r.strike > u * (1 + window)) continue;
      if (r.strike >= u && r.callOI > cMax) {
        cMax = r.callOI;
        callWall = r.strike;
      }
      if (r.strike <= u && r.putOI > pMax) {
        pMax = r.putOI;
        putWall = r.strike;
      }
    }
  }

  const rows =
    u != null && u > 0 ? all.filter((r) => r.strike >= u * (1 - window) && r.strike <= u * (1 + window) && r.callOI + r.putOI > 0) : all;
  return {
    expiry,
    rows,
    maxPain,
    callWall,
    putWall,
    totalCallOI,
    totalPutOI,
    putCall: totalCallOI > 0 ? Math.round((totalPutOI / totalCallOI) * 100) / 100 : null,
  };
}

/** PURE. Thin a long strike list to at most `max` rows for a phone, keeping
 *  the biggest by total OI and every marked strike, in strike order. */
export function thinRows(m: Magnets, max = 24): MagnetRow[] {
  if (m.rows.length <= max) return m.rows;
  const keep = new Set<number>([m.maxPain, m.callWall, m.putWall].filter((x): x is number => x != null));
  const ranked = [...m.rows].sort((a, b) => b.callOI + b.putOI - (a.callOI + a.putOI));
  for (const r of ranked) {
    if (keep.size >= max) break;
    keep.add(r.strike);
  }
  return m.rows.filter((r) => keep.has(r.strike));
}

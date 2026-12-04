// REVIVAL P17 — LIVE ON THE CARD. Pure reads of a delayed quote against a
// card's own levels: how far price sits from entry, target and stop, where the
// plan stands right now, the 1-month range, and the chart's geometry. No fetch,
// no clock, no store. Every number here is arithmetic on a delayed quote, so
// the card tags it CALCULATED / DELAYED; none of it is a forecast.

import type { Glance } from "./idea-glance";

export type LiveQuote = { price: number; prevClose: number; chgPct: number; closes: number[]; asOf: number };

/** signed % move from price to a level: +4.2 means the level is 4.2% above */
export function pctTo(price: number, level: number | null | undefined): number | null {
  if (level == null || !Number.isFinite(level) || !Number.isFinite(price) || price <= 0) return null;
  return ((level - price) / price) * 100;
}

export type PlanState =
  | { kind: "target"; text: string }
  | { kind: "stop"; text: string }
  | { kind: "live"; text: string }
  | { kind: "waiting"; text: string }
  | { kind: "watch"; text: string };

/** Where the plan stands at this price. A LONG has hit its target at or above
 *  it and its stop at or below it; a SHORT the other way round. */
export function planState(g: Pick<Glance, "side" | "entry" | "target" | "stop">, price: number): PlanState | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  if (g.side === "WATCH") return { kind: "watch", text: "On watch. No full plan yet." };
  const long = g.side === "LONG";
  if (g.target != null && (long ? price >= g.target : price <= g.target)) return { kind: "target", text: "Price is already past the target." };
  if (g.stop != null && (long ? price <= g.stop : price >= g.stop)) return { kind: "stop", text: "Price is through the stop." };
  if (!g.entry) return { kind: "live", text: "Price is between the stop and the target." };
  const hit = g.entry.dir === "above" ? price >= g.entry.level : price <= g.entry.level;
  if (hit) return { kind: "live", text: "Price is past the entry, inside the plan." };
  const gap = Math.abs(pctTo(price, g.entry.level) ?? 0);
  return {
    kind: "waiting",
    text: `Waiting: needs a ${gap < 0.1 ? "tiny" : `${fmtPct(gap)}`} move ${g.entry.dir === "above" ? "up" : "down"} to the entry.`,
  };
}

/** 1-month low, high and where price sits between them (0 = low, 1 = high) */
export function rangeOf(closes: readonly number[], price: number): { lo: number; hi: number; at: number } | null {
  const xs = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (xs.length < 2 || !Number.isFinite(price)) return null;
  const lo = Math.min(...xs, price);
  const hi = Math.max(...xs, price);
  return { lo, hi, at: hi > lo ? (price - lo) / (hi - lo) : 0.5 };
}

export type ChartGeo = {
  line: string;
  area: string;
  /** y in px of each level that sits inside the drawn scale */
  levels: { key: "entry" | "target" | "stop"; y: number; value: number }[];
};

/** Points for a w×h sparkline of the closes (price appended as the last
 *  point), scaled so the plan's levels show too, unless a level is so far away
 *  it would flatten the line: then it is left off the chart (still on the card). */
export function chartGeo(
  closes: readonly number[],
  price: number,
  lv: { entry: number | null; target: number | null; stop: number | null },
  w: number,
  h: number,
): ChartGeo | null {
  const xs = [...closes.filter((c) => Number.isFinite(c) && c > 0)];
  if (Number.isFinite(price) && price > 0) xs.push(price);
  if (xs.length < 2) return null;
  let lo = Math.min(...xs);
  let hi = Math.max(...xs);
  const span = Math.max(hi - lo, hi * 0.01);
  const keep: ChartGeo["levels"] = [];
  const near = (v: number) => v >= lo - span * 1.5 && v <= hi + span * 1.5;
  for (const key of ["entry", "target", "stop"] as const) {
    const v = lv[key];
    if (v != null && Number.isFinite(v) && v > 0 && near(v)) keep.push({ key, y: 0, value: v });
  }
  for (const l of keep) {
    lo = Math.min(lo, l.value);
    hi = Math.max(hi, l.value);
  }
  const pad = (hi - lo || hi * 0.01) * 0.08;
  lo -= pad;
  hi += pad;
  const y = (v: number) => +(h - ((v - lo) / (hi - lo)) * h).toFixed(1);
  const pts = xs.map((c, i) => `${+((i / (xs.length - 1)) * w).toFixed(1)},${y(c)}`);
  return {
    line: pts.join(" "),
    area: `0,${h} ${pts.join(" ")} ${w},${h}`,
    levels: keep.map((l) => ({ ...l, y: y(l.value) })),
  };
}

/** "4.2%", "0.35%", "12%" */
export function fmtPct(n: number): string {
  const a = Math.abs(n);
  return `${a >= 10 ? a.toFixed(0) : a >= 1 ? a.toFixed(1) : a.toFixed(2)}%`;
}

/** "+4.2%" / "−2.1%" with a real minus sign */
export function fmtSigned(n: number): string {
  return `${n >= 0 ? "+" : "−"}${fmtPct(n)}`;
}

/** newest headline that names this ticker, if any */
export function headlineFor<T extends { tickers?: readonly string[]; publishedAt: number }>(rows: readonly T[], sym: string): T | null {
  let best: T | null = null;
  for (const r of rows) {
    if (!r.tickers?.includes(sym)) continue;
    if (!best || r.publishedAt > best.publishedAt) best = r;
  }
  return best;
}

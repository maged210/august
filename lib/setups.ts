// REVIVAL P11 — TODAY'S SETUPS. The desk's saved ideas come from videos and
// often name an entry with no target or stop, so most cards had no plan to
// show. This is a fixed, written-down screen over free Yahoo daily bars that
// produces a COMPLETE plan for the names sitting right under a breakout or
// right over a breakdown. Same rules for every symbol, every day:
//
//   LONG  — the last close is within 3% under the prior 20-day high and above
//           its 20-day average. Entry: a move above that high. Stop: 1.5
//           average daily ranges (ATR 14) under the entry. Target: half the
//           20-day range above the entry.
//   SHORT — the mirror off the prior 20-day low, closing under the average.
//   A setup whose reward is under 1.5 times its risk is dropped, not shown.
//
// HONESTY: every number is CALCULATED from the bars and labeled as a screen,
// never as a call or a forecast. Nothing here is written anywhere.

import type { DailyBar } from "./markets";
import type { IdeaInput } from "./options-ideas";

export const SETUP_LOOKBACK = 20;
export const ATR_DAYS = 14;
export const NEAR_PCT = 3;
export const STOP_ATR = 1.5;
export const MIN_RR = 1.5;
export const SETUPS_MAX = 8;

export const SETUP_RULE_LONG =
  "Within 3% under its 20-day high and above its 20-day average. Entry on a move above the high, stop 1.5 average daily ranges below, target half the 20-day range above.";
export const SETUP_RULE_SHORT =
  "Within 3% over its 20-day low and below its 20-day average. Entry on a move below the low, stop 1.5 average daily ranges above, target half the 20-day range below.";

export type Setup = {
  id: string;
  sym: string;
  side: "long" | "short";
  entry: number;
  target: number;
  stop: number;
  last: number;
  /** how far the last close sits from the entry, as % of the entry (0..3) */
  distPct: number;
  /** unix seconds of the last bar the screen read */
  asOf: number;
  /** true for a MADE-UP placeholder (lib/samples), never a screen result */
  sample?: boolean;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** PURE. Average true range over the last `days` bars (needs days + 1 bars). */
export function atrOf(bars: DailyBar[], days = ATR_DAYS): number | null {
  if (bars.length < days + 1) return null;
  let sum = 0;
  for (let i = bars.length - days; i < bars.length; i++) {
    const b = bars[i];
    const pc = bars[i - 1].c;
    sum += Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  }
  const a = sum / days;
  return Number.isFinite(a) && a > 0 ? a : null;
}

/** PURE. The ET date (YYYYMMDD) of a bar, for a stable id. */
function dayKey(tsSec: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(tsSec * 1000)).replace(/-/g, "");
}

/** PURE. One symbol's setup from its daily bars, or null when the rules
 *  don't fit. The level is the PRIOR 20 sessions' high or low, so the last
 *  bar is what's measured against it. */
export function setupOf(sym: string, raw: DailyBar[]): Setup | null {
  const bars = raw.filter((b) => [b.o, b.h, b.l, b.c].every((n) => Number.isFinite(n) && n > 0));
  if (bars.length < SETUP_LOOKBACK + ATR_DAYS + 1) return null;
  const last = bars[bars.length - 1];
  const prior = bars.slice(-SETUP_LOOKBACK - 1, -1);
  const hi = Math.max(...prior.map((b) => b.h));
  const lo = Math.min(...prior.map((b) => b.l));
  const avg = bars.slice(-SETUP_LOOKBACK).reduce((s, b) => s + b.c, 0) / SETUP_LOOKBACK;
  const atr = atrOf(bars);
  if (atr == null || !(hi > lo)) return null;
  const half = (hi - lo) / 2;
  const c = last.c;

  let side: Setup["side"] | null = null;
  let entry = 0;
  let target = 0;
  let stop = 0;
  let distPct = 0;
  if (c <= hi && c >= hi * (1 - NEAR_PCT / 100) && c > avg) {
    side = "long";
    entry = hi;
    stop = hi - STOP_ATR * atr;
    target = hi + half;
    distPct = ((hi - c) / hi) * 100;
  } else if (c >= lo && c <= lo * (1 + NEAR_PCT / 100) && c < avg) {
    side = "short";
    entry = lo;
    stop = lo + STOP_ATR * atr;
    target = lo - half;
    distPct = ((c - lo) / lo) * 100;
  }
  if (!side || !(stop > 0) || !(target > 0)) return null;

  entry = r2(entry);
  target = r2(target);
  stop = r2(stop);
  const reward = side === "long" ? target - entry : entry - target;
  const risk = side === "long" ? entry - stop : stop - entry;
  if (!(risk > 0) || reward / risk < MIN_RR) return null;

  const s = sym.trim().toUpperCase();
  return { id: `setup_${s}_${dayKey(last.t)}`, sym: s, side, entry, target, stop, last: r2(c), distPct: r2(distPct), asOf: last.t };
}

/** PURE. Every setup the screen finds, closest to its trigger first. */
export function screenSetups(barsBySym: ReadonlyArray<{ sym: string; bars: DailyBar[] }>, max = SETUPS_MAX): Setup[] {
  const out: Setup[] = [];
  for (const { sym, bars } of barsBySym) {
    const s = setupOf(sym, bars);
    if (s) out.push(s);
  }
  out.sort((a, b) => a.distPct - b.distPct);
  return out.slice(0, Math.max(0, max));
}

/** PURE. A setup in the shape the options slips read, so a screen with a full
 *  plan gets a defined-risk spread the same way a stated idea does. */
export function setupAsIdea(s: Setup): IdeaInput {
  return {
    id: s.id,
    instrument: s.sym,
    entry: `${s.side === "long" ? "above" : "below"} ${s.entry}`,
    target: String(s.target),
    stop: String(s.stop),
    side: s.side,
  };
}

/** PURE. Is this id one of the screen's, or a made-up sample's? (Its page is
 *  the ticker page; neither has an idea page.) */
export function isSetupId(id: string): boolean {
  return id.startsWith("setup_") || isSampleId(id);
}

/** PURE. Is this id a made-up sample idea (lib/samples)? */
export function isSampleId(id: string): boolean {
  return id.startsWith("sample_");
}

/** The symbols the screen reads: the desk's liquid core list (the same one
 *  the AI ideas read), a few more large caps and broad ETFs. Fixed so the screen is the same every day. */
export const SETUP_UNIVERSE: readonly string[] = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD", "JPM", "NFLX", "AVGO", "COST", "XOM", "LLY", "BAC", "ORCL", "CRM", "ADBE", "INTC", "QCOM", "MU", "PLTR", "UBER", "DIS", "WMT", "HD", "UNH", "V", "MA", "GS", "CVX", "BA", "KO", "DIA", "XLE", "XLF", "XLK", "SMH"];

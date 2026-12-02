// REVIVAL P11b — SAMPLE IDEAS (Maged, Dec 2: "Just make it up for now").
// The desk's own calls stopped arriving after Sep 21, so the preview fills the
// deck with MADE-UP placeholder ideas to show the layout working. They are
// invented on purpose and must never pass as calls:
//   - preview and local dev ONLY: production never serves them (samplesOn)
//   - every one is flagged `sample: true`, its id starts "sample_", and every
//     surface labels it "Sample"
//   - nothing is written anywhere, so none can reach the Record or win/loss
//   - REMOVE IN ONE STEP: set SAMPLE_IDEAS=off on the preview, or delete this
//     file and its one call in lib/setups-read.ts
// The levels sit around the real last price only so the numbers look sane.

import type { DailyBar } from "./markets";
import { atrOf, type Setup } from "./setups";

export const SAMPLE_SYMBOLS: readonly string[] = ["NVDA", "AAPL", "AMZN", "META", "TSLA", "GOOGL", "AMD", "NFLX", "PLTR", "JPM"];
export const SAMPLES_MAX = 6;
export const SAMPLE_NOTE = "Made-up sample idea to show the layout. Not a real call.";

type Env = Record<string, string | undefined>;

/** PURE. Samples show on preview deployments and local dev, never production,
 *  and SAMPLE_IDEAS=off turns them off everywhere. */
export function samplesOn(env: Env): boolean {
  if ((env.SAMPLE_IDEAS ?? "").trim().toLowerCase() === "off") return false;
  if (env.VERCEL_ENV === "production") return false;
  return env.VERCEL_ENV === "preview" || env.NODE_ENV === "development";
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** a stable 0..1 number from a symbol, so a sample doesn't change every load */
function seed(sym: string): number {
  let h = 7;
  for (const ch of sym) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return h / 9973;
}

/** PURE. One made-up idea around a symbol's last close, or null without bars.
 *  Side follows the last 20 sessions so it isn't absurd; entry 1% beyond the
 *  close, stop 1.5 average daily ranges back, target 2.2 to 3.6 ranges out. */
export function sampleOf(sym: string, raw: DailyBar[]): Setup | null {
  const bars = raw.filter((b) => [b.o, b.h, b.l, b.c].every((n) => Number.isFinite(n) && n > 0));
  if (bars.length < 21) return null;
  const atr = atrOf(bars);
  if (atr == null) return null;
  const last = bars[bars.length - 1];
  const c = last.c;
  const avg = bars.slice(-20).reduce((s, b) => s + b.c, 0) / 20;
  const long = c >= avg;
  const reach = 2.2 + seed(sym) * 1.4;
  const entry = r2(long ? c * 1.01 : c * 0.99);
  const stop = r2(long ? entry - 1.5 * atr : entry + 1.5 * atr);
  const target = r2(long ? entry + reach * atr : entry - reach * atr);
  if (!(stop > 0) || !(target > 0)) return null;
  const s = sym.trim().toUpperCase();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(last.t * 1000)).replace(/-/g, "");
  return { id: `sample_${s}_${day}`, sym: s, side: long ? "long" : "short", entry, target, stop, last: r2(c), distPct: 1, asOf: last.t, sample: true };
}

/** PURE. Samples for symbols the real screen didn't already cover. */
export function samplesFor(barsBySym: ReadonlyArray<{ sym: string; bars: DailyBar[] }>, skip: ReadonlySet<string>, max = SAMPLES_MAX): Setup[] {
  const out: Setup[] = [];
  for (const { sym, bars } of barsBySym) {
    if (out.length >= max) break;
    if (skip.has(sym.toUpperCase())) continue;
    const s = sampleOf(sym, bars);
    if (s) out.push(s);
  }
  return out;
}

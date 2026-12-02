// REVIVAL-P1 (TIERS-1) — how fresh a call is, for presentation only. PURE.
//
//   TODAY      stated on the current New York calendar date
//   THIS WEEK  stated earlier in the current Mon–Fri trading week
//   EARLIER    anything before that
//
// A call's "stated" time is updatedAt: the last human statement (approval or
// restatement). The machine passes never bump it (INTEGRITY-1), so a nightly
// evaluation can't make an old call look new.
//
// The week starts Monday 00:00 New York time. Saturday and Sunday still
// belong to the week that just ended, so a Friday call reads THIS WEEK over
// the weekend and EARLIER from Monday morning.

export type Tier = "TODAY" | "THIS_WEEK" | "EARLIER";

const ET = "America/New_York";
const DAY = 86_400_000;

/** New York calendar parts for an instant. */
export function etParts(ts: number): { y: number; m: number; d: number; dow: number } {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  });
  const parts = Object.fromEntries(f.formatToParts(new Date(ts)).map((p) => [p.type, p.value]));
  const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), dow: dows.indexOf(parts.weekday) };
}

/** A day number for the New York calendar date (comparable, DST-proof). */
function etDayNumber(ts: number): number {
  const p = etParts(ts);
  return Math.round(Date.UTC(p.y, p.m - 1, p.d) / DAY);
}

export function tierOf(statedAt: number, now: number): Tier {
  const today = etDayNumber(now);
  const day = etDayNumber(statedAt);
  if (day >= today) return "TODAY";
  const dow = etParts(now).dow; // 0 Sun … 6 Sat
  const sinceMonday = dow === 0 ? 6 : dow - 1;
  const monday = today - sinceMonday;
  return day >= monday ? "THIS_WEEK" : "EARLIER";
}

export const TIER_LABEL: Record<Tier, string> = {
  TODAY: "TODAY",
  THIS_WEEK: "THIS WEEK",
  EARLIER: "EARLIER",
};

export type Tiered<T> = Record<Tier, T[]>;

export function groupByTier<T extends { updatedAt: number }>(rows: T[], now: number): Tiered<T> {
  const out: Tiered<T> = { TODAY: [], THIS_WEEK: [], EARLIER: [] };
  for (const r of rows) out[tierOf(r.updatedAt, now)].push(r);
  for (const k of Object.keys(out) as Tier[]) out[k].sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

/** The WATCH RULE: a call with no crossable level, a suspect quote, or a
 *  stated "watch" side is shown as a watch item, never as a trade. */
export function presentAs(idea: {
  side?: string;
  evaluation?: { state: string } | null;
}): "TRADE" | "WATCH" {
  if (idea.side === "watch") return "WATCH";
  const s = idea.evaluation?.state;
  if (s === "NEEDS_LEVEL" || s === "QUOTE_SUSPECT") return "WATCH";
  return "TRADE";
}

/** "no new calls today · 4 live this week" — the honest empty state. */
export function emptyTodayLine(t: Tiered<unknown>): string | null {
  if (t.TODAY.length) return null;
  const week = t.THIS_WEEK.length;
  return week ? `no new calls today · ${week} live this week` : "no new calls today";
}

/** REVIVAL-P6 — the terminal's default view. Up front: everything stated
 *  today or this week, plus any older call whose trigger is still armed or
 *  has fired (it is still in play). Collapsed: the rest, newest first. */
export function curate<T extends { updatedAt: number; evaluation?: { state: string } | null }>(
  rows: readonly T[],
  now: number,
): { primary: T[]; earlier: T[] } {
  const primary: T[] = [];
  const earlier: T[] = [];
  for (const r of rows) {
    const t = tierOf(r.updatedAt, now);
    const s = r.evaluation?.state;
    if (t !== "EARLIER" || s === "ARMED" || s === "TRIGGERED") primary.push(r);
    else earlier.push(r);
  }
  return { primary, earlier };
}

/** Does this instrument match a ticker chip? Case-blind, ignores futures /
 *  crypto suffixes so "NQ=F" and "BTC-USD" chips find "NQ" and "BTC" rows. */
export function matchesTicker(instrument: string, ticker: string): boolean {
  const norm = (s: string) => s.trim().toUpperCase().replace(/^\$/, "").replace(/(=F|-USD)$/, "");
  const t = norm(ticker);
  if (!t) return true;
  const i = norm(instrument);
  return i === t || i.split(/[\s/]+/)[0] === t;
}

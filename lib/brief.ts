// THE DAILY BRIEF (REVIVAL P15) — PURE parts, no I/O, so every rule is tested.
//
// What a reader gets each time they open August: is the market open and for
// how long, August's own mood gauge (four documented inputs, not CNN's), one
// plain sentence on the day, the week's big events, and their watchlist with
// "since your last visit". Server reads live in lib/brief-server.ts.
//
// HONESTY: the mood score is CALCULATED from delayed quotes by the rule below,
// every input is shown with its own sub-score, and the page says it is not
// advice and not CNN's Fear & Greed Index.

// ── market clock ─────────────────────────────────────────────────────────────

/** NYSE full-day closures we know of (ET dates). Checked against the NYSE
 *  holiday list; add the next year's when it is published. */
export const NYSE_CLOSED: readonly string[] = [
  "2026-12-25",
  "2027-01-01",
  "2027-01-18",
  "2027-02-15",
  "2027-03-26",
  "2027-05-31",
  "2027-06-18",
  "2027-07-05",
  "2027-09-06",
  "2027-11-25",
  "2027-12-24",
];
/** Early closes (1:00 pm ET). */
export const NYSE_EARLY: Readonly<Record<string, number>> = { "2026-12-24": 13 * 60, "2027-11-26": 13 * 60 };

const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;

type EtParts = { y: number; m: number; d: number; h: number; mi: number; wd: number; date: string };

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** PURE. The New York wall clock at an instant. */
export function etParts(ms: number): EtParts {
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  const y = Number(p.year), m = Number(p.month), d = Number(p.day);
  return { y, m, d, h: Number(p.hour) % 24, mi: Number(p.minute), wd: WD[p.weekday] ?? 0, date: `${p.year}-${p.month}-${p.day}` };
}

/** PURE. The instant a New York wall-clock time happens (handles DST). */
export function etToMs(y: number, m: number, d: number, minutes: number): number {
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const p = etParts(guess);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  let ms = guess - (asUtc - guess);
  const q = etParts(ms);
  const back = Date.UTC(q.y, q.m - 1, q.d, q.h, q.mi);
  if (back !== guess) ms += guess - back;
  return ms;
}

export function isTradingDay(p: Pick<EtParts, "wd" | "date">): boolean {
  return p.wd >= 1 && p.wd <= 5 && !NYSE_CLOSED.includes(p.date);
}

export type MarketClock = {
  open: boolean;
  /** "Market open" / "Market closed" / "Closed for the holiday" */
  label: string;
  /** "Closes in 2h 5m" / "Opens in 14h 20m" / "Opens Mon 9:30 am" */
  next: string;
  nextAt: number;
  /** a short note: "Early close at 1 pm today" */
  note: string | null;
};

/** PURE. "2h 5m", "45m", "under a minute". */
export function span(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return "under a minute";
  const h = Math.floor(min / 60);
  const mm = min % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${mm}m` : `${mm}m`;
}

const DAYNAME = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** PURE. Is the NYSE regular session open at `now`, and when does that change. */
export function marketClock(now: number): MarketClock {
  const t = etParts(now);
  const mins = t.h * 60 + t.mi;
  const closeMin = NYSE_EARLY[t.date] ?? CLOSE_MIN;
  const early = NYSE_EARLY[t.date] != null;
  if (isTradingDay(t) && mins >= OPEN_MIN && mins < closeMin) {
    const at = etToMs(t.y, t.m, t.d, closeMin);
    return { open: true, label: "Market open", next: `Closes in ${span(at - now)}`, nextAt: at, note: early ? "Early close at 1 pm today" : null };
  }
  // find the next session's open: today (before 9:30) or a later trading day
  let probe = now;
  let first = true;
  for (let i = 0; i < 12; i++) {
    const p = etParts(probe);
    if (isTradingDay(p) && (!first || mins < OPEN_MIN)) {
      const at = etToMs(p.y, p.m, p.d, OPEN_MIN);
      const hours = (at - now) / 3_600_000;
      const next = hours <= 18 ? `Opens in ${span(at - now)}` : `Opens ${DAYNAME[p.wd]} 9:30 am`;
      const holiday = NYSE_CLOSED.includes(t.date);
      return {
        open: false,
        label: holiday ? "Closed for the holiday" : "Market closed",
        next,
        nextAt: at,
        note: NYSE_EARLY[p.date] != null ? `${DAYNAME[p.wd]} closes early at 1 pm` : null,
      };
    }
    first = false;
    // step to roughly noon ET the next day so DST shifts never skip a day
    const noon = etToMs(p.y, p.m, p.d, 12 * 60);
    probe = noon + 24 * 3_600_000;
  }
  return { open: false, label: "Market closed", next: "", nextAt: now, note: null };
}

/** PURE. The word for when a delayed day change happened: "today" once the
 *  session has opened on a trading day, otherwise the last session's day
 *  ("Fri"), so a weekend card never says a Friday move happened "today". */
/** Prose form of changeWhen: "today", or "on Friday" when the market is shut. */
export function sessionPhrase(now: number): string {
  const w = changeWhen(now);
  const full: Record<string, string> = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday" };
  return w === "today" ? "today" : full[w] ? `on ${full[w]}` : "on the last trading day";
}

export function changeWhen(now: number): string {
  const t = etParts(now);
  if (isTradingDay(t) && t.h * 60 + t.mi >= OPEN_MIN) return "today";
  let probe = etToMs(t.y, t.m, t.d, 12 * 60) - 24 * 3_600_000;
  for (let i = 0; i < 10; i++) {
    const p = etParts(probe);
    if (isTradingDay(p)) return DAYNAME[p.wd];
    probe = etToMs(p.y, p.m, p.d, 12 * 60) - 24 * 3_600_000;
  }
  return "last close";
}

// ── mood gauge ───────────────────────────────────────────────────────────────

export type MoodInputs = {
  vix: number | null;
  stocksUp: number;
  stocksTotal: number;
  sectorsUp: number;
  sectorsTotal: number;
  spy: number | null;
  spy50: number | null;
};

export type MoodPart = { key: "vix" | "breadth" | "sectors" | "trend"; label: string; reading: string; score: number };
export type Mood = { score: number; label: string; tone: "fear" | "neutral" | "greed"; parts: MoodPart[] };

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

/** PURE. The 0–100 label bands. */
export function moodLabel(score: number): { label: string; tone: Mood["tone"] } {
  if (score < 25) return { label: "Extreme fear", tone: "fear" };
  if (score < 45) return { label: "Fear", tone: "fear" };
  if (score <= 55) return { label: "Neutral", tone: "neutral" };
  if (score <= 75) return { label: "Greed", tone: "greed" };
  return { label: "Extreme greed", tone: "greed" };
}

/** PURE. August's mood: the plain average of up to four 0–100 sub-scores.
 *  - Fear gauge (VIX): 12 or lower scores 100, 35 or higher scores 0, straight line between.
 *  - Big names rising: the share of the tracked big stocks up today.
 *  - Sectors rising: the share of the 11 sector funds up today.
 *  - Trend: S&P 500 fund vs its 50-day average; 5% above scores 100, 5% below scores 0.
 *  Null with fewer than two inputs. */
export function moodScore(i: MoodInputs): Mood | null {
  const parts: MoodPart[] = [];
  if (i.vix != null && i.vix > 0) {
    parts.push({ key: "vix", label: "Fear gauge (VIX)", reading: i.vix.toFixed(1), score: Math.round(clamp(((35 - i.vix) / 23) * 100)) });
  }
  if (i.stocksTotal > 0) {
    parts.push({
      key: "breadth",
      label: "Big names rising",
      reading: `${i.stocksUp} of ${i.stocksTotal}`,
      score: Math.round((i.stocksUp / i.stocksTotal) * 100),
    });
  }
  if (i.sectorsTotal > 0) {
    parts.push({
      key: "sectors",
      label: "Sectors rising",
      reading: `${i.sectorsUp} of ${i.sectorsTotal}`,
      score: Math.round((i.sectorsUp / i.sectorsTotal) * 100),
    });
  }
  if (i.spy != null && i.spy50 != null && i.spy50 > 0) {
    const gap = (i.spy / i.spy50 - 1) * 100;
    parts.push({
      key: "trend",
      label: "S&P vs 50-day average",
      reading: `${gap >= 0 ? "+" : ""}${gap.toFixed(1)}%`,
      score: Math.round(clamp(((gap + 5) / 10) * 100)),
    });
  }
  if (parts.length < 2) return null;
  const score = Math.round(parts.reduce((s, p) => s + p.score, 0) / parts.length);
  return { score, ...moodLabel(score), parts };
}

/** PURE. The 50-day simple average of closes; null under 50 bars. */
export function sma(closes: number[], n = 50): number | null {
  if (closes.length < n) return null;
  const tail = closes.slice(-n);
  return tail.reduce((s, c) => s + c, 0) / n;
}

// ── the day in one sentence ──────────────────────────────────────────────────

export type MoveRow = { symbol: string; name: string; chgPct: number };

const pct = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}%`;

/** PURE. One or two plain sentences on the day, from the board. */
export function briefHeadline(sp: MoveRow | null, stocks: MoveRow[], sectors: MoveRow[], open: boolean): string {
  const parts: string[] = [];
  if (sp) {
    const dir = sp.chgPct > 0.15 ? "higher" : sp.chgPct < -0.15 ? "lower" : "flat";
    const verb = open ? "are" : "closed";
    const lead = dir === "flat" ? `Stocks ${open ? "are" : "closed"} about flat` : `Stocks ${verb} ${dir}`;
    const up = stocks.filter((s) => s.chgPct > 0).length;
    const spMove = Math.abs(sp.chgPct) < 0.05 ? `barely moved (${sp.chgPct >= 0 ? "+" : "−"}${Math.abs(sp.chgPct).toFixed(2)}%)` : `${open ? "is" : "was"} ${pct(sp.chgPct)}`;
    parts.push(`${lead}: the S&P 500 ${spMove}${stocks.length ? ` and ${up} of ${stocks.length} big names ${open ? "are" : "were"} up` : ""}.`);
  }
  if (sectors.length >= 2) {
    const sorted = [...sectors].sort((a, b) => b.chgPct - a.chgPct);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    parts.push(`${best.name} ${open ? "leads" : "led"} (${pct(best.chgPct)}), ${worst.name} ${open ? "lags" : "lagged"} (${pct(worst.chgPct)}).`);
  }
  if (stocks.length >= 2) {
    const sorted = [...stocks].sort((a, b) => b.chgPct - a.chgPct);
    parts.push(`Biggest big-name moves: ${sorted[0].symbol} ${pct(sorted[0].chgPct)}, ${sorted[sorted.length - 1].symbol} ${pct(sorted[sorted.length - 1].chgPct)}.`);
  }
  return parts.join(" ") || "Market data is loading.";
}

// ── the week ahead ───────────────────────────────────────────────────────────

export type WeekEvent = { at: number; title: string; impact: "high" | "medium"; forecast: string | null; previous: string | null; actual: string | null };

/** PURE. The free weekly calendar (faireconomy) → this week's US events of
 *  high and medium importance, oldest first. Unreadable rows are skipped. */
export function parseWeekEcon(list: unknown, keepMedium = true): WeekEvent[] {
  if (!Array.isArray(list)) return [];
  const out: WeekEvent[] = [];
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    if (r.country !== "USD") continue;
    const impact = String(r.impact ?? "").toLowerCase();
    if (impact !== "high" && !(keepMedium && impact === "medium")) continue;
    const at = Date.parse(String(r.date ?? ""));
    const title = String(r.title ?? "").trim();
    if (!Number.isFinite(at) || !title) continue;
    const s = (v: unknown) => {
      const t = String(v ?? "").trim();
      return t ? t : null;
    };
    out.push({ at, title, impact: impact as WeekEvent["impact"], forecast: s(r.forecast), previous: s(r.previous), actual: s(r.actual) });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ── the tape ─────────────────────────────────────────────────────────────────

export const TAPE: ReadonlyArray<{ symbol: string; label: string; link: string | null; kind: "pct" | "yield" }> = [
  { symbol: "SPY", label: "SPY", link: "SPY", kind: "pct" },
  { symbol: "QQQ", label: "QQQ", link: "QQQ", kind: "pct" },
  { symbol: "DIA", label: "DIA", link: "DIA", kind: "pct" },
  { symbol: "IWM", label: "IWM", link: "IWM", kind: "pct" },
  { symbol: "^VIX", label: "VIX", link: null, kind: "pct" },
  { symbol: "^TNX", label: "10Y yield", link: null, kind: "yield" },
  { symbol: "DX-Y.NYB", label: "Dollar", link: null, kind: "pct" },
  { symbol: "GC=F", label: "Gold", link: null, kind: "pct" },
  { symbol: "CL=F", label: "Oil", link: null, kind: "pct" },
  { symbol: "BTC-USD", label: "Bitcoin", link: null, kind: "pct" },
  { symbol: "ETH-USD", label: "Ether", link: null, kind: "pct" },
];

// ── watchlist (stored on this device) ───────────────────────────────────────

export const WATCH_KEY = "august.watch.v1";
export const VISIT_KEY = "august.visit.v1";
export const WATCH_MAX = 20;
export const WATCH_STARTERS = ["SPY", "NVDA", "AAPL", "TSLA", "BTC-USD"] as const;

/** PURE. A stored watchlist → clean tickers, no repeats, at most WATCH_MAX. */
export function parseWatch(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const x of v) {
      const s = typeof x === "string" ? x.trim().toUpperCase() : "";
      if (/^[A-Z^][A-Z0-9.=\-^]{0,11}$/.test(s) && !out.includes(s)) out.push(s);
      if (out.length >= WATCH_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function addWatch(list: string[], sym: string): string[] {
  const s = sym.trim().toUpperCase();
  if (!s || list.includes(s)) return list;
  return [s, ...list].slice(0, WATCH_MAX);
}
export function removeWatch(list: string[], sym: string): string[] {
  return list.filter((x) => x !== sym);
}

export type Snapshot = { at: number; prices: Record<string, number> };
export type Visits = { base: Snapshot | null; last: Snapshot | null };

/** Two visits count as different once this much time separates them. */
export const VISIT_GAP_MS = 2 * 3_600_000;

export function parseVisits(raw: string | null): Visits {
  try {
    const v = JSON.parse(raw ?? "null");
    const ok = (s: unknown): s is Snapshot =>
      !!s && typeof s === "object" && Number.isFinite((s as Snapshot).at) && !!(s as Snapshot).prices && typeof (s as Snapshot).prices === "object";
    return { base: ok(v?.base) ? v.base : null, last: ok(v?.last) ? v.last : null };
  } catch {
    return { base: null, last: null };
  }
}

/** PURE. Record this visit's prices. When the stored "last" visit is older
 *  than VISIT_GAP_MS it becomes the base that "since your last visit"
 *  compares against; reloads within the gap keep the same base. */
export function rollVisits(v: Visits, now: number, prices: Record<string, number>): Visits {
  const base = v.last && now - v.last.at >= VISIT_GAP_MS ? v.last : v.base;
  const merged = { ...(v.last && now - v.last.at < VISIT_GAP_MS ? v.last.prices : {}), ...prices };
  return { base, last: { at: now, prices: merged } };
}

/** PURE. The % change since the base visit, or null when unknown. */
export function sinceVisit(v: Visits, sym: string, price: number): number | null {
  const was = v.base?.prices[sym];
  if (was == null || !(was > 0) || !(price > 0)) return null;
  return Math.round((price / was - 1) * 10_000) / 100;
}

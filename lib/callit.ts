// REVIVAL P19 — CALL IT. A big name reports earnings soon and its options
// price in a move of about X% either way. Will the real move be BIGGER or
// SMALLER than that? One tap. After the report, August checks the stock's
// first close after the news against the close before it and says who was
// right. Streaks, the crowd's split and a push with the result keep people
// coming back.
//
// Size only, never direction, and never a trade. The "priced in" move is the
// at-the-money straddle into the first expiry on or after the report
// (lib/earnings expectedMove), so it covers a few days, not the report alone;
// the card says so. All data is DELAYED and free (Yahoo).
//
// PURE: reactionMove, gradeCall, nextScore, resultLine, isSettled, parseLocal.

import type { DailyBar } from "./markets";

export type CallPick = "bigger" | "smaller";
export type Session = "before the open" | "after the close" | null;

export type CallCard = {
  id: string;
  symbol: string;
  name: string;
  price: number;
  earningsAt: number;
  reportDay: string;
  session: Session;
  estimated: boolean;
  movePct: number;
  low: number;
  high: number;
  crowd: { bigger: number; smaller: number } | null;
  mine: CallPick | null;
};

export type CallScore = { streak: number; best: number; right: number; total: number };
export const EMPTY_SCORE: CallScore = { streak: 0, best: 0, right: 0, total: 0 };

export const CALLIT_WINDOW_DAYS = 14;
export const CALLIT_MAX_CARDS = 6;
export const CALLIT_RULES =
  "Bigger wins when the stock's first close after the report moves more than the options priced in, either way. Smaller wins otherwise. The move priced in is the at-the-money straddle into the first expiry after the report, so it can cover a few days. Delayed Yahoo data. A game, not advice.";

export const cardId = (symbol: string, reportDay: string) => `${symbol}:${reportDay}`;

/** PURE. "SYM:YYYY-MM-DD" → parts, or null. */
export function parseCardId(id: unknown): { symbol: string; reportDay: string } | null {
  const m = /^([A-Z]{1,5}):(\d{4}-\d{2}-\d{2})$/.exec(String(id ?? ""));
  return m ? { symbol: m[1], reportDay: m[2] } : null;
}

function etYmd(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
function etMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(new Date(ms));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

/** PURE. Is the close of `day` (YYYY-MM-DD, New York) final at `now`? */
export function isSettled(day: string, now: number): boolean {
  const today = etYmd(now);
  if (day < today) return true;
  return day === today && etMinutes(now) >= 16 * 60 + 20;
}

/** PURE. The stock's reaction to the report: the first close after the news
 *  against the last close before it. A before-the-open report reacts the same
 *  day; an after-the-close one reacts the next day; with no time given, the
 *  close before the report day against the close after it (covers both).
 *  Null until that close is final. */
export function reactionMove(
  bars: readonly DailyBar[],
  reportDay: string,
  session: Session,
  now: number,
): { fromDay: string; toDay: string; pct: number } | null {
  const days = bars
    .filter((b) => Number.isFinite(b.c) && b.c > 0)
    .map((b) => ({ day: etYmd(b.t * 1000), c: b.c }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const before = [...days].reverse().find((d) => d.day < reportDay);
  const on = days.find((d) => d.day === reportDay);
  const after = days.find((d) => d.day > reportDay);
  let from: { day: string; c: number } | undefined;
  let to: { day: string; c: number } | undefined;
  if (session === "before the open") {
    from = before;
    to = on;
  } else if (session === "after the close") {
    from = on;
    to = after;
  } else {
    from = before;
    to = after;
  }
  if (!from || !to || !isSettled(to.day, now)) return null;
  return { fromDay: from.day, toDay: to.day, pct: Math.round((to.c / from.c - 1) * 10000) / 100 };
}

/** PURE. Was the pick right? */
export function gradeCall(pick: CallPick, movePct: number, actualPct: number): boolean {
  const big = Math.abs(actualPct) > movePct;
  return pick === "bigger" ? big : !big;
}

/** PURE. The score after one graded call. */
export function nextScore(s: CallScore, right: boolean): CallScore {
  const streak = right ? s.streak + 1 : 0;
  return { streak, best: Math.max(s.best, streak), right: s.right + (right ? 1 : 0), total: s.total + 1 };
}

/** PURE. One plain line on how a call turned out. */
export function resultLine(symbol: string, pick: CallPick, movePct: number, actualPct: number, right: boolean): string {
  const dir = actualPct >= 0 ? "up" : "down";
  const vs = Math.abs(actualPct) > movePct ? "more" : "less";
  return `${symbol} closed ${dir} ${Math.abs(actualPct).toFixed(1)}% after its report, ${vs} than the ${movePct.toFixed(1)}% priced in. You said ${pick}: ${right ? "you called it." : "not this time."}`;
}

/** PURE. The crowd split as whole percents, or null with no picks. */
export function crowdSplit(c: { bigger: number; smaller: number } | null): { bigger: number; smaller: number } | null {
  if (!c) return null;
  const n = c.bigger + c.smaller;
  if (n <= 0) return null;
  const b = Math.round((c.bigger / n) * 100);
  return { bigger: b, smaller: 100 - b };
}

// ── this device's picks (works on the read-only preview too) ────────────────

export const CALLIT_LOCAL_KEY = "august.callit.v1";

export type LocalPick = {
  pick: CallPick;
  symbol: string;
  reportDay: string;
  session: Session;
  movePct: number;
  at: number;
  /** set once graded */
  actualPct?: number;
  right?: boolean;
};
export type LocalCalls = { picks: Record<string, LocalPick>; score: CallScore };

/** PURE. Whatever was stored, as a safe LocalCalls. */
export function parseLocal(raw: string | null): LocalCalls {
  const out: LocalCalls = { picks: {}, score: { ...EMPTY_SCORE } };
  if (!raw) return out;
  try {
    const j = JSON.parse(raw) as Partial<LocalCalls>;
    const s = j?.score;
    if (s && [s.streak, s.best, s.right, s.total].every((n) => Number.isInteger(n) && (n as number) >= 0)) out.score = s as CallScore;
    for (const [id, p] of Object.entries(j?.picks ?? {})) {
      if (!parseCardId(id) || !p || (p.pick !== "bigger" && p.pick !== "smaller") || !(Number(p.movePct) > 0)) continue;
      out.picks[id] = p as LocalPick;
    }
  } catch {
    /* corrupt: start over */
  }
  // keep the newest 60 so the store stays small
  const ids = Object.keys(out.picks).sort((a, b) => (out.picks[b].at ?? 0) - (out.picks[a].at ?? 0)).slice(0, 60);
  out.picks = Object.fromEntries(ids.map((id) => [id, out.picks[id]]));
  return out;
}

// ── REVIVAL P20 — results night: the board, the top 10, the share card ──────

export type CallResult = {
  id: string;
  symbol: string;
  reportDay: string;
  movePct: number;
  actualPct: number;
  /** which side won */
  won: CallPick;
  /** players who picked, and the share of them who were right (whole %) */
  players: number;
  rightPct: number | null;
};

/** PURE. One graded card as a result row. */
export function toResult(
  id: string,
  meta: { symbol: string; reportDay: string; movePct: number },
  actualPct: number,
  crowd: { bigger: number; smaller: number } | null,
): CallResult {
  const won: CallPick = Math.abs(actualPct) > meta.movePct ? "bigger" : "smaller";
  const players = crowd ? crowd.bigger + crowd.smaller : 0;
  const rightPct = players ? Math.round(((won === "bigger" ? crowd!.bigger : crowd!.smaller) / players) * 100) : null;
  return { id, symbol: meta.symbol, reportDay: meta.reportDay, movePct: meta.movePct, actualPct, won, players, rightPct };
}

/** PURE. Results newest first, only the last `days` days of reports. */
export function recentOnly(rows: CallResult[], now: number, days = 21, max = 6): CallResult[] {
  const cut = etYmd(now - days * 864e5);
  return rows
    .filter((r) => r.reportDay >= cut)
    .sort((a, b) => (a.reportDay < b.reportDay ? 1 : a.reportDay > b.reportDay ? -1 : a.symbol.localeCompare(b.symbol)))
    .slice(0, max);
}

/** PURE. Players ranked by right calls, then best streak, then fewest tries.
 *  Ties share a rank. Returns the top `max` and where `me` stands. */
export function rankPlayers(
  all: Array<{ pid: string; s: CallScore }>,
  me: string | null,
  max = 10,
): { top: Array<{ pid: string; rank: number; s: CallScore }>; mine: { rank: number; of: number; s: CallScore } | null } {
  const rows = all
    .filter((x) => x.s.right > 0)
    .sort((a, b) => b.s.right - a.s.right || b.s.best - a.s.best || a.s.total - b.s.total || a.pid.localeCompare(b.pid));
  const ranked: Array<{ pid: string; rank: number; s: CallScore }> = [];
  rows.forEach((x, i) => {
    const prev = ranked[i - 1];
    const tie = prev && prev.s.right === x.s.right && prev.s.best === x.s.best && prev.s.total === x.s.total;
    ranked.push({ pid: x.pid, s: x.s, rank: tie ? prev.rank : i + 1 });
  });
  const found = me ? ranked.find((x) => x.pid === me) : undefined;
  return { top: ranked.slice(0, max), mine: found ? { rank: found.rank, of: ranked.length, s: found.s } : null };
}

/** A shared call: what the card said and what the player picked. */
export type ShareAsk = { symbol: string; reportDay: string; session: Session; movePct: number; pick: CallPick };

const sessionCodeOf = (s: Session) => (s === "before the open" ? "open" : s === "after the close" ? "close" : "");

/** PURE. The query string a share link carries. */
export function shareQuery(p: ShareAsk): string {
  return new URLSearchParams({ s: p.symbol, d: p.reportDay, x: sessionCodeOf(p.session), m: p.movePct.toFixed(1), p: p.pick }).toString();
}

/** PURE. A share link's query back into a call, or null when it's not one. */
export function parseShare(q: { s?: string; d?: string; x?: string; m?: string; p?: string }): ShareAsk | null {
  const id = parseCardId(`${String(q.s ?? "").toUpperCase()}:${q.d ?? ""}`);
  const movePct = Number(q.m);
  const pick = q.p === "bigger" || q.p === "smaller" ? q.p : null;
  if (!id || !pick || !Number.isFinite(movePct) || movePct < 0.5 || movePct > 60) return null;
  const session: Session = q.x === "open" ? "before the open" : q.x === "close" ? "after the close" : null;
  return { symbol: id.symbol, reportDay: id.reportDay, session, movePct: Math.round(movePct * 10) / 10, pick };
}

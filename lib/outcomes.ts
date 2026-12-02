// REVIVAL-P1 — how a call ended. PURE: the cron supplies bars and the clock.
//
//   TARGET_HIT  a daily high (long) / low (short) reached the stated target
//   STOPPED     a daily low (long) / high (short) reached the stated stop
//   EXPIRED     never triggered within IDEA_EXPIRE_DAYS of creation, or
//               triggered but neither level was reached within that window
//
// Rules that keep the record honest:
//  - only a TRIGGERED evaluation can hit or stop; the scan starts the session
//    AFTER the trigger close (the trigger bar itself is never re-used)
//  - when one bar spans both levels we cannot know the order, so we take the
//    conservative reading: STOPPED
//  - a call with no single readable target and stop is never graded
//  - R = reward per unit of risk; a stop is −1, a target is |T−E|/|E−S|,
//    a triggered expiry is marked at its last close. Untriggered expiry has
//    no R (no position existed) and never counts toward the win rate.

import type { DailyBar } from "./markets";
import { statedPriceNumbers, type Idea } from "./ideas";

export type OutcomeResult = "TARGET_HIT" | "STOPPED" | "EXPIRED";

export type IdeaOutcome = {
  result: OutcomeResult;
  /** when the outcome happened (bar time, or the pass time for expiry), epoch ms */
  at: number;
  /** the price that decided it (target, stop, or last close); null if none */
  price: number | null;
  /** reward in units of risk; null when no position existed */
  r: number | null;
  /** plain-English cause */
  reason: string;
};

export const DEFAULT_EXPIRE_DAYS = 30;
const DAY = 86_400_000;

export function expireDays(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.IDEA_EXPIRE_DAYS);
  return Number.isFinite(n) && n >= 1 && n <= 365 ? Math.floor(n) : DEFAULT_EXPIRE_DAYS;
}

/** The single price a free-form level states, or null when it states none or several. */
export function singleLevel(text: string | undefined): number | null {
  if (!text) return null;
  const nums = [...statedPriceNumbers(text)];
  return nums.length === 1 ? nums[0] : null;
}

export type Geometry = { dir: "long" | "short"; entry: number; target: number; stop: number };

/** Direction comes from the levels themselves, so a mislabeled side can't flip a grade. */
export function geometry(entry: number | null, target: number | null, stop: number | null): Geometry | null {
  if (entry == null || target == null || stop == null) return null;
  if (target > entry && stop < entry) return { dir: "long", entry, target, stop };
  if (target < entry && stop > entry) return { dir: "short", entry, target, stop };
  return null;
}

function rOf(g: Geometry, exit: number): number {
  const risk = Math.abs(g.entry - g.stop);
  if (risk <= 0) return 0;
  const signed = g.dir === "long" ? exit - g.entry : g.entry - exit;
  return Math.round((signed / risk) * 100) / 100;
}

type Gradable = Pick<Idea, "target" | "stop" | "createdAt" | "evaluation">;

export function judgeOutcome(
  idea: Gradable,
  bars: DailyBar[],
  now: number,
  days: number = DEFAULT_EXPIRE_DAYS,
): IdeaOutcome | null {
  const ev = idea.evaluation;
  const windowMs = days * DAY;

  if (ev?.state === "TRIGGERED") {
    const g = geometry(ev.level, singleLevel(idea.target), singleLevel(idea.stop));
    if (!g) return null; // ungradable — never invent a level
    const after = bars.filter((b) => b.t * 1000 > ev.at).sort((a, b) => a.t - b.t);
    for (const b of after) {
      const stopHit = g.dir === "long" ? b.l <= g.stop : b.h >= g.stop;
      const targetHit = g.dir === "long" ? b.h >= g.target : b.l <= g.target;
      if (stopHit) {
        return {
          result: "STOPPED",
          at: b.t * 1000,
          price: g.stop,
          r: -1,
          reason: targetHit
            ? `one session reached both ${g.target} and ${g.stop}; graded as stopped (order unknown)`
            : `traded through the ${g.stop} stop`,
        };
      }
      if (targetHit) {
        return { result: "TARGET_HIT", at: b.t * 1000, price: g.target, r: rOf(g, g.target), reason: `reached the ${g.target} target` };
      }
    }
    if (now - ev.at >= windowMs) {
      const last = after.length ? after[after.length - 1].c : ev.price;
      return {
        result: "EXPIRED",
        at: now,
        price: last ?? null,
        r: last != null ? rOf(g, last) : null,
        reason: `triggered but reached neither level within ${days} days`,
      };
    }
    return null;
  }

  if ((ev?.state === "ARMED" || !ev) && now - idea.createdAt >= windowMs) {
    return { result: "EXPIRED", at: now, price: null, r: null, reason: `never triggered within ${days} days` };
  }
  return null;
}

export type TrackRecord = {
  graded: number;
  wins: number;
  losses: number;
  expired: number;
  /** wins / (wins + losses); null when nothing decided */
  winRate: number | null;
  /** mean R over outcomes that had a position; null when none */
  avgR: number | null;
  label: "CALCULATED";
};

export function trackRecord(outcomes: IdeaOutcome[]): TrackRecord {
  const wins = outcomes.filter((o) => o.result === "TARGET_HIT").length;
  const losses = outcomes.filter((o) => o.result === "STOPPED").length;
  const expired = outcomes.filter((o) => o.result === "EXPIRED").length;
  const rs = outcomes.map((o) => o.r).filter((r): r is number => typeof r === "number");
  const decided = wins + losses;
  return {
    graded: outcomes.length,
    wins,
    losses,
    expired,
    winRate: decided ? Math.round((wins / decided) * 1000) / 1000 : null,
    avgR: rs.length ? Math.round((rs.reduce((a, b) => a + b, 0) / rs.length) * 100) / 100 : null,
    label: "CALCULATED",
  };
}

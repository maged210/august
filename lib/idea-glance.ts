// REVIVAL P5b — THE GLANCE. Maged's ask: on a phone an idea should read in a
// second, with very little text, and say what to do. This is the one pure
// reduction every short card uses: the ticker, the side, and three numbers
// (entry, target, stop), each a bare level or null. The words behind them stay
// one tap away (the idea page, or "Why" on the card); nothing here rewrites a
// stated level, it only lifts the number out of it.
import type { PublicIdea } from "./ideas";
import { parseEntryTrigger } from "./ideas";
import { fmtDay, fmtLevel, numOf, sideOf } from "./idea-card";
import { presentAs } from "./tiers";

export type Glance = {
  sym: string;
  side: "LONG" | "SHORT" | "WATCH";
  entry: { level: number; dir: "above" | "below" } | null;
  target: number | null;
  stop: number | null;
  /** one short line: what would make this idea act, or why it can't yet */
  line: string;
};

type GlanceInput = Pick<PublicIdea, "instrument" | "side" | "entry" | "target" | "stop" | "evaluation" | "outcome">;

export function glanceOf(idea: GlanceInput): Glance {
  const sym = idea.instrument.trim().toUpperCase();
  const watch = presentAs(idea) === "WATCH";
  const resolved = sideOf(idea);
  const side: Glance["side"] = watch ? "WATCH" : resolved?.side ?? "WATCH";
  const sideArg = idea.side === "long" || idea.side === "short" ? idea.side : undefined;
  const trig = idea.entry ? parseEntryTrigger(idea.entry, sideArg) : null;
  const entry = trig && trig.kind === "level" ? { level: trig.level, dir: trig.dir } : null;
  const target = numOf(idea.target);
  const stop = numOf(idea.stop);
  return { sym, side, entry, target, stop, line: lineOf(idea, side, entry) };
}

function lineOf(idea: GlanceInput, side: Glance["side"], entry: Glance["entry"]): string {
  const o = idea.outcome;
  if (o) {
    const r = o.r != null ? ` (${o.r > 0 ? "+" : ""}${o.r.toFixed(1)}R)` : "";
    return o.result === "TARGET_HIT" ? `Hit its target${r}.` : o.result === "STOPPED" ? `Stopped out${r}.` : "Expired without a result.";
  }
  if (side === "WATCH") return entry ? `Watch ${entry.dir} ${fmtLevel(entry.level)}. No full trade plan yet.` : "Watch only. No clear entry level yet.";
  const state = idea.evaluation?.state;
  // the crossing can be old, so say when it was seen rather than "in play now"
  if (state === "TRIGGERED") {
    const at = idea.evaluation?.at;
    const day = at ? fmtDay(at).charAt(0) + fmtDay(at).slice(1).toLowerCase() : null;
    return day ? `Entry level crossed, last checked ${day}. No result recorded yet.` : "Entry level crossed. No result recorded yet.";
  }
  if (entry) return `Waiting for a move ${entry.dir} ${fmtLevel(entry.level)}.`;
  return "No clear entry level yet.";
}

/** a level for a tight cell: the number, or a dash when none was stated */
export function cell(n: number | null): string {
  return n == null ? "—" : fmtLevel(n);
}

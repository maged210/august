// REVIVAL-P6/P7 — what a shared idea says about itself. PURE.
import type { Idea, PublicIdea } from "./ideas";
import { presentAs } from "./tiers";

/** Only what the public may see: a live call, or a closed call with an outcome. */
export function isPublicIdea(i: Pick<Idea, "status" | "outcome"> | null): boolean {
  if (!i) return false;
  return i.status === "live" || (i.status === "closed" && !!i.outcome);
}

const OUTCOME_WORD = { TARGET_HIT: "Target hit", STOPPED: "Stopped", EXPIRED: "Expired" } as const;

export function shareTitle(i: Pick<PublicIdea, "instrument" | "side" | "evaluation" | "outcome">): string {
  const as = presentAs(i);
  const side = as === "WATCH" ? "watch" : i.side === "short" ? "short" : i.side === "long" ? "long" : "idea";
  const tail = i.outcome ? ` · ${OUTCOME_WORD[i.outcome.result]}` : "";
  return `${i.instrument.trim().toUpperCase()} ${side}${tail} · AUGUST`;
}

export function shareDescription(i: Pick<PublicIdea, "thesis" | "entry" | "target" | "stop">): string {
  const levels = [`entry ${i.entry}`, `target ${i.target}`, i.stop ? `stop ${i.stop}` : null].filter(Boolean).join(" · ");
  const thesis = i.thesis.replace(/\s+/g, " ").trim();
  const short = thesis.length > 150 ? `${thesis.slice(0, 147).trimEnd()}…` : thesis;
  return `${short} (${levels}). Research, not investment advice.`;
}

export function outcomeWord(r: keyof typeof OUTCOME_WORD): string {
  return OUTCOME_WORD[r];
}

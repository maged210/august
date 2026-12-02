// REVIVAL P0 — stale book. A read-only PROPOSAL of ideas to retire. Nothing
// here writes: the owner applies each row with a tap in /admin, through the
// existing PATCH path. L7: park, don't delete — closing keeps the row.

import type { Idea } from "./ideas";

export const LIVE_MAX_DAYS = 30;
export const REVIEW_MAX_DAYS = 14;
const DAY_MS = 86_400_000;

export type RetirementRow = {
  id: string;
  instrument: string;
  status: Idea["status"];
  ageDays: number;
  state: string;
  reason: string;
  action: "close" | "deny_stale";
  /** the exact body the owner's tap sends to PATCH /api/admin/ideas/[id] */
  patch: { status: "closed" } | { status: "denied"; denyReason: "stale" };
};

/** PURE. Which live and review ideas should be retired, and why. */
export function proposeRetirement(ideas: Idea[], now: number): RetirementRow[] {
  const rows: RetirementRow[] = [];
  for (const i of ideas) {
    const ageDays = Math.floor((now - (i.updatedAt || i.createdAt)) / DAY_MS);
    const state = i.evaluation?.state ?? "UNGRADED";
    if (i.status === "live") {
      let reason = "";
      if (state === "STALE") reason = "the daily pass marked it stale";
      else if (ageDays > LIVE_MAX_DAYS && state !== "TRIGGERED") reason = `no trigger in ${ageDays} days`;
      if (reason) {
        rows.push({ id: i.id, instrument: i.instrument, status: i.status, ageDays, state, reason, action: "close", patch: { status: "closed" } });
      }
    } else if (i.status === "review" && ageDays > REVIEW_MAX_DAYS) {
      rows.push({
        id: i.id,
        instrument: i.instrument,
        status: i.status,
        ageDays,
        state,
        reason: `waiting in review for ${ageDays} days`,
        action: "deny_stale",
        patch: { status: "denied", denyReason: "stale" },
      });
    }
  }
  return rows.sort((a, b) => b.ageDays - a.ageDays);
}

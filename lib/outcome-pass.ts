// REVIVAL-P1 — the daily OUTCOME PASS. SERVER ONLY. Runs in the 22:10 UTC
// cron right after the book pass, so it sees tonight's TRIGGERED marks.
// Judges every live idea with lib/outcomes and closes the ones that ended.
// Writes only where lib/write-guard allows (production), so a preview can
// never close a real call.

import { deskSymbolFor } from "@/lib/desk-symbols";
import { closeIdeaWithOutcome, listIdeas } from "@/lib/ideas";
import { getDailyBars } from "@/lib/markets";
import { expireDays, judgeOutcome, type OutcomeResult } from "@/lib/outcomes";
import { writesAllowed, writesOffReason } from "@/lib/write-guard";

export type OutcomePassResult = {
  ran: boolean;
  reason?: string;
  checked: number;
  closed: Partial<Record<OutcomeResult, number>>;
};

export async function runOutcomePass(now: number = Date.now()): Promise<OutcomePassResult> {
  if (!writesAllowed()) return { ran: false, reason: writesOffReason(), checked: 0, closed: {} };
  const live = (await listIdeas("live")).filter((i) => !i.outcome);
  const days = expireDays();
  const closed: Partial<Record<OutcomeResult, number>> = {};
  const barsFor = new Map<string, Awaited<ReturnType<typeof getDailyBars>>>();
  for (const idea of live) {
    let bars: Awaited<ReturnType<typeof getDailyBars>> = [];
    if (idea.evaluation?.state === "TRIGGERED") {
      const sym = deskSymbolFor(idea.instrument);
      if (!barsFor.has(sym)) barsFor.set(sym, await getDailyBars(sym));
      bars = barsFor.get(sym) ?? [];
      // no bars is a data gap, not evidence: skip rather than expire
      if (!bars.length) continue;
    }
    const outcome = judgeOutcome(idea, bars, now, days);
    if (!outcome) continue;
    if (await closeIdeaWithOutcome(idea.id, outcome)) {
      closed[outcome.result] = (closed[outcome.result] ?? 0) + 1;
    }
  }
  return { ran: true, checked: live.length, closed };
}

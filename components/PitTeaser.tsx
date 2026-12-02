"use client";

// REVIVAL-P2 — THE PIT teaser at the foot of the front page: one line about
// today's shared daily round and a door in. SIMULATED, always labeled.

import { dailyNumber } from "@/lib/pit-share";
import DataTag from "@/components/DataTag";

export default function PitTeaser({ clock }: { clock: number }) {
  const date = new Date(clock).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return (
    <section className="td-card pt" aria-label="The Pit">
      <div className="td-head">
        <h2 className="td-label">The Pit</h2>
        <DataTag kind="sim" title="a trading game on simulated prices; no real money, no real orders" />
      </div>
      <p className="td-title">Daily Pit #{dailyNumber(date)} is open. Three tries, best run posts.</p>
      <div className="td-foot">
        <span className="td-meta">Start with $10,000 of play money.</span>
        <a className="td-link" href="/?view=pit">
          Play →
        </a>
      </div>
    </section>
  );
}

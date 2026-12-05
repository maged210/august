"use client";

// REVIVAL-P6 — THE RECORD tab: every graded call (target hit, stopped,
// expired) and the summary computed from them. CALCULATED, labeled so.

import { useIntelRead } from "@/lib/use-intel-read";
import type { PublicIdea } from "@/lib/ideas";
import type { TrackRecord } from "@/lib/outcomes";
import { outcomeWord } from "@/lib/idea-share";
import DataTag from "@/components/DataTag";
import "@/app/front.css";

export default function RecordPanel() {
  const read = useIntelRead<PublicIdea>("/api/ideas/record", "record", 10 * 60_000);
  const summary = read.state === "ok" ? (read.body.summary as TrackRecord | null) : null;
  return (
    <div className="rp">
      <div className="rp-head">
        <span className="v4-stat-l">The record</span>
        {read.state === "ok" ? (
          <DataTag kind="calc" title="win rate = target hits ÷ (hits + stops); average R over calls that had a position" />
        ) : read.state === "unavailable" ? (
          <DataTag kind="unavail" title={read.reason} />
        ) : null}
      </div>
      {read.state === "pending" ? (
        <p className="td-meta">Loading…</p>
      ) : read.state === "unavailable" ? (
        <p className="td-meta">The record can&apos;t be read right now: {read.reason}.</p>
      ) : read.rows.length === 0 ? (
        <p className="td-meta">No call has been graded yet. Calls are graded after the close, once they hit a target or stop or run out of time.</p>
      ) : (
        <>
          {summary ? (
            <div className="v4-stats">
              <span className="v4-stat">
                <span className="v4-stat-l">Win rate</span>
                <span className="v4-stat-v">{summary.winRate == null ? "—" : `${Math.round(summary.winRate * 100)}%`}</span>
                <span className="v4-stat-sub">
                  {summary.wins} hit · {summary.losses} stopped
                </span>
              </span>
              <span className="v4-stat">
                <span className="v4-stat-l">Avg R</span>
                <span className="v4-stat-v">{summary.avgR == null ? "—" : `${summary.avgR > 0 ? "+" : ""}${summary.avgR}R`}</span>
              </span>
              <span className="v4-stat">
                <span className="v4-stat-l">Expired</span>
                <span className="v4-stat-v">{summary.expired}</span>
              </span>
            </div>
          ) : null}
          <ul className="rp-list">
            {read.rows.map((i) =>
              i.outcome ? (
                <li key={i.id} className="rp-row">
                  <a className="ti-sym" href={`/ideas/${encodeURIComponent(i.id)}`}>
                    {i.instrument}
                  </a>
                  <span className={`rp-res rp-${i.outcome.result.toLowerCase()}`}>{outcomeWord(i.outcome.result)}</span>
                  <span className="td-num">{i.outcome.r == null ? "" : `${i.outcome.r > 0 ? "+" : ""}${i.outcome.r}R`}</span>
                  <span className="td-meta">
                    {new Date(i.outcome.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}
                  </span>
                </li>
              ) : null,
            )}
          </ul>
        </>
      )}
    </div>
  );
}

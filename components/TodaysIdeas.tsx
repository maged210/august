"use client";

// REVIVAL-P2 — TODAY'S IDEAS, the first thing on the front page. Reads the
// live book the brief already holds; nothing fetched here. Up to five full
// cards: today's calls first, then this week's to fill. Every card says
// whether it is a TRADE or a WATCH (the watch rule, lib/tiers), its status
// in words, and its levels exactly as stated.

import type { PublicIdea } from "@/lib/ideas";
import { relativeTime } from "@/lib/ideas";
import { statusOf, statusText, thesisExcerpt } from "@/lib/idea-card";
import { cell, glanceOf } from "@/lib/idea-glance";
import { emptyTodayLine, groupByTier, TIER_LABEL } from "@/lib/tiers";
import DataTag from "@/components/DataTag";

const MAX = 5;

export function ideaHref(id: string): string {
  return `/ideas/${encodeURIComponent(id)}`;
}

export function IdeaTile({ idea, clock, onAsk }: { idea: PublicIdea; clock: number; onAsk?: (q: string) => void }) {
  // P5b — THE GLANCE: ticker, side, three numbers, one line, one button. The
  // write-up waits behind "Why" so a phone reads the card in a second.
  const g = glanceOf(idea);
  const chip = statusOf(idea);
  return (
    <li className={`ti-card ti-g ti-${g.side.toLowerCase()}`}>
      <div className="ti-top">
        <a className="ti-sym" href={ideaHref(idea.id)}>
          {g.sym}
        </a>
        <span className={`ti-kind ti-kind-${g.side === "WATCH" ? "watch" : "trade"} ti-side-${g.side.toLowerCase()}`}>{g.side}</span>
        <span className={`ti-status tone-${chip.tone}`}>{statusText(chip)}</span>
      </div>
      {g.side !== "WATCH" ? (
        <dl className="ti-nums">
          <div>
            <dt>Entry</dt>
            <dd>
              {g.entry ? (
                <>
                  <span className="ti-dir" aria-label={g.entry.dir}>{g.entry.dir === "above" ? "↑" : "↓"}</span>
                  {cell(g.entry.level)}
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd className="ti-up">{cell(g.target)}</dd>
          </div>
          <div>
            <dt>Stop</dt>
            <dd className="ti-down">{cell(g.stop)}</dd>
          </div>
        </dl>
      ) : null}
      <p className="ti-line">{g.line}</p>
      <div className="ti-foot">
        <a className="ti-go" href={ideaHref(idea.id)}>
          Open
        </a>
        <details className="ti-why">
          <summary>Why</summary>
          <p className="ti-thesis">{thesisExcerpt(idea.thesis, 220)}</p>
          <p className="ti-whymeta">
            stated {relativeTime(idea.updatedAt, clock)}
            {onAsk ? (
              <>
                {" · "}
                <button
                  type="button"
                  className="td-textbtn"
                  onClick={() => onAsk(`Walk me through the ${idea.instrument} idea: ${thesisExcerpt(idea.thesis, 200)}`)}
                >
                  Ask August
                </button>
              </>
            ) : null}
          </p>
        </details>
      </div>
    </li>
  );
}

export default function TodaysIdeas({
  live,
  liveErr,
  clock,
  onAsk,
}: {
  live: PublicIdea[] | null;
  liveErr: string | null;
  clock: number;
  onAsk?: (q: string) => void;
}) {
  const tiers = live ? groupByTier(live, clock) : null;
  const today = tiers ? tiers.TODAY.slice(0, MAX) : [];
  const fill = tiers ? tiers.THIS_WEEK.slice(0, Math.max(0, Math.min(3, MAX - today.length))) : [];
  const empty = tiers ? emptyTodayLine(tiers) : null;
  return (
    <section className="td-card ti" aria-label="Today's ideas">
      <div className="td-head">
        <h2 className="td-label">Today&apos;s ideas</h2>
        {liveErr !== null ? <DataTag kind="unavail" title={`the ideas board is unreachable: ${liveErr}`} /> : null}
      </div>
      {live === null ? (
        <p className="td-meta">{liveErr !== null ? "The ideas board can't be reached right now." : "loading…"}</p>
      ) : (
        <>
          {empty ? <p className="ti-empty">{empty}</p> : null}
          {today.length ? (
            <ul className="ti-list">
              {today.map((i) => (
                <IdeaTile key={i.id} idea={i} clock={clock} onAsk={onAsk} />
              ))}
            </ul>
          ) : null}
          {fill.length ? (
            <>
              <p className="td-sublabel ti-tier">{TIER_LABEL.THIS_WEEK}</p>
              <ul className="ti-list">
                {fill.map((i) => (
                  <IdeaTile key={i.id} idea={i} clock={clock} onAsk={onAsk} />
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
      <div className="td-foot">
        <span className="td-meta">Ideas, not advice. Levels are as the source stated them.</span>
        <a className="td-link" href="/?view=terminal">
          All ideas →
        </a>
      </div>
    </section>
  );
}

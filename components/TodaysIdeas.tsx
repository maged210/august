"use client";

// REVIVAL-P2 — TODAY'S IDEAS, the first thing on the front page. Reads the
// live book the brief already holds; nothing fetched here. Up to five full
// cards: today's calls first, then this week's to fill. Every card says
// whether it is a TRADE or a WATCH (the watch rule, lib/tiers), its status
// in words, and its levels exactly as stated.

import type { PublicIdea } from "@/lib/ideas";
import { relativeTime } from "@/lib/ideas";
import { sideOf, statusOf, statusText, thesisExcerpt } from "@/lib/idea-card";
import { emptyTodayLine, groupByTier, presentAs, TIER_LABEL } from "@/lib/tiers";
import DataTag from "@/components/DataTag";

const MAX = 5;

export function ideaHref(id: string): string {
  return `/ideas/${encodeURIComponent(id)}`;
}

function IdeaTile({ idea, clock, onAsk }: { idea: PublicIdea; clock: number; onAsk?: (q: string) => void }) {
  const as = presentAs(idea);
  const side = sideOf(idea);
  const chip = statusOf(idea);
  return (
    <li className={`ti-card ti-${as.toLowerCase()}`}>
      <div className="ti-top">
        <a className="ti-sym" href={ideaHref(idea.id)}>
          {idea.instrument}
        </a>
        <span className={`ti-kind ti-kind-${as.toLowerCase()}`}>{as === "WATCH" ? "WATCH" : side?.side ?? "TRADE"}</span>
        <span className={`ti-status tone-${chip.tone}`}>{statusText(chip)}</span>
      </div>
      <p className="ti-thesis">{thesisExcerpt(idea.thesis, 160)}</p>
      {as === "TRADE" ? (
        <dl className="ti-levels">
          <div>
            <dt>Entry</dt>
            <dd>{idea.entry}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>{idea.target?.trim() || "not stated"}</dd>
          </div>
          <div>
            <dt>Stop</dt>
            <dd>{idea.stop?.trim() || "not stated"}</dd>
          </div>
        </dl>
      ) : (
        <p className="ti-watchnote">No crossable level stated yet, so this is a watch, not a trade.</p>
      )}
      <div className="ti-foot">
        <span>stated {relativeTime(idea.updatedAt, clock)}</span>
        <span className="ti-actions">
          {onAsk ? (
            <button
              type="button"
              className="td-textbtn"
              onClick={() => onAsk(`Walk me through the ${idea.instrument} idea: ${thesisExcerpt(idea.thesis, 200)}`)}
            >
              Ask August →
            </button>
          ) : null}
          <a className="td-link" href={ideaHref(idea.id)}>
            Open →
          </a>
        </span>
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

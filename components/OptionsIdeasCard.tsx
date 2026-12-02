"use client";

// OPTIONS IDEAS (revival/p3-options) — the front-page card: up to three
// defined-risk debit verticals drawn from the live book, priced off Cboe's
// free DELAYED chain. One td-card, the house paper language (DESIGN_LAWS L1).
//
// Self-contained: it fetches GET /api/intel/options-ideas itself. NOT wired
// into HomeBrief / page.tsx / the terminal here — the layout phase places it.
//
// HONESTY (L2, L11, CLAUDE.md):
//   · quotes wear DELAYED, every derived figure wears CALCULATED
//   · "Not a recommendation" and the calls disclaimer are RENDERED TEXT,
//     visible at rest, whenever a spread is on the card
//   · the route's failure renders UNAVAILABLE with its cause; zero rows
//     renders the reasons the live calls didn't qualify — never a blank
//   · rows keep the book's order (newest first); nothing is ranked

import DataTag from "@/components/DataTag";
import Disclaimer from "@/components/Disclaimer";
import { fmtLevel } from "@/lib/idea-card";
import { degradedLine } from "@/lib/wire";
import { fmtEtClock, useIntelRead } from "@/lib/use-intel-read";
import {
  BREAKEVEN_FORMULA,
  DEBIT_FORMULA,
  MAX_GAIN_FORMULA,
  MAX_LOSS_FORMULA,
  NOT_A_RECOMMENDATION,
  RR_FORMULA,
  fmtDollars,
  legsLine,
  type OptionIdeaRow,
  type SkippedIdea,
} from "@/lib/options-ideas";
import "@/app/today.css";
import "@/app/options.css";

export type OptionsIdeasCardProps = {
  /** the read to poll — defaults to the public route */
  endpoint?: string;
  /** rows shown on the card (the rest stay on the wire) — default 3 */
  limit?: number;
  /** poll interval in ms — default 5 min (the chain is delayed and cached 5 min) */
  pollMs?: number;
};

const CALC_TITLE = [DEBIT_FORMULA, MAX_LOSS_FORMULA, MAX_GAIN_FORMULA, BREAKEVEN_FORMULA, RR_FORMULA].join(" · ");

export default function OptionsIdeasCard({
  endpoint = "/api/intel/options-ideas",
  limit = 3,
  pollMs = 5 * 60_000,
}: OptionsIdeasCardProps) {
  const read = useIntelRead<OptionIdeaRow>(endpoint, "rows", pollMs);

  const rows = read.state === "ok" ? read.rows.slice(0, Math.max(0, limit)) : [];
  const skipped: SkippedIdea[] =
    read.state === "ok" && Array.isArray(read.body.skipped) ? (read.body.skipped as SkippedIdea[]) : [];
  const gap = read.state === "ok" ? degradedLine(read.failed) : null;
  const fetchedAt = rows.length ? Math.min(...rows.map((r) => r.chainFetchedAt)) : null;
  const stamp = rows.find((r) => r.chainStamp)?.chainStamp ?? null;

  return (
    <section className="td-card op-card" aria-label="Options ideas">
      <div className="td-head">
        <h2 className="td-label">Options ideas</h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail="Cboe" title={stamp ? `Cboe delayed chain · source stamp ${stamp}` : "Cboe delayed chain"} />
            <DataTag kind="calc" title={CALC_TITLE} />
          </span>
        ) : read.state === "unavailable" ? (
          <DataTag kind="unavail" title={read.reason} />
        ) : null}
      </div>

      {read.state === "pending" ? (
        <p className="td-meta">loading…</p>
      ) : read.state === "unavailable" ? (
        <>
          <p className="td-meta">Options ideas can&apos;t be computed right now.</p>
          {/* L11: the cause is known — say it, in rendered text */}
          <p className="td-meta op-cause">{read.reason}</p>
        </>
      ) : rows.length === 0 ? (
        <>
          <p className="td-meta">No live call qualifies for a defined-risk spread right now.</p>
          {skipped.length ? (
            <ul className="td-rows">
              {skipped.slice(0, 3).map((s) => (
                <li key={s.ideaId} className="td-row">
                  <span className="td-tkr">{s.instrument}</span>
                  <span className="td-meta op-why">{s.reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="td-meta">The desk has no live calls.</p>
          )}
          {gap ? <p className="td-meta">{gap}</p> : null}
        </>
      ) : (
        <>
          <ul className="td-rows op-rows">
            {rows.map((r) => (
              <li key={r.ideaId} className="op-row">
                <div className="op-row-head">
                  <span className="td-tkr">{r.instrument}</span>
                  <span className={`op-side ${r.levels.side === "long" ? "up" : "down"}`}>
                    {r.strategy === "call debit spread" ? "Call debit spread" : "Put debit spread"}
                  </span>
                  <span className="td-num op-legs">
                    {legsLine(r)} · {r.dte}d
                  </span>
                </div>
                <dl className="op-figs">
                  <div>
                    <dt>Net debit</dt>
                    <dd className="td-num">
                      {fmtLevel(r.debit)} <span className="td-muted">({fmtDollars(r.maxLoss)})</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Max gain</dt>
                    <dd className="td-num up">{fmtDollars(r.maxGain)}</dd>
                  </div>
                  <div>
                    <dt>Max loss</dt>
                    <dd className="td-num down">{fmtDollars(r.maxLoss)}</dd>
                  </div>
                  <div>
                    <dt>Breakeven</dt>
                    <dd className="td-num">{fmtLevel(r.breakeven)}</dd>
                  </div>
                  <div>
                    <dt>Reward/risk</dt>
                    <dd className="td-num">{r.rewardRisk.toFixed(2)}</dd>
                  </div>
                </dl>
                <p className="td-meta op-from">
                  From the {r.levels.side} call: entry {fmtLevel(r.levels.entry)} → target {fmtLevel(r.levels.target)}, stop{" "}
                  {fmtLevel(r.levels.stop)}. Buy {r.long.strike} {r.long.right} at {fmtLevel(r.long.ask ?? NaN)} ask, sell{" "}
                  {r.short.strike} {r.short.right} at {fmtLevel(r.short.bid ?? NaN)} bid
                  {r.debitMid !== null ? ` · mid ${fmtLevel(r.debitMid)}` : ""}.
                </p>
              </li>
            ))}
          </ul>
          {gap ? <p className="td-meta">{gap}</p> : null}
          <p className="op-note">
            <strong>{NOT_A_RECOMMENDATION}.</strong> Quotes DELAYED (Cboe); debit, max gain/loss, breakeven and
            reward/risk CALCULATED from them per one contract, at the natural price.
          </p>
          <Disclaimer block={false} className="aug-disc-card" />
        </>
      )}

      <div className="td-foot">
        {fetchedAt !== null ? <span>chain fetched {fmtEtClock(fetchedAt)}</span> : <span />}
        {stamp ? <span>source stamp {stamp}</span> : null}
      </div>
    </section>
  );
}

"use client";

// OPTIONS IDEAS (revival/p3-options) — the front-page card: up to three
// defined-risk debit verticals drawn from the live book, priced off a free delayed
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
import { isSampleId, isSetupId } from "@/lib/setups";
import PayoffChart from "@/components/PayoffChart";
import { verticalPosition } from "@/lib/payoff";
import { degradedLine } from "@/lib/wire";
import { fmtEtClock, useIntelRead } from "@/lib/use-intel-read";
import {
  BREAKEVEN_FORMULA,
  CHANCE_FORMULA,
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

const CALC_TITLE = [DEBIT_FORMULA, MAX_LOSS_FORMULA, MAX_GAIN_FORMULA, BREAKEVEN_FORMULA, RR_FORMULA, CHANCE_FORMULA].join(" · ");

/** "2027-01-15" → "Jan 15" (the expiry is a date, not a moment — no zone math) */
function fmtExpiry(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${d}`;
}

/** "Fri 4:02 PM ET" from the chain's own quote time, else the fetch time */
function stampText(stamp: string | null, fetchedAt: number): string {
  const t = stamp ? Date.parse(stamp) : NaN;
  const at = Number.isFinite(t) ? t : fetchedAt;
  const sameDay = new Date(at).toDateString() === new Date().toDateString();
  return sameDay
    ? `at ${fmtEtClock(at)}`
    : new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";
}

export default function OptionsIdeasCard({
  endpoint = "/api/intel/options-ideas",
  limit = 3,
  pollMs = 5 * 60_000,
}: OptionsIdeasCardProps) {
  const read = useIntelRead<OptionIdeaRow>(endpoint, "rows", pollMs);

  // the labelled sample slip only fills space: drop it once real slips fill the card
  const all = read.state === "ok" ? read.rows : [];
  const real = all.filter((r) => !isSampleId(r.ideaId));
  const rows = (real.length >= Math.min(limit, 3) ? real : all).slice(0, Math.max(0, limit));
  const skipped: SkippedIdea[] =
    read.state === "ok" && Array.isArray(read.body.skipped) ? (read.body.skipped as SkippedIdea[]) : [];
  const gap = read.state === "ok" ? degradedLine(read.failed) : null;
  const fetchedAt = rows.length ? Math.min(...rows.map((r) => r.chainFetchedAt)) : null;
  const stamp = rows.find((r) => r.chainStamp)?.chainStamp ?? null;
  const src = read.state === "ok" && typeof read.body.sourceShort === "string" ? read.body.sourceShort : "delayed";

  return (
    <section className="td-card op-card" aria-label="Options ideas">
      <div className="td-head">
        <h2 className="td-label">
          Options slips
        </h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail={src} title={`${src} delayed chain`} />
            <DataTag kind="calc" title={CALC_TITLE} />
          </span>
        ) : read.state === "unavailable" ? (
          <DataTag kind="unavail" title={read.reason} />
        ) : null}
      </div>
      <p className="td-what">A ready-made options trade for each of today&apos;s trade ideas, with what it costs and the most you could lose.</p>

      {read.state === "pending" ? (
        <p className="td-meta">Loading…</p>
      ) : read.state === "unavailable" ? (
        <>
          <p className="td-meta">Options ideas can&apos;t be computed right now.</p>
          {/* L11: the cause is known — say it, in rendered text */}
          <p className="td-meta op-cause">{read.reason}</p>
        </>
      ) : rows.length === 0 ? (
        <>
          <p className="td-meta">No call or screen setup qualifies for a defined-risk spread right now.</p>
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
          <ul className="op-slips">
            {rows.map((r) => {
              const up = r.levels.side === "long";
              const pays = r.maxLoss > 0 ? (r.maxGain + r.maxLoss) / r.maxLoss : null;
              const chance = r.chanceOfProfit;
              return (
                <li key={r.ideaId} className="op-slip">
                  <div className="op-slip-top">
                    <span className="op-slip-sym">{r.instrument}</span>
                    {isSampleId(r.ideaId) ? <span className="op-slip-sample" title="Made up to show the layout. Not a real call.">Sample</span> : null}
                    <span className={`op-slip-dir ${up ? "up" : "down"}`}>{up ? "▲ Rises" : "▼ Falls"}</span>
                    <span className="op-slip-exp">by {fmtExpiry(r.expiry)}</span>
                  </div>
                  <div className="op-slip-odds">
                    <div className="op-slip-chance" title={CHANCE_FORMULA}>
                      <span className="op-slip-big">{chance !== null ? `${Math.round(chance * 100)}%` : "—"}</span>
                      <span className="op-slip-cap">{chance !== null ? "chance of profit" : "chance not available"}</span>
                    </div>
                    <div className="op-slip-pay">
                      <span className="op-slip-big">{pays !== null ? `${pays.toFixed(1)}×` : "—"}</span>
                      <span className="op-slip-cap">pays back</span>
                    </div>
                  </div>
                  {chance !== null ? (
                    <div className="op-slip-bar" aria-hidden="true">
                      <span style={{ width: `${Math.max(3, Math.round(chance * 100))}%` }} />
                    </div>
                  ) : null}
                  <p className="op-slip-line">
                    Risk <strong className="down">{fmtDollars(r.maxLoss)}</strong> to win up to{" "}
                    <strong className="up">{fmtDollars(r.maxGain)}</strong> if {r.instrument} is{" "}
                    {up ? "above" : "below"} {fmtLevel(r.short.strike)} at expiry.
                  </p>
                  <PayoffChart
                    pos={verticalPosition(r)}
                    price={r.underlying}
                    target={r.levels.target}
                    include={[r.levels.stop]}
                    label={`${r.instrument} ${legsLine(r)}`}
                  />
                  <details className="op-slip-more">
                    <summary>How it&apos;s built</summary>
                    <p className="td-meta">
                      {r.strategy === "call debit spread" ? "Call debit spread" : "Put debit spread"}: {legsLine(r)} · {r.dte} days.
                      Buy {r.long.strike} {r.long.right} at {fmtLevel(r.long.ask ?? NaN)} ask, sell {r.short.strike} {r.short.right} at{" "}
                      {fmtLevel(r.short.bid ?? NaN)} bid. Net debit {fmtLevel(r.debit)}
                      {r.debitMid !== null ? ` (mid ${fmtLevel(r.debitMid)})` : ""}, breakeven {fmtLevel(r.breakeven)}, reward/risk{" "}
                      {r.rewardRisk.toFixed(2)}.
                    </p>
                    <p className="td-meta">
                      {isSampleId(r.ideaId)
                        ? "From a made-up sample idea, not a real call"
                        : isSetupId(r.ideaId)
                        ? `From today's ${r.levels.side === "long" ? "breakout" : "breakdown"} screen`
                        : `From the ${r.levels.side} call`}
                      : entry {fmtLevel(r.levels.entry)} → target {fmtLevel(r.levels.target)}, stop{" "}
                      {fmtLevel(r.levels.stop)}. Chance is an estimate from implied volatility, not a promise.
                    </p>
                  </details>
                </li>
              );
            })}
          </ul>
          {gap ? <p className="td-meta">{gap}</p> : null}
          <p className="op-note">
            <strong>{NOT_A_RECOMMENDATION}.</strong> Quotes DELAYED ({src}). Risk, win, payback, the chart and chance of profit are
            CALCULATED per one contract at the natural price; the chance is an estimate from implied volatility.
          </p>
          <Disclaimer block={false} className="aug-disc-card" />
        </>
      )}

      <div className="td-foot">
        {fetchedAt !== null ? <span>Prices checked {stampText(stamp, fetchedAt)}</span> : <span />}
      </div>
    </section>
  );
}

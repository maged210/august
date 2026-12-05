"use client";

// FLOW · PROXY (revival/p3-options) — an OptionStrat-style flow table over
// lib/markets buildFlow: today's volume against the 3-month average among
// Yahoo's most-active EQUITIES. It is labeled PROXY · UNUSUAL VOLUME and says
// "not options flow" in rendered text: there are no sweeps, blocks, strikes
// or premium here — that is a paid feed this product does not have.
//
// Self-contained: it fetches GET /api/intel/flow itself. NOT wired into
// HomeBrief / page.tsx / the terminal here — the layout phase places it.
//
// Every number wears its label (L2): the column heads carry DELAYED (the
// screener's quotes) and CALCULATED (the multiple); the screener's as-of is
// in the foot. A failed read renders UNAVAILABLE with its cause (L11); an
// empty table is the screener answering with nothing to rank, and says so.

import DataTag from "@/components/DataTag";
import { fmtLevel, fmtPct } from "@/lib/idea-card";
import { fmtEtClock, useIntelRead } from "@/lib/use-intel-read";
import { FLOW_FORMULA, FLOW_LABEL, FLOW_NOT, FLOW_SOURCE } from "@/lib/options-ideas";
import type { FlowItem } from "@/lib/markets";
import "@/app/today.css";
import "@/app/options.css";

export type FlowViewProps = {
  /** the read to poll — defaults to the public route */
  endpoint?: string;
  /** rows shown (buildFlow serves at most 7) — default 7 */
  limit?: number;
  /** poll interval in ms — default 5 min (the screener is cached 5 min) */
  pollMs?: number;
};

/** "48.2M" / "912K" — share counts, compact */
export function fmtVol(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}

const tone = (pct: number) => {
  const r = Number(pct.toFixed(1));
  return r > 0 ? "up" : r < 0 ? "down" : "";
};

export default function FlowView({ endpoint = "/api/intel/flow", limit = 7, pollMs = 5 * 60_000 }: FlowViewProps) {
  const read = useIntelRead<FlowItem>(endpoint, "rows", pollMs);
  const rows = read.state === "ok" ? read.rows.slice(0, Math.max(0, limit)) : [];
  const asOf = read.state === "ok" && typeof read.body.asOf === "string" ? Date.parse(read.body.asOf) : NaN;
  const screened = read.state === "ok" && typeof read.body.screened === "number" ? read.body.screened : null;
  const maxMult = rows.reduce((m, r) => Math.max(m, r.volMult), 0);

  return (
    <section className="td-card op-card op-flow" aria-label="Flow proxy, unusual volume">
      <div className="td-head">
        <h2 className="td-label">Flow</h2>
        {read.state === "unavailable" ? (
          <DataTag kind="unavail" title={read.reason} />
        ) : (
          <DataTag kind="proxy" detail="UNUSUAL VOLUME" title={`${FLOW_SOURCE} · ${FLOW_FORMULA}`} />
        )}
      </div>
      <p className="op-note">
        <strong>{FLOW_LABEL}</strong> — {FLOW_NOT}. Equity volume against its 3-month average; no sweeps, blocks or
        premium.
      </p>

      {read.state === "pending" ? (
        <p className="td-meta">Loading…</p>
      ) : read.state === "unavailable" ? (
        <>
          <p className="td-meta">The flow proxy can&apos;t be read right now.</p>
          <p className="td-meta op-cause">{read.reason}</p>
        </>
      ) : rows.length === 0 ? (
        <p className="td-meta">
          The screener answered{screened !== null ? ` with ${screened} most-active name${screened === 1 ? "" : "s"}` : ""}, none
          with a 3-month average to compare against.
        </p>
      ) : (
        <div className="op-table-wrap">
          <table className="op-table">
            <thead>
              <tr>
                <th scope="col">Symbol</th>
                <th scope="col" className="num">
                  Last <DataTag kind="delayed" compact />
                </th>
                <th scope="col" className="num">
                  Chg <DataTag kind="delayed" compact />
                </th>
                <th scope="col" className="num op-hide-sm">
                  Volume <DataTag kind="delayed" compact />
                </th>
                <th scope="col" className="num op-hide-sm">
                  3M avg <DataTag kind="delayed" compact />
                </th>
                <th scope="col" className="num">
                  Vol × avg <DataTag kind="calc" compact title={FLOW_FORMULA} />
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.sym}>
                  <th scope="row" className="td-tkr">
                    {r.sym}
                  </th>
                  <td className="num">{fmtLevel(r.price)}</td>
                  <td className={`num ${tone(r.chgPct)}`}>{fmtPct(r.chgPct, 2)}</td>
                  <td className="num op-hide-sm">{fmtVol(r.volume)}</td>
                  <td className="num op-hide-sm">{fmtVol(r.avgVol)}</td>
                  <td className="num">
                    <span className="op-mult">
                      <span
                        className="op-mult-bar"
                        aria-hidden="true"
                        style={{ width: `${maxMult > 0 ? Math.max(4, (r.volMult / maxMult) * 100) : 0}%` }}
                      />
                      <span className="op-mult-v">{r.volMult.toFixed(1)}×</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="td-foot">
        {Number.isFinite(asOf) ? <span>screener as of {fmtEtClock(asOf)}</span> : <span />}
        {screened !== null ? (
          <span>
            from {FLOW_SOURCE.replace(/^Yahoo /, "Yahoo's ")} ({screened})
          </span>
        ) : null}
      </div>
    </section>
  );
}

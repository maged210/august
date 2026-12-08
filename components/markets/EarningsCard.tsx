"use client";

// EARNINGS AHEAD (REVIVAL P13) — big names reporting in the next three weeks,
// soonest first: the date, the move the options price in, and how that
// compares with a normal day. Tap a row for the range and a way to trade it.
// Reads /api/intel/earnings. HONESTY: DELAYED quotes, CALCULATED move, the
// rule in rendered text; size only, never direction.

import Link from "next/link";
import { useState } from "react";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import { useIntelRead } from "@/lib/use-intel-read";
import type { ExpectedMove } from "@/lib/earnings";
import { dayLabel, money } from "@/components/markets/HeatMap";
import "@/app/today.css";
import "@/app/markets.css";

type Row = {
  symbol: string;
  name: string;
  price: number;
  earningsAt: number;
  estimated: boolean;
  move: ExpectedMove | null;
  normalDayPct: number | null;
  note?: string;
};

type Span = "week" | "all";

export default function EarningsCard() {
  const read = useIntelRead<Row>("/api/intel/earnings", "rows", 15 * 60_000);
  const body = read.state === "ok" ? read.body : null;
  const [open, setOpen] = useState<string | null>(null);
  const [span, setSpan] = useState<Span>("all");
  const all = read.state === "ok" ? read.rows : [];
  const rows = span === "week" ? all.filter((r) => r.earningsAt - Date.now() < 7 * 864e5) : all;
  const top = Math.max(1, ...all.map((r) => r.move?.movePct ?? 0));

  return (
    <section className="td-card ea" aria-label="Earnings ahead">
      <div className="td-head">
        <h2 className="td-label">
          Earnings ahead <TierTag tier="free" />
        </h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail="Yahoo" title={typeof body?.source === "string" ? body.source : "delayed"} />
            <DataTag kind="calc" title={typeof body?.rules === "string" ? body.rules : ""} />
          </span>
        ) : null}
      </div>
      <p className="td-what">Big companies reporting results in the next three weeks, and how big a move the options market expects.</p>

      {read.state === "pending" ? <p className="td-meta">Loading the calendar…</p> : null}
      {read.state === "unavailable" ? <p className="td-meta">Unavailable: {read.reason}</p> : null}

      {read.state === "ok" ? (
        <>
          <div className="hm-bar">
            <div className="mk-seg" role="tablist" aria-label="Which earnings">
              <button type="button" role="tab" aria-selected={span === "week"} className={span === "week" ? "on" : ""} onClick={() => setSpan("week")}>
                Next 7 days
              </button>
              <button type="button" role="tab" aria-selected={span === "all"} className={span === "all" ? "on" : ""} onClick={() => setSpan("all")}>
                Next 3 weeks
              </button>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="td-meta">None of the {String(body?.watched ?? "big")} names we watch report {span === "week" ? "in the next 7 days" : "in the next 3 weeks"}.</p>
          ) : (
            <ul className="ea-list">
              {rows.map((r) => {
                const isOpen = open === r.symbol;
                const times = r.move && r.normalDayPct ? r.move.movePct / r.normalDayPct : null;
                return (
                  <li key={r.symbol} className={`ea-row${isOpen ? " on" : ""}`}>
                    <button type="button" className="ea-head" onClick={() => setOpen(isOpen ? null : r.symbol)} aria-expanded={isOpen}>
                      <span className="ea-date">
                        <b>{dayLabel(r.earningsAt).split(", ")[0]}</b>
                        <i>{dayLabel(r.earningsAt).split(", ")[1] ?? ""}</i>
                      </span>
                      <span className="ea-sym">
                        <b>{r.symbol}</b>
                        <i>{r.estimated ? "date estimated" : r.name}</i>
                      </span>
                      <span className="ea-move">
                        {r.move ? (
                          <>
                            <b>±{r.move.movePct.toFixed(1)}%</b>
                            <span className="ea-bar" aria-hidden="true">
                              <span style={{ width: `${Math.max(6, (r.move.movePct / top) * 100)}%` }} />
                            </span>
                          </>
                        ) : (
                          <i>no price</i>
                        )}
                      </span>
                    </button>
                    {isOpen ? (
                      <div className="ea-body">
                        {r.move ? (
                          <>
                            <p className="ea-line">
                              The options price in about <b>±{money(r.move.straddle)}</b> by {r.move.expiry.slice(5).replace("-", "/")}
                              {times ? (
                                <>
                                  , <b>{times.toFixed(1)}×</b> a normal day ({r.normalDayPct?.toFixed(1)}%)
                                </>
                              ) : null}
                              .
                            </p>
                            <div className="ea-range" aria-label={`Range ${money(r.move.low)} to ${money(r.move.high)}`}>
                              <span className="lo">{money(r.move.low)}</span>
                              <span className="track">
                                <span className="now" />
                              </span>
                              <span className="hi">{money(r.move.high)}</span>
                            </div>
                            <p className="td-meta ea-sub">
                              Now {money(r.price)} · {r.move.strike} straddle at mid
                            </p>
                          </>
                        ) : (
                          <p className="td-meta">{r.note ?? "no options price for that date"}</p>
                        )}
                        <div className="mk-acts">
                          <Link className="mk-btn primary" href={`/t/${r.symbol}?outlook=either${r.move ? `&by=${r.move.expiry}` : ""}#trade`}>
                            Trade the move
                          </Link>
                          <Link className="mk-btn" href={`/t/${r.symbol}`}>
                            Open {r.symbol}
                          </Link>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="td-foot">
            <span className="td-meta" title={typeof body?.rules === "string" ? body.rules : ""}>
              Expected move is the at-the-money straddle into the first expiry after the report. It covers every day to that expiry, and it&apos;s size
              only, never direction. Dates from Yahoo; some are estimates. Not advice.
            </span>
          </div>
        </>
      ) : null}
    </section>
  );
}

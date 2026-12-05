"use client";

// REVIVAL P9 — UNUSUAL OPTIONS, the phone-first card. Each row reads in one
// glance: ticker, calls or puts, strike and date, then how big and why.
// Fetches /api/intel/unusual (the market feed) or ?symbol= (one ticker).
// HONESTY: DELAYED on the quotes, CALCULATED on the premium, "side unknown"
// at rest, and a failure renders its cause — never a blank card.

import Link from "next/link";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import { fmtCount, fmtDay, fmtMoney, fmtStrike } from "@/components/flow/fmt";
import { useIntelRead } from "@/lib/use-intel-read";
import type { UnusualRow } from "@/lib/unusual-options";
import "@/app/today.css";
import "@/app/flow.css";

export default function UnusualCard({ symbol, limit = 6 }: { symbol?: string; limit?: number }) {
  const endpoint = symbol ? `/api/intel/unusual?symbol=${encodeURIComponent(symbol)}` : "/api/intel/unusual";
  const read = useIntelRead<UnusualRow>(endpoint, "rows", 5 * 60_000);
  const rows = read.state === "ok" ? read.rows.slice(0, limit) : [];
  const body = read.state === "ok" ? read.body : null;
  const rule = typeof body?.rule === "string" ? body.rule : "";
  const src = typeof body?.sourceShort === "string" ? body.sourceShort : "delayed";
  const skipped = Array.isArray(body?.skipped) ? (body!.skipped as { symbol: string; reason: string }[]) : [];

  return (
    <section className="td-card uo-card" aria-label="Unusual options activity">
      <div className="td-head">
        <h2 className="td-label">
          {symbol ? "Unusual options" : "Unusual options activity"} <TierTag tier="premium" />
        </h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail={src} title={`${src} delayed chain`} />
            <DataTag kind="calc" title={Array.isArray(body?.formulas) ? (body!.formulas as string[]).join(" · ") : "calculated"} />
          </span>
        ) : null}
      </div>

      {read.state === "pending" ? <p className="td-meta">Loading…</p> : null}
      {read.state === "unavailable" ? <p className="td-meta">Unavailable: {read.reason}</p> : null}

      {read.state === "ok" && rows.length === 0 ? (
        <p className="td-meta">
          {skipped.length && symbol
            ? `Couldn't read ${symbol}'s options: ${skipped[0].reason}.`
            : "Nothing unusual right now. Contracts show here when today's volume runs above open interest."}
        </p>
      ) : null}

      {rows.length ? (
        <ul className="uo-list">
          {rows.map((r) => (
            <li key={`${r.symbol}-${r.right}-${r.strike}-${r.expiry}`} className={`uo-row ${r.right === "C" ? "uo-call" : "uo-put"}`}>
              <div className="uo-top">
                {symbol ? (
                  <span className="uo-sym">{r.symbol}</span>
                ) : (
                  <Link className="uo-sym" href={`/t/${r.symbol}`}>
                    {r.symbol}
                  </Link>
                )}
                <span className="uo-kind">{r.right === "C" ? "Calls" : "Puts"}</span>
                <span className="uo-contract">
                  {fmtStrike(r.strike)} · {fmtDay(r.expiry)}
                </span>
              </div>
              <div className="uo-nums">
                <span>
                  <b>{fmtCount(r.volume)}</b> contracts
                </span>
                <span>
                  <b>{fmtMoney(r.premium)}</b> est.
                </span>
                {r.volOi != null ? (
                  <span>
                    <b>{r.volOi >= 10 ? Math.round(r.volOi) : r.volOi.toFixed(1)}×</b> OI
                  </span>
                ) : null}
              </div>
              <p className="uo-why">{r.why}</p>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="td-foot">
        <span className="td-meta" title={rule}>
          Delayed data, side unknown: a flagged contract may have been bought or sold. Not advice.
        </span>
      </div>
    </section>
  );
}

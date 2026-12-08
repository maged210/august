"use client";

// BULLISH vs BEARISH LEAN — the market feed's symbols split in two columns by
// where today's estimated option money went: mostly calls on the left, mostly
// puts on the right, biggest first, each with a bar sized to its money.
// Reads /api/intel/unusual (the same cached feed as the activity card).
// HONESTY: DELAYED quotes, CALCULATED premium, and the lean rule in rendered
// text: delayed data can't show who bought or sold, so a lean isn't a
// direction.

import Link from "next/link";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import { fmtCount, fmtMoney } from "@/components/flow/fmt";
import { useIntelRead } from "@/lib/use-intel-read";
import type { FlowSummary, LeanRow, UnusualRow } from "@/lib/unusual-options";
import "@/app/today.css";
import "@/app/flow.css";

function Column({ rows, side, top }: { rows: LeanRow[]; side: "bull" | "bear"; top: number }) {
  if (rows.length === 0) return <p className="fs-none">{side === "bull" ? "No call-heavy names" : "No put-heavy names"} right now.</p>;
  return (
    <ul className={`fs-col fs-${side}`}>
      {rows.map((r) => (
        <li key={r.symbol}>
          <Link
            href={`/t/${r.symbol}`}
            className="fs-row"
            title={`${Math.round(r.share * 100)}% of ${r.symbol}'s estimated option money was in ${side === "bull" ? "calls" : "puts"} · ${fmtCount(r.volume)} contracts`}
          >
            <span className="fs-bar" style={{ width: `${Math.max(8, Math.round((r.premium / top) * 100))}%` }} aria-hidden="true" />
            <span className="fs-sym">{r.symbol}</span>
            <span className="fs-pct">{Math.round(r.share * 100)}%</span>
            <span className="fs-amt">{fmtMoney(r.premium)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function FlowSummaryCard() {
  const read = useIntelRead<UnusualRow>("/api/intel/unusual", "rows", 5 * 60_000);
  const body = read.state === "ok" ? read.body : null;
  const sum = (body?.flowSummary ?? null) as FlowSummary | null;
  const src = typeof body?.sourceShort === "string" ? body.sourceShort : "delayed";
  const rule = typeof body?.leanRule === "string" ? body.leanRule : "";
  const top = sum ? Math.max(1, ...sum.bullish.map((r) => r.premium), ...sum.bearish.map((r) => r.premium)) : 1;

  return (
    <section className="td-card fs-card" aria-label="Bullish and bearish lean">
      <div className="td-head">
        <h2 className="td-label">
          Bulls vs bears <TierTag tier="free" />
        </h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail={src} title={`${src} delayed chains`} />
            <DataTag kind="calc" title="estimated premium = volume × mid price × 100" />
          </span>
        ) : null}
      </div>
      <p className="td-what">Which stocks drew mostly call money today (bets on a rise) and which drew mostly put money (bets on a drop). Tap a name for more.</p>

      {read.state === "pending" ? <p className="td-meta">Loading…</p> : null}
      {read.state === "unavailable" ? <p className="td-meta">Unavailable: {read.reason}</p> : null}
      {read.state === "ok" && !sum ? <p className="td-meta">The summary isn&apos;t in this read yet.</p> : null}

      {sum ? (
        <>
          <div className="fs-heads">
            <span className="fs-h fs-h-bull">▲ Bullish lean</span>
            <span className="fs-h fs-h-bear">▼ Bearish lean</span>
          </div>
          <div className="fs-grid">
            <Column rows={sum.bullish} side="bull" top={top} />
            <Column rows={sum.bearish} side="bear" top={top} />
          </div>
          {sum.mixed.length ? <p className="td-meta fs-mixed">Even split: {sum.mixed.join(", ")}</p> : null}
        </>
      ) : null}

      <div className="td-foot">
        <span className="td-meta" title={rule}>
          Where today&apos;s estimated option money went: calls on the left, puts on the right. Delayed data can&apos;t show who
          bought or sold, so a lean isn&apos;t a direction. Not advice.
        </span>
      </div>
    </section>
  );
}

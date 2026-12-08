"use client";

// REVIVAL P9 — CONGRESS TRADE FILINGS. The newest House members' trade
// reports from the House Clerk's free public index, each linking the official
// filing. Filings, not parsed trades (the trades sit inside each PDF).

import TierTag from "@/components/flow/TierTag";
import { fmtDay } from "@/components/flow/fmt";
import { useIntelRead } from "@/lib/use-intel-read";
import { memberDistrict, memberName } from "@/lib/congress-names";
import type { PtrFiling } from "@/lib/congress";
import "@/app/today.css";
import "@/app/flow.css";

export default function CongressCard({ limit = 6 }: { limit?: number }) {
  const read = useIntelRead<PtrFiling>("/api/intel/congress", "rows", 30 * 60_000);
  const rows = read.state === "ok" ? read.rows.slice(0, limit) : [];

  return (
    <section className="td-card cg-card" aria-label="Congress trades">
      <div className="td-head">
        <h2 className="td-label">
          Congress trades <TierTag tier="free" />
        </h2>
        {read.state === "ok" ? <span className="cg-src">House filings</span> : null}
      </div>
      <p className="td-what">Stock trades that members of the House reported, newest first. They have up to 45 days to report.</p>
      <p className="td-meta cg-lede">Members of Congress must report their stock trades within 45 days. Tap a filing to see what they bought and sold.</p>

      {read.state === "pending" ? <p className="td-meta">Loading…</p> : null}
      {read.state === "unavailable" ? <p className="td-meta">Unavailable: {read.reason}</p> : null}
      {read.state === "ok" && rows.length === 0 ? <p className="td-meta">No trade reports filed yet this year.</p> : null}

      {rows.length ? (
        <ul className="cg-list">
          {rows.map((r) => (
            <li key={r.docId} className="cg-row">
              <div className="cg-who">
                <span className="cg-name">{memberName(r.name)}</span>
                {r.district ? <span className="cg-dst">{memberDistrict(r.district)}</span> : null}
              </div>
              <div className="cg-meta">
                <span>Filed {fmtDay(r.filed)}</span>
                <a className="cg-open" href={r.url} target="_blank" rel="noopener noreferrer">
                  See trades
                </a>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="td-foot">
        <span className="td-meta">Official House trade reports, newest first. Senate filings aren&apos;t included yet.</span>
      </div>
    </section>
  );
}

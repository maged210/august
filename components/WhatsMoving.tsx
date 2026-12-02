"use client";

// REVIVAL-P2 — WHAT'S MOVING: sector ETFs ranked by today's change, and the
// day's top gainers / losers. DELAYED (Yahoo, 5–15 min caches). A missing
// half is named on the card, never quietly dropped.

import { useIntelRead } from "@/lib/use-intel-read";
import { fmtPct } from "@/lib/idea-card";
import DataTag from "@/components/DataTag";

type Sector = { name: string; etf: string; chgPct: number };
type Mover = { sym: string; price: number; chgPct: number };

const tone = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "");

function MoverCol({ title, rows }: { title: string; rows: Mover[] }) {
  return (
    <div className="wm-col">
      <p className="td-sublabel">{title}</p>
      {rows.length ? (
        <ul className="td-rows">
          {rows.map((m) => (
            <li key={m.sym} className="td-row">
              <a className="td-tkr" href={`/?view=terminal&ticker=${encodeURIComponent(m.sym)}`}>
                {m.sym}
              </a>
              <span className={`td-num td-chg ${tone(m.chgPct)}`}>{fmtPct(m.chgPct)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="td-meta">none listed</p>
      )}
    </div>
  );
}

export default function WhatsMoving({ pollMs = 300_000 }: { pollMs?: number }) {
  const read = useIntelRead<Sector>("/api/intel/moving", "sectors", pollMs);
  const body = read.state === "ok" ? read.body : null;
  const sectors = read.state === "ok" ? [...read.rows].sort((a, b) => b.chgPct - a.chgPct) : [];
  const gainers = (body?.gainers as Mover[] | undefined) ?? [];
  const losers = (body?.losers as Mover[] | undefined) ?? [];
  const gaps = (body?.degraded as string[] | undefined) ?? [];
  const max = Math.max(0.5, ...sectors.map((s) => Math.abs(s.chgPct)));
  return (
    <section className="td-card wm" aria-label="What's moving">
      <div className="td-head">
        <h2 className="td-label">What&apos;s moving</h2>
        {read.state === "ok" ? (
          <DataTag kind="delayed" detail="5–15m" title="Yahoo Finance sector ETFs and day screeners, cached 5 to 15 minutes" />
        ) : read.state === "unavailable" ? (
          <DataTag kind="unavail" title={read.reason} />
        ) : null}
      </div>
      {read.state === "pending" ? (
        <p className="td-meta">loading…</p>
      ) : read.state === "unavailable" ? (
        <p className="td-meta">Sectors and movers can&apos;t be read right now: {read.reason}.</p>
      ) : (
        <>
          {gaps.length ? <p className="td-meta">Missing: {gaps.join(", ")}.</p> : null}
          {sectors.length ? (
            <ul className="wm-sectors">
              {sectors.map((s) => (
                <li key={s.etf} className="wm-sector">
                  <span className="wm-name">{s.name}</span>
                  <span className="wm-bar" aria-hidden="true">
                    <span
                      className={`wm-fill ${tone(s.chgPct)}`}
                      style={{ width: `${Math.round((Math.abs(s.chgPct) / max) * 50)}%`, [s.chgPct >= 0 ? "left" : "right"]: "50%" }}
                    />
                  </span>
                  <span className={`td-num td-chg ${tone(s.chgPct)}`}>{fmtPct(s.chgPct)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {gainers.length || losers.length ? (
            <div className="wm-movers">
              <MoverCol title="Up most" rows={gainers} />
              <MoverCol title="Down most" rows={losers} />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

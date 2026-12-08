"use client";

// RATES AND THE ECONOMY (REVIVAL P24) — a few public FRED series. Renders
// nothing until FRED_API_KEY is set (the route answers configured:false).
// FRED's terms ask for their notice and a link to their terms on screen.

import { useEffect, useState } from "react";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import type { MacroRow } from "@/lib/fred";
import "@/app/today.css";
import "@/app/markets.css";

type Load =
  | { state: "pending" }
  | { state: "off" }
  | { state: "down"; reason: string }
  | { state: "ok"; rows: MacroRow[]; notice: string; terms: string };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

export default function MacroCard() {
  const [load, setLoad] = useState<Load>({ state: "pending" });

  useEffect(() => {
    let alive = true;
    fetch("/api/intel/macro", { cache: "no-store", signal: AbortSignal.timeout(20_000) })
      .then(async (res) => {
        const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!alive) return;
        if (b && b.ok === false && b.configured === false) return setLoad({ state: "off" });
        if (!res.ok || !b || b.ok !== true || !Array.isArray(b.rows)) {
          return setLoad({ state: "down", reason: typeof b?.error === "string" ? b.error : "FRED didn't answer" });
        }
        setLoad({ state: "ok", rows: b.rows as MacroRow[], notice: String(b.notice ?? ""), terms: String(b.termsUrl ?? "") });
      })
      .catch(() => alive && setLoad({ state: "down", reason: "FRED didn't answer in time" }));
    return () => {
      alive = false;
    };
  }, []);

  if (load.state === "off" || load.state === "pending") return null;

  return (
    <section className="td-card mc" aria-label="Rates and the economy">
      <div className="td-head">
        <h2 className="td-label">
          Rates and the economy <TierTag tier="free" />
        </h2>
        {load.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail="FRED" title="Federal Reserve Economic Data, St. Louis Fed" />
          </span>
        ) : null}
      </div>
      <p className="td-what">The interest rates and economy numbers that move the whole market, with the last change.</p>
      {load.state === "down" ? <p className="td-meta">Unavailable: {load.reason}.</p> : null}
      {load.state === "ok" ? (
        <>
          <ul className="mc-list">
            {load.rows.map((r) => {
              const d = r.prior == null ? null : Math.round((r.value - r.prior) * 100) / 100;
              return (
                <li key={r.id} className="mc-row">
                  <span className="mc-name">
                    <b>{r.label}</b>
                    <i>{r.what}</i>
                  </span>
                  <span className="mc-val">
                    <b>
                      {r.value.toFixed(2)}
                      {r.suffix}
                    </b>
                    <i className={d == null || d === 0 ? "" : d > 0 ? "up" : "down"}>
                      {d == null || d === 0 ? "no change" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(2)}`} · {when(r.date)}
                    </i>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="td-meta">
            {load.notice}{" "}
            <a href={load.terms} target="_blank" rel="noopener noreferrer">
              FRED terms
            </a>
          </p>
        </>
      ) : null}
    </section>
  );
}

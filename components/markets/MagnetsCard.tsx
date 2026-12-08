"use client";

// PRICE MAGNETS (REVIVAL P13) — where one ticker's open option contracts are
// stacked, strike by strike: puts to the left in red, calls to the right in
// green, today's price marked, with the call wall, put wall and max pain.
// Tap a strike for its counts. Reads /api/intel/magnets.
// HONESTY: open interest is the prior close's; these are where contracts sit,
// not where the price will go (rendered text says so).

import Link from "next/link";
import { useEffect, useState } from "react";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import type { Magnets } from "@/lib/magnets";
import { money } from "@/components/markets/HeatMap";
import "@/app/today.css";
import "@/app/markets.css";

type Load =
  | { state: "pending" }
  | { state: "down"; reason: string }
  | { state: "ok"; underlying: number | null; expiries: Magnets[]; src: string; rules: string };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const n0 = (n: number) => n.toLocaleString("en-US");

export default function MagnetsCard({ symbol: initial = "SPY", editable = false }: { symbol?: string; editable?: boolean }) {
  const [symbol, setSymbol] = useState(initial.toUpperCase());
  const [draft, setDraft] = useState(initial.toUpperCase());
  const [load, setLoad] = useState<Load>({ state: "pending" });
  const [ix, setIx] = useState(0);
  const [pick, setPick] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    setLoad({ state: "pending" });
    setIx(0);
    setPick(null);
    fetch(`/api/intel/magnets?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) })
      .then(async (res) => {
        const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!alive) return;
        if (!res.ok || !b || b.ok !== true || !Array.isArray(b.expiries)) {
          setLoad({ state: "down", reason: typeof b?.error === "string" ? b.error : "the options chain didn't answer" });
          return;
        }
        setLoad({
          state: "ok",
          underlying: typeof b.underlying === "number" ? b.underlying : null,
          expiries: b.expiries as Magnets[],
          src: typeof b.sourceShort === "string" ? b.sourceShort : "delayed",
          rules: typeof b.rules === "string" ? b.rules : "",
        });
      })
      .catch(() => alive && setLoad({ state: "down", reason: "the options chain didn't answer in time" }));
    return () => {
      alive = false;
    };
  }, [symbol]);

  const m = load.state === "ok" ? load.expiries[ix] ?? load.expiries[0] : null;
  const u = load.state === "ok" ? load.underlying : null;
  const top = m ? Math.max(1, ...m.rows.map((r) => Math.max(r.callOI, r.putOI))) : 1;
  // the row the price sits at or just under, for the "now" marker
  const nowStrike = m && u ? [...m.rows].reverse().find((r) => r.strike <= u)?.strike ?? null : null;
  const picked = m?.rows.find((r) => r.strike === pick) ?? null;

  return (
    <section className="td-card mg" aria-label="Price magnets">
      <div className="td-head">
        <h2 className="td-label">
          Price magnets <TierTag tier="free" />
        </h2>
        {load.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail={load.src} title={`${load.src} delayed chain, open interest at the prior close`} />
            <DataTag kind="calc" title={load.rules} />
          </span>
        ) : null}
      </div>
      <p className="td-what">Where a stock&apos;s option bets are piled up. Prices with lots of contracts can act like magnets near expiry.</p>

      <div className="sf-sym">
        {editable ? (
          <form
            className="sf-symform"
            onSubmit={(e) => {
              e.preventDefault();
              const s = draft.trim().toUpperCase().replace(/^\$/, "");
              if (/^[A-Z]{1,5}$/.test(s)) setSymbol(s);
            }}
          >
            <input aria-label="Ticker" value={draft} onChange={(e) => setDraft(e.target.value.toUpperCase())} maxLength={6} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
            <button type="submit">Go</button>
          </form>
        ) : (
          <span className="sf-tkr">{symbol}</span>
        )}
        {u ? <span className="sf-price">{money(u)}</span> : null}
      </div>

      {load.state === "pending" ? <p className="td-meta">Loading {symbol}&apos;s open contracts…</p> : null}
      {load.state === "down" ? <p className="td-meta">Can&apos;t read {symbol}&apos;s options right now: {load.reason}.</p> : null}

      {load.state === "ok" && m ? (
        <>
          <div className="sf-dates" role="radiogroup" aria-label="Expiry">
            {load.expiries.map((e, i) => (
              <button key={e.expiry} type="button" role="radio" aria-checked={i === ix} className={`sf-date${i === ix ? " on" : ""}`} onClick={() => { setIx(i); setPick(null); }}>
                <b>{day(e.expiry)}</b>
                <i>{n0(e.totalCallOI + e.totalPutOI)}</i>
              </button>
            ))}
          </div>

          <div className="mk-figs mg-figs">
            <div>
              <b>{m.maxPain != null ? money(m.maxPain) : "—"}</b>
              <i>max pain</i>
            </div>
            <div>
              <b className="up">{m.callWall != null ? money(m.callWall) : "—"}</b>
              <i>call wall</i>
            </div>
            <div>
              <b className="down">{m.putWall != null ? money(m.putWall) : "—"}</b>
              <i>put wall</i>
            </div>
            <div>
              <b className={m.putCall != null && m.putCall > 1 ? "down" : "up"}>{m.putCall != null ? m.putCall.toFixed(2) : "—"}</b>
              <i>puts per call</i>
            </div>
          </div>

          <div className="mg-heads">
            <span className="down">◀ Puts open</span>
            <span>Strike</span>
            <span className="up">Calls open ▶</span>
          </div>
          <ul className="mg-rows">
            {[...m.rows].reverse().map((r) => {
              const tags = [r.strike === m.callWall ? "CW" : null, r.strike === m.maxPain ? "MP" : null, r.strike === m.putWall ? "PW" : null].filter(Boolean);
              return (
                <li key={r.strike}>
                  <button type="button" className={`mg-row${pick === r.strike ? " on" : ""}${r.strike === nowStrike ? " now" : ""}`} onClick={() => setPick(pick === r.strike ? null : r.strike)}>
                    <span className="mg-put">
                      <span style={{ width: `${(r.putOI / top) * 100}%` }} />
                    </span>
                    <span className="mg-k">
                      {r.strike}
                      {tags.length ? <em>{tags.join(" ")}</em> : null}
                    </span>
                    <span className="mg-call">
                      <span style={{ width: `${(r.callOI / top) * 100}%` }} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {picked ? (
            <p className="mg-pick">
              At <b>{money(picked.strike)}</b>: <b className="down">{n0(picked.putOI)}</b> puts and <b className="up">{n0(picked.callOI)}</b> calls open for {day(m.expiry)}.
            </p>
          ) : (
            <p className="td-meta mg-pick">Tap a strike for its counts. The shaded row is where the price sits now.</p>
          )}

          <div className="td-foot">
            <span className="td-meta" title={load.rules}>
              CW call wall, PW put wall, MP max pain (where option holders together would collect least). Open interest from the prior close. Where
              contracts sit, not where the price will go. Not advice.
              {editable ? (
                <>
                  {" "}
                  <Link className="td-link" href={`/t/${symbol}`}>
                    More on {symbol}
                  </Link>
                </>
              ) : null}
            </span>
          </div>
        </>
      ) : null}
    </section>
  );
}

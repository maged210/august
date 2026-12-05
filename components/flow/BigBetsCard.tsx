"use client";

// REVIVAL P20 — THE BIG BETS BOARD on the Flow tab. The ten biggest unusual
// options trades today across ~30 big names, ranked by estimated dollars,
// each in one plain sentence with a size bar. Calls vs puts at the top.
// Delayed data, and the side of each trade isn't known: the card says so.

import { useCallback, useEffect, useState } from "react";
import type { BigBet, BigBetsBody } from "@/lib/big-bets";
import { sessionPhrase } from "@/lib/brief";

const money = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `$${Math.round(n / 1e3)}K`;
const count = (n: number) => n.toLocaleString("en-US");

function timeText(at: number): string {
  return new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
}

export default function BigBetsCard() {
  const [body, setBody] = useState<BigBetsBody | null>(null);
  const [failed, setFailed] = useState(false);
  const [side, setSide] = useState<"all" | "C" | "P">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [rules, setRules] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/bigbets", { cache: "no-store" });
      setBody((await r.json()) as BigBetsBody);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows: BigBet[] = body && body.ok ? body.rows.filter((r) => side === "all" || r.right === side) : [];
  const tilt = body && body.ok ? body.tilt : null;
  const total = tilt ? tilt.calls + tilt.puts : 0;
  const callShare = total ? Math.round((tilt!.calls / total) * 100) : 50;

  return (
    <section className="bgb" aria-label="Big bets" aria-live="polite">
      <header className="bgb-head">
        <div>
          <h2 className="bgb-title">Big bets</h2>
          <p className="bgb-sub">The biggest unusual options trades {sessionPhrase(Date.now())} across {body && body.ok ? body.screened : 30} big names.</p>
        </div>
        {body ? (
          <button type="button" className="bgb-refresh" onClick={() => void load()} aria-label="Check again">
            ↻
          </button>
        ) : null}
      </header>

      {body === null && !failed ? (
        <p className="bgb-note">Scanning the options market. This takes a few seconds.</p>
      ) : failed || !body ? (
        <p className="bgb-note">Couldn&apos;t load the board just now. Tap ↻ to try again.</p>
      ) : !body.ok ? (
        <p className="bgb-note">Unavailable: {body.error}.</p>
      ) : (
        <>
          {total ? (
            <div className="bgb-tilt" aria-label={`Calls ${money(tilt!.calls)}, puts ${money(tilt!.puts)}`}>
              <div className="bgb-tilt-bar">
                <span className="bgb-tilt-c" style={{ width: `${callShare}%` }} />
                <span className="bgb-tilt-p" style={{ width: `${100 - callShare}%` }} />
              </div>
              <div className="bgb-tilt-keys">
                <span>
                  <i className="bgb-key-c" /> Calls {money(tilt!.calls)}
                </span>
                <b>
                  {tilt!.lean === "calls" ? "Leaning calls" : tilt!.lean === "puts" ? "Leaning puts" : "Mixed"}
                </b>
                <span>
                  Puts {money(tilt!.puts)} <i className="bgb-key-p" />
                </span>
              </div>
            </div>
          ) : null}

          <div className="bgb-sides" role="tablist" aria-label="Calls or puts">
            {(
              [
                ["all", "All"],
                ["C", "Calls"],
                ["P", "Puts"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={side === k} className={side === k ? "is-on" : ""} onClick={() => setSide(k)}>
                {label}
              </button>
            ))}
          </div>

          {rows.length ? (
            <ol className="bgb-list">
              {rows.map((r, i) => {
                const key = `${r.symbol}-${r.right}-${r.strike}-${r.expiry}`;
                const isOpen = open === key;
                return (
                  <li key={key} className={`bgb-row ${r.right === "C" ? "bgb-call" : "bgb-put"}`}>
                    <button type="button" className="bgb-tap" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
                      <span className="bgb-rank">{i + 1}</span>
                      <span className="bgb-main">
                        <span className="bgb-top">
                          <b className="bgb-sym">{r.symbol}</b>
                          <span className="bgb-kind">{r.right === "C" ? "Calls" : "Puts"}</span>
                          <b className="bgb-size">{money(r.premium ?? 0)}</b>
                        </span>
                        <span className="bgb-bar">
                          <span style={{ width: `${r.bar}%` }} />
                        </span>
                        <span className="bgb-line">{r.line}</span>
                      </span>
                    </button>
                    {isOpen ? (
                      <div className="bgb-more">
                        <span>
                          {count(r.volume)} contracts traded{r.oi != null ? ` · ${count(r.oi)} were open` : ""}
                          {r.price != null ? ` · about $${r.price.toFixed(2)} each` : ""} · {r.dte} days to expiry
                        </span>
                        <a href={`/t/${encodeURIComponent(r.symbol)}`}>Open {r.symbol} ›</a>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="bgb-note">
              {side === "all"
                ? sessionPhrase(Date.now()) === "today"
                  ? "No big bets yet today. They show up once trades of $250K or more come in."
                  : "No big bets from the last session. New ones show up once the market opens."
                : `No big ${side === "C" ? "call" : "put"} bets on the board right now.`}
            </p>
          )}

          {body.skipped.length ? <p className="bgb-foot">Couldn&apos;t read: {body.skipped.map((s) => s.symbol).join(", ")}</p> : null}
          <p className="bgb-foot">
            Checked {timeText(body.asOf)} New York time. Delayed data. A big trade can be a buy or a sell, so it isn&apos;t a sure sign of direction.{" "}
            <button type="button" className="bgb-rules-btn" onClick={() => setRules((v) => !v)}>
              {rules ? "Hide the rules" : "How it's picked"}
            </button>
          </p>
          {rules ? <p className="bgb-foot">{body.rule}</p> : null}
        </>
      )}
    </section>
  );
}

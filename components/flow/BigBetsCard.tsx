"use client";

// REVIVAL P20 — THE BIG BETS BOARD on the Flow tab. The ten biggest unusual
// options trades today across ~30 big names, ranked by estimated dollars,
// each in one plain sentence with a size bar. Calls vs puts at the top.
// Delayed data, and the side of each trade isn't known: the card says so.

import { useCallback, useEffect, useState } from "react";
import type { BigBet, BigBetsBody } from "@/lib/big-bets";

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
    <section className="bb" aria-label="Big bets" aria-live="polite">
      <header className="bb-head">
        <div>
          <h2 className="bb-title">Big bets</h2>
          <p className="bb-sub">The biggest unusual options trades today across {body && body.ok ? body.screened : 30} big names.</p>
        </div>
        {body ? (
          <button type="button" className="bb-refresh" onClick={() => void load()} aria-label="Check again">
            ↻
          </button>
        ) : null}
      </header>

      {body === null && !failed ? (
        <p className="bb-note">Scanning the options market. This takes a few seconds.</p>
      ) : failed || !body ? (
        <p className="bb-note">Couldn&apos;t load the board just now. Tap ↻ to try again.</p>
      ) : !body.ok ? (
        <p className="bb-note">Unavailable: {body.error}.</p>
      ) : (
        <>
          {total ? (
            <div className="bb-tilt" aria-label={`Calls ${money(tilt!.calls)}, puts ${money(tilt!.puts)}`}>
              <div className="bb-tilt-bar">
                <span className="bb-tilt-c" style={{ width: `${callShare}%` }} />
                <span className="bb-tilt-p" style={{ width: `${100 - callShare}%` }} />
              </div>
              <div className="bb-tilt-keys">
                <span>
                  <i className="bb-key-c" /> Calls {money(tilt!.calls)}
                </span>
                <b>
                  {tilt!.lean === "calls" ? "Leaning calls" : tilt!.lean === "puts" ? "Leaning puts" : "Mixed"}
                </b>
                <span>
                  Puts {money(tilt!.puts)} <i className="bb-key-p" />
                </span>
              </div>
            </div>
          ) : null}

          <div className="bb-sides" role="tablist" aria-label="Calls or puts">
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
            <ol className="bb-list">
              {rows.map((r, i) => {
                const key = `${r.symbol}-${r.right}-${r.strike}-${r.expiry}`;
                const isOpen = open === key;
                return (
                  <li key={key} className={`bb-row ${r.right === "C" ? "bb-call" : "bb-put"}`}>
                    <button type="button" className="bb-tap" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
                      <span className="bb-rank">{i + 1}</span>
                      <span className="bb-main">
                        <span className="bb-top">
                          <b className="bb-sym">{r.symbol}</b>
                          <span className="bb-kind">{r.right === "C" ? "Calls" : "Puts"}</span>
                          <b className="bb-size">{money(r.premium ?? 0)}</b>
                        </span>
                        <span className="bb-bar">
                          <span style={{ width: `${r.bar}%` }} />
                        </span>
                        <span className="bb-line">{r.line}</span>
                      </span>
                    </button>
                    {isOpen ? (
                      <div className="bb-more">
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
            <p className="bb-note">
              {side === "all"
                ? "No big bets yet today. They show up once trades of $250K or more come in."
                : `No big ${side === "C" ? "call" : "put"} bets on the board right now.`}
            </p>
          )}

          {body.skipped.length ? <p className="bb-foot">Couldn&apos;t read: {body.skipped.map((s) => s.symbol).join(", ")}</p> : null}
          <p className="bb-foot">
            Checked {timeText(body.asOf)} New York time. Delayed data. A big trade can be a buy or a sell, so it isn&apos;t a sure sign of direction.{" "}
            <button type="button" className="bb-rules-btn" onClick={() => setRules((v) => !v)}>
              {rules ? "Hide the rules" : "How it's picked"}
            </button>
          </p>
          {rules ? <p className="bb-foot">{body.rule}</p> : null}
        </>
      )}
    </section>
  );
}

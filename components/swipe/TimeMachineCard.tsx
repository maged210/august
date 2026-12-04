"use client";

// REVIVAL P19 — TIME MACHINE. Pick a ticker and a day; see what $1,000 put in
// then is worth now, with the path drawn in, and share it as a link that
// unfurls into a picture. Reads /api/timemachine. Split-adjusted closes,
// dividends not included, delayed prices: said on the card.

import { useCallback, useEffect, useMemo, useState } from "react";
import { TM_NOTE, fmtMoney, presetDates, type TmResult } from "@/lib/timemachine";

const TICKERS = ["NVDA", "AAPL", "TSLA", "AMZN", "BTC", "SPY"];

const longDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function Spark({ values, up }: { values: number[]; up: boolean }) {
  if (values.length < 2) return null;
  const w = 300;
  const h = 70;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 4 - ((v - lo) / span) * (h - 8)] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${d} L${w},${h} L0,${h} Z`;
  return (
    <svg className={`tm-spark ${up ? "is-up" : "is-down"}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <path d={area} className="tm-area" />
      <path d={d} className="tm-line" />
    </svg>
  );
}

export default function TimeMachineCard({ initial, startSymbol = "NVDA", startDate = "2020-03-23" }: { initial?: TmResult | null; startSymbol?: string; startDate?: string }) {
  const presets = useMemo(() => presetDates(Date.now()), []);
  const maxDay = useMemo(() => new Date(Date.now() - 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), []);
  const [sym, setSym] = useState(initial?.symbol ?? startSymbol);
  const [typed, setTyped] = useState("");
  const [day, setDay] = useState(initial?.asked ?? startDate);
  const [res, setRes] = useState<TmResult | null>(initial ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [shared, setShared] = useState<string | null>(null);

  const run = useCallback(async (s: string, d: string) => {
    setLoading(true);
    setErr(null);
    setShared(null);
    try {
      const r = await fetch(`/api/timemachine?s=${encodeURIComponent(s)}&d=${encodeURIComponent(d)}`);
      const b = (await r.json()) as { ok?: boolean; result?: TmResult; error?: string };
      if (b.ok && b.result) setRes(b.result);
      else setErr(b.error ?? "Couldn't read that just now.");
    } catch {
      setErr("Couldn't read that just now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initial) void run(sym, day);
    // first load only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = (s: string, d: string) => {
    setSym(s);
    setDay(d);
    void run(s, d);
  };

  const share = async () => {
    if (!res) return;
    const url = `${window.location.origin}/tm?s=${encodeURIComponent(res.symbol)}&d=${encodeURIComponent(res.asked)}`;
    const text = `${fmtMoney(res.amount)} in ${res.symbol} on ${longDate(res.fromDay)} would be ${fmtMoney(res.value)} today.`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "August Time Machine", text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setShared("Link copied. Paste it anywhere.");
    } catch {
      /* closed the share sheet */
    }
  };

  const up = res ? res.value >= res.amount : true;

  return (
    <section className="tm" id="timemachine" aria-label="Time Machine">
      <header className="tm-head">
        <h2 className="tm-title">Time Machine</h2>
        <p className="tm-sub">What $1,000 put in back then is worth today.</p>
      </header>

      <div className="tm-pick" role="group" aria-label="Ticker">
        {TICKERS.map((t) => (
          <button key={t} type="button" className={`tm-chip${sym === t ? " is-on" : ""}`} onClick={() => choose(t, day)}>
            {t}
          </button>
        ))}
        <form
          className="tm-own"
          onSubmit={(e) => {
            e.preventDefault();
            const t = typed.trim().toUpperCase();
            if (t) choose(t, day);
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Any ticker"
            aria-label="Any ticker"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={7}
          />
        </form>
      </div>

      <div className="tm-pick" role="group" aria-label="When">
        {presets.map((p) => (
          <button key={p.id} type="button" className={`tm-chip tm-chip-day${day === p.date ? " is-on" : ""}`} onClick={() => choose(sym, p.date)}>
            {p.label}
          </button>
        ))}
        <input
          type="date"
          className="tm-date"
          value={day}
          min="1985-01-01"
          max={maxDay}
          onChange={(e) => e.target.value && choose(sym, e.target.value)}
          aria-label="Pick a date"
        />
      </div>

      <div className={`tm-result${loading ? " is-loading" : ""}`} aria-live="polite">
        {err ? (
          <p className="tm-err">{err}</p>
        ) : res ? (
          <>
            <p className="tm-line1">
              {fmtMoney(res.amount)} in <b>{res.symbol}</b> on {longDate(res.fromDay)}
              {res.startedLater ? " (its first trading month)" : ""} is now
            </p>
            <p className="tm-big">
              <b>{fmtMoney(res.value)}</b>
              <span className={up ? "tm-up" : "tm-down"}>
                {res.pct >= 0 ? "+" : ""}
                {Math.abs(res.pct) >= 1000 ? Math.round(res.pct).toLocaleString("en-US") : res.pct.toFixed(1)}%
              </span>
            </p>
            <Spark values={res.path} up={up} />
            <p className="tm-detail">
              {res.multiple >= 2 ? `${res.multiple.toLocaleString("en-US")}× your money. ` : ""}
              Then ${res.thenPrice.toLocaleString("en-US")}, now ${res.nowPrice.toLocaleString("en-US")}.
            </p>
            <div className="tm-actions">
              <button type="button" className="tm-share" onClick={() => void share()}>
                Share this
              </button>
              <a className="tm-more" href={`/t/${encodeURIComponent(res.symbol)}`}>
                {res.symbol} today ›
              </a>
            </div>
            {shared ? <p className="tm-shared">{shared}</p> : null}
          </>
        ) : (
          <p className="tm-err">Loading</p>
        )}
      </div>
      <p className="tm-note">{TM_NOTE}</p>
    </section>
  );
}

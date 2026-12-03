"use client";

// MY WATCHLIST (REVIVAL P15) — the tickers a reader chose, each with a
// one-month mini chart, today's move and how far it has gone since their last
// visit. Stored on this device only. Delayed Yahoo quotes.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import { cleanTicker } from "@/lib/deck";
import { parseVisits, rollVisits, sinceVisit, VISIT_KEY, WATCH_STARTERS, type Visits } from "@/lib/brief";
import { useWatchlist, watchAdd, watchRemove } from "@/lib/watch-client";
import { fig, signedPct } from "@/lib/use-brief";
import "@/app/today.css";
import "@/app/markets.css";
import "@/app/brief.css";

type Q = { price: number; prevClose: number; chgPct: number; closes: number[]; asOf: number };

export function Spark({ closes, up, w = 72, h = 26 }: { closes: number[]; up: boolean; w?: number; h?: number }) {
  if (closes.length < 2) return <svg width={w} height={h} aria-hidden />;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const r = hi - lo || 1;
  const pts = closes.map((c, i) => `${((i / (closes.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - ((c - lo) / r) * (h - 4)).toFixed(1)}`);
  const col = up ? "var(--paper-up)" : "var(--paper-down)";
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="wl-spark">
      <polyline points={`1,${h} ${pts.join(" ")} ${w - 1},${h}`} fill={col} opacity="0.1" stroke="none" />
      <polyline points={pts.join(" ")} fill="none" stroke={col} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function usePrices(list: string[]) {
  const [quotes, setQuotes] = useState<Record<string, Q>>({});
  const [state, setState] = useState<"idle" | "loading" | "ok" | "down">("idle");
  const [visits, setVisits] = useState<Visits>({ base: null, last: null });
  const key = list.join(",");
  useEffect(() => {
    if (!key) {
      setState("idle");
      return;
    }
    let alive = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const run = async () => {
      setState((s) => (s === "ok" ? s : "loading"));
      try {
        const res = await fetch(`/api/intel/quotes?symbols=${encodeURIComponent(key)}`, { cache: "no-store" });
        const body = (await res.json()) as { quotes?: Record<string, Q> };
        if (!alive) return;
        const q = body.quotes ?? {};
        setQuotes(q);
        setState(Object.keys(q).length ? "ok" : "down");
        let v: Visits = { base: null, last: null };
        try {
          v = parseVisits(window.localStorage.getItem(VISIT_KEY));
        } catch {
          /* no storage */
        }
        const prices = Object.fromEntries(Object.entries(q).map(([s, x]) => [s, x.price]));
        const next = rollVisits(v, Date.now(), prices);
        try {
          window.localStorage.setItem(VISIT_KEY, JSON.stringify(next));
        } catch {
          /* no storage */
        }
        setVisits(next);
      } catch {
        if (alive) setState((s) => (s === "ok" ? s : "down"));
      }
      if (alive) t = setTimeout(() => (document.hidden ? null : void run()), 60_000);
    };
    void run();
    return () => {
      alive = false;
      if (t) clearTimeout(t);
    };
  }, [key]);
  return { quotes, state, visits };
}

export default function Watchlist({ compact = false, onEdit }: { compact?: boolean; onEdit?: () => void }) {
  const { list, ready } = useWatchlist();
  const { quotes, state, visits } = usePrices(list);
  const [edit, setEdit] = useState(false);
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const shown = compact ? list.slice(0, 6) : list;
  const since = useMemo(() => (visits.base ? new Date(visits.base.at) : null), [visits.base]);

  function add(e: React.FormEvent) {
    e.preventDefault();
    const raw = q.trim().toUpperCase();
    const sym = raw === "BTC" ? "BTC-USD" : raw === "ETH" ? "ETH-USD" : cleanTicker(raw);
    if (!sym) return setErr("That doesn't look like a ticker");
    setErr(null);
    watchAdd(sym);
    setQ("");
  }

  if (!ready) return null;
  if (compact && !list.length) return null;

  return (
    <section className="td-card wl" aria-label="My watchlist">
      <div className="td-head">
        <span className="bf-kicker">My watchlist</span>
        <span className="td-chips">
          <TierTag tier="free" />
          <DataTag kind="delayed" title="Yahoo Finance delayed quotes; 1-month daily chart. Saved on this device only." />
        </span>
      </div>
      {since ? (
        <p className="wl-since">
          Since your last visit,{" "}
          {since.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" })} ET
        </p>
      ) : null}

      {!list.length ? (
        <div className="wl-empty">
          <p>Star the tickers you care about and August keeps an eye on them, with what changed since you last looked.</p>
          <div className="wl-starters">
            {WATCH_STARTERS.map((s) => (
              <button key={s} type="button" className="mk-btn" onClick={() => watchAdd(s)}>
                + {s.replace("-USD", "")}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="wl-list">
          {shown.map((s) => {
            const x = quotes[s];
            const up = (x?.chgPct ?? 0) >= 0;
            const sv = x ? sinceVisit(visits, s, x.price) : null;
            return (
              <li key={s} className="wl-row">
                <Link href={`/t/${encodeURIComponent(s)}`} className="wl-sym" prefetch={false}>
                  <b>{s.replace("-USD", "")}</b>
                  {sv != null && Math.abs(sv) >= 0.05 ? (
                    <i className={sv >= 0 ? "up" : "down"}>{signedPct(sv)} since last visit</i>
                  ) : (
                    <i>{x ? "1-month chart" : state === "down" ? "no quote" : "…"}</i>
                  )}
                </Link>
                {x ? <Spark closes={[...x.closes, x.price]} up={x.closes.length ? x.price >= x.closes[0] : up} /> : <span />}
                <span className="wl-px">
                  <b>{x ? fig(x.price) : "—"}</b>
                  {x ? <i className={`wl-chip ${up ? "up" : "down"}`}>{signedPct(x.chgPct, 2)}</i> : null}
                </span>
                {edit && !compact ? (
                  <button type="button" className="mk-x" aria-label={`Remove ${s}`} onClick={() => watchRemove(s)}>
                    ×
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {compact ? (
        list.length > shown.length || onEdit ? (
          <button type="button" className="bf-link" onClick={onEdit}>
            {list.length > shown.length ? `See all ${list.length} on Me` : "Edit on Me"} ›
          </button>
        ) : null
      ) : (
        <form className="wl-add" onSubmit={add}>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Add a ticker, like MSFT"
            aria-label="Add a ticker to your watchlist"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
          />
          <button type="submit" className="mk-btn primary">
            Add
          </button>
          {list.length ? (
            <button type="button" className="mk-btn" onClick={() => setEdit((v) => !v)}>
              {edit ? "Done" : "Edit"}
            </button>
          ) : null}
        </form>
      )}
      {err ? <p className="wl-err">{err}</p> : null}
    </section>
  );
}

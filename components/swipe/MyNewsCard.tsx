"use client";

// REVIVAL P20 — MY NEWS on the Today tab. Headlines and SEC filings for the
// tickers you follow and watch, newest first, with a chip per ticker to narrow
// it down. Free public sources only (Yahoo search news, SEC EDGAR). Until you
// have tickers of your own it shows a few popular ones and says so.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWatchlist } from "@/lib/watch-client";
import { readFollows } from "@/lib/follow-client";
import { agoText, mergeNews, type NewsItem, type TickerNewsRow } from "@/lib/news-items";

const STARTER = ["NVDA", "AAPL", "TSLA", "AMZN", "META", "MSFT"];
const SHOW = 6;

export default function MyNewsCard() {
  const { list: watch, ready } = useWatchlist();
  const [follows, setFollows] = useState<string[] | null>(null);
  const [rows, setRows] = useState<TickerNewsRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState<string>("all");
  const [kind, setKind] = useState<"all" | "filing">("all");
  const [more, setMore] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    void readFollows().then((f) => live && setFollows(f?.tickers ?? []));
    return () => {
      live = false;
    };
  }, []);

  const mine = useMemo(() => {
    const all = [...(follows ?? []), ...watch];
    return [...new Set(all.map((s) => s.toUpperCase()).filter((s) => /^[A-Z]{1,5}$/.test(s)))].slice(0, 12);
  }, [follows, watch]);
  const starter = mine.length === 0;
  const symbols = starter ? STARTER : mine;
  const key = symbols.join(",");

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch(`/api/news?symbols=${encodeURIComponent(key)}`, { cache: "no-store" });
      const b = (await r.json()) as { ok?: boolean; rows?: TickerNewsRow[] };
      if (!r.ok || !b.ok || !Array.isArray(b.rows)) throw new Error("bad");
      setRows(b.rows);
      setNow(Date.now());
    } catch {
      setFailed(true);
    }
  }, [key]);

  useEffect(() => {
    if (!ready || follows === null || !key) return;
    void load();
  }, [ready, follows, key, load]);

  useEffect(() => {
    if (pick !== "all" && !symbols.includes(pick)) setPick("all");
  }, [pick, symbols]);

  const okRows = (rows ?? []).filter((r): r is Extract<TickerNewsRow, { ok: true }> => r.ok);
  const all = mergeNews(
    okRows.filter((r) => pick === "all" || r.symbol === pick).map((r) => r.items),
    40,
  ).filter((n) => kind === "all" || n.kind === "filing");
  const shown = more ? all.slice(0, 20) : all.slice(0, SHOW);
  const unread = (rows ?? []).filter((r) => !r.ok).map((r) => r.symbol);
  const halfDown = [...new Set(okRows.flatMap((r) => r.failed.map((f) => f.source)))];
  const counts = new Map(okRows.map((r) => [r.symbol, r.items.filter((n) => now - n.at < 864e5).length]));

  return (
    <section className="mn" aria-label="My news" aria-live="polite">
      <header className="mn-head">
        <div>
          <h2 className="mn-title">My news</h2>
          <p className="mn-sub">
            {starter ? "Popular tickers for now. Star a ticker to make this yours." : `Headlines and filings for your ${symbols.length} tickers.`}
          </p>
        </div>
        {rows ? (
          <button type="button" className="mn-refresh" onClick={() => void load()} aria-label="Check again">
            ↻
          </button>
        ) : null}
      </header>

      <div className="mn-chips" role="tablist" aria-label="Pick a ticker">
        {["all", ...symbols].map((s) => {
          const fresh = s === "all" ? 0 : (counts.get(s) ?? 0);
          return (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={pick === s}
              className={`mn-chip${pick === s ? " is-on" : ""}`}
              onClick={() => {
                setPick(s);
                setMore(false);
              }}
            >
              {s === "all" ? "All" : s}
              {fresh ? <span className="mn-dot" aria-label={`${fresh} new today`}>{fresh}</span> : null}
            </button>
          );
        })}
      </div>
      <div className="mn-kinds">
        <button type="button" className={kind === "all" ? "is-on" : ""} onClick={() => setKind("all")}>
          Everything
        </button>
        <button type="button" className={kind === "filing" ? "is-on" : ""} onClick={() => setKind("filing")}>
          SEC filings only
        </button>
      </div>

      {rows === null && !failed ? (
        <p className="mn-note">Reading the news for {symbols.length} tickers</p>
      ) : failed ? (
        <p className="mn-note">Couldn&apos;t load the news just now. Tap ↻ to try again.</p>
      ) : !shown.length ? (
        <p className="mn-note">
          {okRows.length
            ? kind === "filing"
              ? "No filings in the last six weeks."
              : "Nothing new on these in the last two weeks."
            : "Couldn't reach the news sources just now."}
        </p>
      ) : (
        <ul className="mn-list">
          {shown.map((n: NewsItem) => (
            <li key={`${n.symbol}|${n.link}`} className={`mn-item mn-${n.kind}`}>
              <span className="mn-meta">
                <a className="mn-sym" href={`/t/${encodeURIComponent(n.symbol)}`}>
                  {n.symbol}
                </a>
                {n.kind === "filing" ? <span className="mn-tag">SEC</span> : null}
                <span>
                  {n.source}
                  {n.at ? ` · ${agoText(n.at, now)}` : ""}
                </span>
              </span>
              <a className="mn-head-line" href={n.link} target="_blank" rel="noopener noreferrer">
                {n.title}
              </a>
            </li>
          ))}
        </ul>
      )}
      {all.length > SHOW ? (
        <button type="button" className="mn-more" onClick={() => setMore((v) => !v)}>
          {more ? "Show less" : `Show ${Math.min(20, all.length) - SHOW} more`}
        </button>
      ) : null}
      {unread.length ? <p className="mn-foot">Couldn&apos;t read: {unread.join(", ")}</p> : null}
      {halfDown.length ? <p className="mn-foot">Not answering right now: {halfDown.join(", ")}</p> : null}
      <p className="mn-foot">From Yahoo Finance and SEC EDGAR. Headlines open on the publisher&apos;s site.</p>
    </section>
  );
}

"use client";

// NEWS LIST (revival/p4-news) — the news layer's one self-contained surface.
// Headline rows with their source (visible at rest), age, and ticker chips;
// a chip opens the related live idea when the desk is calling that ticker,
// else the terminal on the symbol. A ticker filter above the rows narrows the
// list to one name.
//
// Not mounted anywhere yet: the front-page rebuild places it. It reads
// /api/headlines itself (the route tags rows with lib/news-tickers) unless the
// parent hands it rows, and it renders the wire's honest states (L2/L11):
// loading, UNREACHABLE with the cause, a partial read with the missing feeds
// named, and a live book it couldn't read named instead of chips that quietly
// stop linking to ideas. Styles: app/news.css (nl-* classes, paper tokens).

import "@/app/news.css";
import { useEffect, useMemo, useState } from "react";
import DataTag from "@/components/DataTag";
import type { Headline } from "@/lib/headlines";
import { relativeTime } from "@/lib/ideas";
import { chipHref, filterByTicker, tickerCounts, type HeadlineTags } from "@/lib/news-tickers";
import { degradedLine, listSurfaceState, readWire, type SourceFailure } from "@/lib/wire";

/** One row as /api/headlines serves it. `tickers` is optional so rows from an
 *  older wire (or a parent's own list) still render — they just carry no chips. */
export type NewsRow = Headline & Partial<HeadlineTags>;

export type NewsListProps = {
  /** Controlled mode: render these rows and fetch nothing. Omit to have the
   *  list read /api/headlines itself (5-minute poll, paused while hidden). */
  rows?: NewsRow[];
  /** most rows shown after filtering (default 8) */
  limit?: number;
  /** card label (default "What's being said") */
  label?: string;
  /** start filtered to this ticker (upper-cased); null/undefined = all */
  initialTicker?: string | null;
  /** most filter chips offered, most-mentioned first (default 6) */
  maxFilters?: number;
  /** optional per-row action — the front page passes its ask handler */
  onAsk?: (question: string) => void;
};

const POLL_MS = 5 * 60_000;

type Fetched = {
  rows: NewsRow[] | null;
  failed: SourceFailure[];
  /** the latest read's stated cause; null = it answered */
  err: string | null;
  /** the route couldn't read the live book (no row can link an idea) */
  bookErr: string | null;
  /** PUBLIC_FEED_MODE=desk — the route serves no headlines by design */
  deskMode: boolean;
  answered: boolean;
};

function useHeadlines(enabled: boolean): Fetched {
  const [state, setState] = useState<Fetched>({
    rows: null,
    failed: [],
    err: null,
    bookErr: null,
    deskMode: false,
    answered: false,
  });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const pull = () => {
      fetch("/api/headlines", { cache: "no-store" })
        .then(
          (res) =>
            res.json().then(
              (body: unknown) => ({ res, body }),
              () => ({ res, body: null as unknown }),
            ),
          () => ({ res: null, body: null as unknown }),
        )
        .then(({ res, body }) => {
          if (cancelled) return;
          const read = readWire<NewsRow>(res, body, "headlines");
          const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
          setState((prev) =>
            read.state === "ok"
              ? {
                  rows: read.rows,
                  failed: read.failed,
                  err: null,
                  bookErr: typeof b.relatedUnavailable === "string" ? b.relatedUnavailable : null,
                  deskMode: b.mode === "desk",
                  answered: true,
                }
              : // a failed round keeps the last rows on screen (sticky-live,
                // lib/wire listSurfaceState) but states the failure
                { ...prev, err: read.reason, answered: true },
          );
        });
    };
    pull();
    const id = window.setInterval(() => {
      if (!document.hidden) pull();
    }, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled]);
  return state;
}

export default function NewsList({
  rows: given,
  limit = 8,
  label = "What's being said",
  initialTicker = null,
  maxFilters = 6,
  onAsk,
}: NewsListProps) {
  const controlled = given !== undefined;
  const wire = useHeadlines(!controlled);
  const rows = controlled ? given : wire.rows;
  const [ticker, setTicker] = useState<string | null>(initialTicker ? initialTicker.toUpperCase() : null);
  const [clock, setClock] = useState(() => Date.now());

  // ages follow the clock
  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const filters = useMemo(() => tickerCounts(rows ?? []).slice(0, maxFilters), [rows, maxFilters]);
  const shown = useMemo(() => filterByTicker(rows ?? [], ticker).slice(0, limit), [rows, ticker, limit]);

  const surface = controlled
    ? (rows ?? []).length > 0
      ? "rows"
      : "empty"
    : listSurfaceState({ answered: wire.answered, failed: wire.err !== null, rows: (rows ?? []).length });
  const gap = controlled ? null : degradedLine(wire.failed);
  // the active filter stays offered even when a refresh drops its count to 0
  const filterChips =
    ticker && !filters.some((f) => f.ticker === ticker) ? [...filters, { ticker, count: 0 }] : filters;

  return (
    <section className="nl" aria-label={label}>
      <div className="nl-head">
        <h2 className="nl-label">{label}</h2>
        <span className="nl-chips">
          {surface === "rows" ? <DataTag kind="delayed" detail="15m" title="free RSS · 15m server cache" /> : null}
          {surface === "unreachable" || (surface === "rows" && (gap !== null || wire.err !== null)) ? (
            <DataTag kind="unavail" compact={surface === "rows"} title={wire.err ?? gap ?? undefined} />
          ) : null}
        </span>
      </div>

      {/* every failure is a sentence on the card, never only a hover title */}
      {surface === "rows" && wire.err !== null ? (
        <p className="nl-meta">Headlines didn&apos;t refresh — {wire.err}. Showing the last list.</p>
      ) : null}
      {gap !== null && surface === "rows" ? <p className="nl-meta">{gap}</p> : null}
      {wire.bookErr !== null && surface === "rows" ? (
        <p className="nl-meta">The live book couldn&apos;t be read — chips link to the terminal, not to ideas.</p>
      ) : null}

      {surface === "rows" && filterChips.length > 0 ? (
        <div className="nl-filter" role="group" aria-label="Filter headlines by ticker">
          <button type="button" className="nl-fchip" aria-pressed={ticker === null} onClick={() => setTicker(null)}>
            All
          </button>
          {filterChips.map((f) => (
            <button
              key={f.ticker}
              type="button"
              className="nl-fchip"
              aria-pressed={ticker === f.ticker}
              onClick={() => setTicker(ticker === f.ticker ? null : f.ticker)}
            >
              {f.ticker}
              <i>{f.count}</i>
            </button>
          ))}
        </div>
      ) : null}

      {surface === "loading" ? (
        <p className="nl-meta">Loading…</p>
      ) : surface === "unreachable" ? (
        <p className="nl-meta">Headlines can&apos;t be reached right now — {wire.err}.</p>
      ) : surface === "empty" ? (
        <p className="nl-meta">
          {wire.deskMode ? "Third-party headlines are off on this desk." : gap ?? "No headlines right now."}
        </p>
      ) : shown.length === 0 ? (
        <p className="nl-meta">
          No headlines on {ticker} right now.{" "}
          <button type="button" className="nl-textbtn" onClick={() => setTicker(null)}>
            Show all
          </button>
        </p>
      ) : (
        <ul className="nl-rows">
          {shown.map((h) => (
            <li key={h.link} className="nl-row">
              <a href={h.link} target="_blank" rel="noopener noreferrer" className="nl-title">
                {h.title}
              </a>
              <span className="nl-rowmeta">
                <span className="nl-src">{h.publisher}</span>
                {h.publishedAt > 0 ? (
                  <time dateTime={new Date(h.publishedAt).toISOString()}>{relativeTime(h.publishedAt, clock)}</time>
                ) : (
                  <span>time not stated</span>
                )}
                {(h.tickers ?? []).slice(0, 4).map((t) => {
                  const idea = h.relatedIdeaId && h.relatedTicker === t ? h.relatedIdeaId : undefined;
                  return (
                    <a
                      key={t}
                      href={chipHref(t, idea)}
                      className={`nl-tkr${idea ? " nl-tkr-idea" : ""}`}
                      aria-label={idea ? `${t} — open the live idea` : `${t} — open in the terminal`}
                    >
                      {t}
                      {idea ? <i>idea</i> : null}
                    </a>
                  );
                })}
                {onAsk ? (
                  <button
                    type="button"
                    className="nl-textbtn"
                    onClick={() => onAsk(`What does this headline mean for the market: "${h.title}" (${h.publisher})?`)}
                  >
                    Ask August →
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

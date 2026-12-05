// REVIVAL P9 — ONE TICKER, ONE PAGE. Everything August has on a symbol in a
// single phone-first column: its live ideas, its unusual options, the news
// that names it, and a Follow button for alerts. Server-rendered so the link
// unfurls with the ticker's name; the options card fetches its own delayed
// read on the client.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readLiveIdeas } from "@/lib/ideas";
import { readHeadlines } from "@/lib/headlines";
import { readTickerNews, mergeNews, type NewsItem } from "@/lib/ticker-news";
import { bookSymbol, matchTickers } from "@/lib/news-tickers";
import { normalizeTicker } from "@/lib/follows";
import { getQuote } from "@/lib/markets";
import { changeWhen } from "@/lib/brief";
import { IdeaTile } from "@/components/TodaysIdeas";
import UnusualCard from "@/components/flow/UnusualCard";
import StrategyFinder from "@/components/StrategyFinder";
import MagnetsCard from "@/components/markets/MagnetsCard";
import FollowButton from "@/components/flow/FollowButton";
import WatchButton from "@/components/swipe/WatchButton";
import Disclaimer from "@/components/Disclaimer";
import "@/app/today.css";
import "@/app/front.css";
import "@/app/flow.css";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ symbol: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { symbol } = await params;
  const t = normalizeTicker(decodeURIComponent(symbol));
  if (!t) return { title: "Ticker not found · AUGUST" };
  return {
    title: `${t} · ideas, options and news · AUGUST`,
    description: `${t} on August: live trade ideas, unusual options activity and the latest headlines.`,
  };
}

function ago(ts: number, now: number): string {
  if (!ts) return "";
  const m = Math.max(0, Math.round((now - ts) / 60_000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

export default async function TickerPage({ params }: Params) {
  const { symbol } = await params;
  const t = normalizeTicker(decodeURIComponent(symbol));
  if (!t) notFound();
  const now = Date.now();

  const [book, news, own, quote] = await Promise.all([
    readLiveIdeas(),
    readHeadlines(),
    readTickerNews(t, 10),
    getQuote(t).catch(() => null),
  ]);
  const ideas = book.state === "ok" ? book.rows.filter((i) => bookSymbol(i.instrument) === t) : [];
  // REVIVAL P20 — the ticker's own news and SEC filings, plus any desk
  // headline that names it. Down sources are named under the list.
  const desk: NewsItem[] =
    news.state === "ok"
      ? news.rows
          .filter((h) => matchTickers(h.title, [t]).includes(t))
          .map((h) => ({ kind: "news", symbol: t, title: h.title, link: h.link, source: h.publisher, at: h.publishedAt }))
      : [];
  const headlines = mergeNews([own.state === "ok" ? own.rows : [], desk], 10);
  const newsDown = [
    ...(own.state === "ok" ? own.failed.map((f) => f.source) : ["Yahoo Finance news", "SEC filings"]),
    ...(news.state === "ok" ? [] : ["CNBC"]),
  ];

  return (
    <main className="tk-page">
      <header className="tk-head">
        <Link className="tk-back" href="/">
          ← August
        </Link>
        <div className="tk-title">
          <h1 className="tk-sym">{t}</h1>
          <WatchButton ticker={t} />
          <FollowButton ticker={t} />
        </div>
        {quote ? (
          <p className="tk-quote">
            <b>${quote.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
            <span className={quote.chgPct > 0 ? "up" : quote.chgPct < 0 ? "down" : ""}>
              {quote.chgPct > 0 ? "+" : quote.chgPct < 0 ? "−" : ""}
              {Math.abs(quote.chgPct).toFixed(2)}% {changeWhen(now)}
            </span>
            <i>Delayed</i>
          </p>
        ) : null}
        <nav className="tk-jump" aria-label="On this page">
          {ideas.length ? <a href="#ideas">Ideas</a> : null}
          <a href="#news">News</a>
          <a href="#trade">Find a trade</a>
          <a href="#magnets">Magnets</a>
          <a href="#options">Options</a>
        </nav>
      </header>

      {book.state === "ok" && ideas.length ? (
        <section id="ideas" className="td-card ti tk-sec" aria-label={`${t} ideas`}>
          <div className="td-head">
            <h2 className="td-label">Ideas</h2>
          </div>
          <ul className="ti-list">
            {ideas.map((i) => (
              <IdeaTile key={i.id} idea={i} clock={now} />
            ))}
          </ul>
        </section>
      ) : null}

      <section id="news" className="td-card tk-sec" aria-label={`${t} news`}>
        <div className="td-head">
          <h2 className="td-label">News</h2>
        </div>
        {headlines.length === 0 ? (
          <p className="td-meta">
            {newsDown.length >= 3 ? "The news sources can't be reached right now." : `Nothing new on ${t} in the last two weeks.`}
          </p>
        ) : (
          <ul className="tk-news">
            {headlines.map((h) => (
              <li key={h.link}>
                <a href={h.link} target="_blank" rel="noopener noreferrer">
                  {h.kind === "filing" ? <span className="mn-tag">SEC</span> : null} {h.title}
                </a>
                <span className="td-meta">
                  {h.source}
                  {h.at ? ` · ${ago(h.at, now)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        {newsDown.length && newsDown.length < 3 ? <p className="td-meta">Not answering right now: {newsDown.join(", ")}</p> : null}
      </section>

      <div id="trade" className="tk-sec">
        <StrategyFinder symbol={t} />
      </div>

      <div id="magnets" className="tk-sec">
        <MagnetsCard symbol={t} />
      </div>

      <div id="options" className="tk-sec">
        <UnusualCard symbol={t} limit={8} />
      </div>

      <Disclaimer />
    </main>
  );
}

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
import { bookSymbol, matchTickers } from "@/lib/news-tickers";
import { normalizeTicker } from "@/lib/follows";
import { IdeaTile } from "@/components/TodaysIdeas";
import UnusualCard from "@/components/flow/UnusualCard";
import StrategyFinder from "@/components/StrategyFinder";
import MagnetsCard from "@/components/markets/MagnetsCard";
import FollowButton from "@/components/flow/FollowButton";
import WatchButton from "@/components/swipe/WatchButton";
import TierTag from "@/components/flow/TierTag";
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

  const [book, news] = await Promise.all([readLiveIdeas(), readHeadlines()]);
  const ideas = book.state === "ok" ? book.rows.filter((i) => bookSymbol(i.instrument) === t) : [];
  const headlines =
    news.state === "ok" ? news.rows.filter((h) => matchTickers(h.title, [t]).includes(t)).slice(0, 6) : [];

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
        <nav className="tk-jump" aria-label="On this page">
          <a href="#ideas">Ideas</a>
          <a href="#trade">Find a trade</a>
          <a href="#magnets">Magnets</a>
          <a href="#options">Options</a>
          <a href="#news">News</a>
          <a href="#congress">Congress</a>
        </nav>
      </header>

      <section id="ideas" className="td-card ti tk-sec" aria-label={`${t} ideas`}>
        <div className="td-head">
          <h2 className="td-label">
            Ideas <TierTag tier="free" />
          </h2>
        </div>
        {book.state !== "ok" ? (
          <p className="td-meta">The ideas board can&apos;t be reached right now.</p>
        ) : ideas.length === 0 ? (
          <p className="td-meta">No live idea on {t} right now.</p>
        ) : (
          <ul className="ti-list">
            {ideas.map((i) => (
              <IdeaTile key={i.id} idea={i} clock={now} />
            ))}
          </ul>
        )}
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

      <section id="news" className="td-card tk-sec" aria-label={`${t} news`}>
        <div className="td-head">
          <h2 className="td-label">
            News <TierTag tier="free" />
          </h2>
        </div>
        {news.state !== "ok" ? (
          <p className="td-meta">Headlines can&apos;t be reached right now.</p>
        ) : headlines.length === 0 ? (
          <p className="td-meta">No recent headline names {t}.</p>
        ) : (
          <ul className="tk-news">
            {headlines.map((h) => (
              <li key={h.link}>
                <a href={h.link} target="_blank" rel="noopener noreferrer">
                  {h.title}
                </a>
                <span className="td-meta">
                  {h.publisher}
                  {h.publishedAt ? ` · ${ago(h.publishedAt, now)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="congress" className="td-card tk-sec" aria-label="Congress trades">
        <div className="td-head">
          <h2 className="td-label">
            Congress trades <TierTag tier="free" />
          </h2>
        </div>
        <p className="td-meta">
          Members&apos; trade reports are filed as documents, so August can&apos;t match them to {t} yet. The newest House filings are on the{" "}
          <Link className="td-link" href="/#congress">
            front page
          </Link>
          .
        </p>
      </section>

      <Disclaimer />
    </main>
  );
}

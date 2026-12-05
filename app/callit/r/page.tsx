// REVIVAL P20 — a shared Call It result. Server-rendered so the link unfurls
// with its own picture (/api/callit/og). The result is checked against the
// stock's real move here, not taken from the link. Then the live game, so
// whoever opens it can make the next call.

import type { Metadata } from "next";
import Link from "next/link";
import CallItCard from "@/components/swipe/CallItCard";
import InstallCard from "@/components/swipe/InstallCard";
import Disclaimer from "@/components/Disclaimer";
import { readShare } from "@/lib/callit-share";
import { shareQuery } from "@/lib/callit";
import "@/app/swipe.css";
import "@/app/brief.css";

export const dynamic = "force-dynamic";

type Q = { s?: string; d?: string; x?: string; m?: string; p?: string };
type Props = { searchParams: Promise<Q> };

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const q = await searchParams;
  const v = await readShare(q);
  const og = v.state === "bad" ? "/api/callit/og" : `/api/callit/og?${shareQuery(v.ask)}`;
  const title =
    v.state === "graded"
      ? `${v.right ? "Called it" : "Missed it"} on ${v.ask.symbol} earnings · August`
      : v.state === "waiting"
        ? `My ${v.ask.symbol} earnings call: ${v.ask.pick} · August`
        : "Call It · August";
  const description = "Will a big stock's earnings move be bigger or smaller than the options price in? A free game on August.";
  return {
    title,
    description,
    openGraph: { title, description, images: [{ url: og, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [og] },
  };
}

export default async function CallItSharePage({ searchParams }: Props) {
  const v = await readShare(await searchParams);
  return (
    <main className="tm-page">
      <header className="swh-head">
        <Link href="/" className="swh-logo">
          august
        </Link>
      </header>
      {v.state !== "bad" ? (
        <section className={`cis ${v.state === "graded" ? (v.right ? "is-right" : "is-wrong") : ""}`} aria-label="A shared call">
          <p className="cis-kicker">
            Call It · {v.ask.symbol} {v.state === "graded" || v.ask.reportDay < new Date().toISOString().slice(0, 10) ? "reported" : "reports"} {day(v.ask.reportDay)}
          </p>
          {v.state === "graded" ? (
            <>
              <h1 className="cis-title">
                <span className="cis-mark" aria-hidden>
                  {v.right ? "✓" : "✕"}
                </span>
                {v.right ? "Called it" : "Not this time"}
              </h1>
              <div className="cis-nums">
                <div>
                  <b>{Math.abs(v.actualPct).toFixed(1)}%</b>
                  <span>real move {v.actualPct >= 0 ? "up" : "down"}</span>
                </div>
                <div>
                  <b>±{v.ask.movePct.toFixed(1)}%</b>
                  <span>priced in</span>
                </div>
              </div>
              <p className="cis-line">
                Their call was {v.ask.pick}. {v.won === "bigger" ? "Bigger" : "Smaller"} won.
              </p>
            </>
          ) : (
            <>
              <h1 className="cis-title">Their call: {v.ask.pick}</h1>
              <p className="cis-line">
                Options priced in about {v.ask.movePct.toFixed(1)}% either way. The result shows here once the first close after the report is in.
              </p>
            </>
          )}
          {!v.checked ? <p className="cis-fine">Priced-in move as their card showed it.</p> : null}
        </section>
      ) : (
        <section className="cis">
          <h1 className="cis-title">Bigger or smaller?</h1>
          <p className="cis-line">This link doesn&apos;t hold a call August can read. Make your own below.</p>
        </section>
      )}
      <h2 className="cis-next">Make the next call</h2>
      <CallItCard />
      <InstallCard />
      <Link href="/" className="tm-home">
        Open August for today&apos;s trade ideas, options flow and news ›
      </Link>
      <Disclaimer />
    </main>
  );
}

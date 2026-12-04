// REVIVAL P19 — a shared Time Machine result. Server-rendered so the link
// unfurls with its own picture (/api/timemachine/og), then the same card the
// Today tab has, so whoever opens it can try their own ticker and date.

import type { Metadata } from "next";
import Link from "next/link";
import TimeMachineCard from "@/components/swipe/TimeMachineCard";
import InstallCard from "@/components/swipe/InstallCard";
import Disclaimer from "@/components/Disclaimer";
import { fmtMoney, readTimeMachine } from "@/lib/timemachine";
import "@/app/swipe.css";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ s?: string; d?: string }> };

const longDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { s, d } = await searchParams;
  const r = s && d ? await readTimeMachine(s, d) : null;
  const og = `/api/timemachine/og?s=${encodeURIComponent(s ?? "NVDA")}&d=${encodeURIComponent(d ?? "2020-03-23")}`;
  const title =
    r && r.ok
      ? `${fmtMoney(r.result.amount)} in ${r.result.symbol} on ${longDate(r.result.fromDay)} is now ${fmtMoney(r.result.value)} · August`
      : "Time Machine · August";
  const description = "What would $1,000 be worth today? Try any ticker and any date on August.";
  return {
    title,
    description,
    openGraph: { title, description, images: [{ url: og, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [og] },
  };
}

export default async function TimeMachinePage({ searchParams }: Props) {
  const { s, d } = await searchParams;
  const r = s && d ? await readTimeMachine(s, d) : null;
  return (
    <main className="tm-page">
      <header className="swh-head">
        <Link href="/" className="swh-logo">
          august
        </Link>
        <h1 className="swh-title">Time Machine</h1>
      </header>
      <TimeMachineCard initial={r && r.ok ? r.result : null} startSymbol={r && r.ok ? r.result.symbol : "NVDA"} startDate={r && r.ok ? r.result.asked : "2020-03-23"} />
      <InstallCard />
      <Link href="/" className="tm-home">
        Open August for today&apos;s trade ideas, options flow and news ›
      </Link>
      <Disclaimer />
    </main>
  );
}

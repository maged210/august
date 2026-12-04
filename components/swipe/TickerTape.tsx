"use client";

// THE TICKER TAPE (REVIVAL P15) — a slow, continuous strip of the market at a
// glance across the top of every tab: indexes, VIX, the 10-year yield, the
// dollar, gold, oil and crypto. Delayed quotes; it stops moving for readers
// who ask for less motion, and pauses under a finger.

import Link from "next/link";
import { useBrief, fig, signedPct } from "@/lib/use-brief";
import type { TapeRow } from "@/lib/brief-server";

function Item({ r }: { r: TapeRow }) {
  const dir = r.chgPct > 0 ? "up" : r.chgPct < 0 ? "down" : "flat";
  const inner = (
    <>
      <b>{r.label}</b>
      <span className="tt-px">{r.kind === "yield" ? `${r.price.toFixed(2)}%` : fig(r.price)}</span>
      <span className={`tt-ch ${dir}`}>
        {dir === "up" ? "▲" : dir === "down" ? "▼" : "•"} {signedPct(r.chgPct, 2).replace(/^[+−]/, "")}
      </span>
    </>
  );
  return r.link ? (
    <Link href={`/t/${r.link}`} className="tt-item" prefetch={false}>
      {inner}
    </Link>
  ) : (
    <span className="tt-item">{inner}</span>
  );
}

export default function TickerTape() {
  const read = useBrief();
  const rows = read.state === "ok" ? read.brief.tape : [];
  if (read.state === "pending") return <div className="tt tt-wait" aria-hidden />;
  // keep the strip (it also holds the notch padding) when the tape can't load
  if (!rows.length) return <div className="tt tt-wait tt-gone" aria-hidden />;
  return (
    <div className="tt" role="region" aria-label="Market tape, delayed quotes">
      <div className="tt-track">
        <div className="tt-run">
          {rows.map((r) => (
            <Item key={r.symbol} r={r} />
          ))}
        </div>
        <div className="tt-run" aria-hidden>
          {rows.map((r) => (
            <Item key={r.symbol} r={r} />
          ))}
        </div>
      </div>
    </div>
  );
}

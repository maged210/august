"use client";

// INSIDER BUYS (REVIVAL P24) — officers and directors buying their own
// company's stock on the open market, from the latest SEC Form 4 filings.
// Reads /api/intel/insiders. HONESTY: public record as filed; a buy is one
// person's choice, not a forecast (rendered text says so).

import Link from "next/link";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import { useIntelRead } from "@/lib/use-intel-read";
import type { InsiderBuy } from "@/lib/insiders";
import "@/app/today.css";
import "@/app/markets.css";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => (iso ? `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}` : "");
export function usd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

export default function InsiderBuysCard() {
  const read = useIntelRead<InsiderBuy>("/api/intel/insiders", "buys", 30 * 60_000);
  const body = read.state === "ok" ? read.body : null;
  const rows = read.state === "ok" ? read.rows : [];
  const top = Math.max(1, ...rows.map((r) => r.value));
  const asOf = typeof body?.asOf === "number" ? body.asOf : null;

  return (
    <section className="td-card ib" aria-label="Insider buys">
      <div className="td-head">
        <h2 className="td-label">
          Insider buys <TierTag tier="free" />
        </h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail="SEC" title="SEC EDGAR Form 4 filings, as filed" />
            <DataTag kind="calc" title={typeof body?.rules === "string" ? body.rules : ""} />
          </span>
        ) : null}
      </div>
      <p className="td-what">
        Company bosses and board members buying their own company&apos;s stock with their own money, from filings they must send the SEC within two business days.
      </p>

      {read.state === "pending" ? <p className="td-meta">Reading the latest SEC filings. This takes a few seconds.</p> : null}
      {read.state === "unavailable" ? <p className="td-meta">Unavailable: {read.reason}. It tries again by itself.</p> : null}

      {read.state === "ok" && rows.length === 0 ? (
        <p className="td-meta">
          No open-market buys of $25,000 or more in the latest {String(body?.scanned ?? "")} filings. Most filings are sales and stock awards. It checks again by itself.
        </p>
      ) : null}

      {rows.length ? (
        <ul className="ib-list">
          {rows.map((r) => (
            <li key={`${r.symbol}-${r.who}`} className="ib-row">
              <Link href={`/t/${encodeURIComponent(r.symbol)}`} className="ib-main">
                <span className="ib-sym">
                  <b>{r.symbol}</b>
                  <i>{r.company}</i>
                </span>
                <span className="ib-val">
                  <b>{usd(r.value)}</b>
                  <span className="ib-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(6, (r.value / top) * 100)}%` }} />
                  </span>
                </span>
              </Link>
              <p className="ib-line">
                {r.who}, {r.role}, bought {r.shares.toLocaleString("en-US")} shares at about ${r.price.toFixed(2)}
                {r.tradedOn ? ` on ${day(r.tradedOn)}` : ""}.{" "}
                <a href={r.link} target="_blank" rel="noopener noreferrer">
                  Filing
                </a>
              </p>
            </li>
          ))}
        </ul>
      ) : null}

      {read.state === "ok" ? (
        <p className="td-meta">
          {asOf
            ? `Checked ${new Date(asOf).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} New York time. Checks again by itself every 30 minutes. `
            : ""}
          Public record from SEC EDGAR. One person&apos;s buy isn&apos;t a forecast. Not advice.
        </p>
      ) : null}
    </section>
  );
}

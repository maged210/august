"use client";

// TODAY'S BRIEF (REVIVAL P15) — the full-screen daily read: the day in one
// sentence, August's mood gauge with its four inputs, the reader's watchlist,
// the big numbers, top movers, sectors, the week's events and earnings, and
// the headlines. Opens on its own once a day (the reader can turn that off).
// HONESTY: delayed quotes, CALCULATED mood with the rule printed, sources and
// "Not advice" at the foot.

import Link from "next/link";
import { useEffect, useState } from "react";
import DataTag from "@/components/DataTag";
import MoodGauge from "@/components/swipe/MoodGauge";
import Watchlist from "@/components/swipe/Watchlist";
import { marketClock } from "@/lib/brief";
import { fig, signedPct, useBrief } from "@/lib/use-brief";
import type { Brief } from "@/lib/brief-server";
import "@/app/brief.css";

export const BRIEF_DAY_KEY = "august.brief.day";
export const BRIEF_AUTO_KEY = "august.brief.auto";

const etDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const etTime = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });

function dayName(ms: number, now: number): string {
  const d = etDay(ms);
  if (d === etDay(now)) return "Today";
  if (d === etDay(now + 864e5)) return "Tomorrow";
  if (d === etDay(now - 864e5)) return "Yesterday";
  return new Date(ms).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" });
}

type WeekItem = { at: number; kind: "econ" | "earn"; title: string; sub: string | null; hot: boolean; href?: string };

function weekItems(b: Brief): WeekItem[] {
  const e: WeekItem[] = b.week.map((w) => ({
    at: w.at,
    kind: "econ",
    title: w.title,
    sub: w.actual ? `Actual ${w.actual}${w.forecast ? ` · expected ${w.forecast}` : ""}` : w.forecast ? `Expected ${w.forecast}${w.previous ? ` · last ${w.previous}` : ""}` : w.previous ? `Last ${w.previous}` : null,
    hot: w.impact === "high",
  }));
  const r: WeekItem[] = b.earnings.map((x) => ({
    at: x.at,
    kind: "earn",
    title: `${x.symbol} reports earnings`,
    sub: x.estimated ? `${x.name} · date estimated` : x.name,
    hot: true,
    href: `/t/${x.symbol}`,
  }));
  return [...e, ...r].sort((a, b2) => a.at - b2.at);
}

function Week({ b }: { b: Brief }) {
  const now = Date.now();
  const items = weekItems(b).filter((i) => i.at >= now - 12 * 3_600_000);
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  if (!items.length) return <p className="bf-empty">No big US events or big-name earnings left this week.</p>;
  const groups: { day: string; rows: WeekItem[] }[] = [];
  for (const i of shown) {
    const d = dayName(i.at, now);
    const g = groups[groups.length - 1];
    if (g && g.day === d) g.rows.push(i);
    else groups.push({ day: d, rows: [i] });
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g.day} className="bf-day">
          <h4>{g.day}</h4>
          <ul>
            {g.rows.map((i) => {
              const inner = (
                <>
                  <span className="bf-when">{i.kind === "earn" ? "Earnings" : etTime(i.at)}</span>
                  <span className="bf-what">
                    <b>
                      {i.hot ? <i className={`bf-dot ${i.kind}`} aria-hidden /> : null}
                      {i.title}
                    </b>
                    {i.sub ? <em>{i.sub}</em> : null}
                  </span>
                </>
              );
              return (
                <li key={`${i.kind}${i.at}${i.title}`} className={i.at < now ? "past" : ""}>
                  {i.href ? (
                    <Link href={i.href} prefetch={false} className="bf-ev">
                      {inner}
                    </Link>
                  ) : (
                    <div className="bf-ev">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {items.length > 8 ? (
        <button type="button" className="bf-link" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
      <p className="bf-note">
        <i className="bf-dot econ" aria-hidden /> big US economic release · <i className="bf-dot earn" aria-hidden /> big-name earnings. Times are New York time.
      </p>
    </>
  );
}

function Movers({ b }: { b: Brief }) {
  const [side, setSide] = useState<"up" | "down" | "big">("up");
  const big = [...b.stocks].sort((x, y) => Math.abs(y.chgPct) - Math.abs(x.chgPct)).slice(0, 5).map((s) => ({ sym: s.symbol, price: s.price, chgPct: s.chgPct }));
  const rows = side === "up" ? b.gainers : side === "down" ? b.losers : big;
  const top = Math.max(1, ...rows.map((r) => Math.abs(r.chgPct)));
  return (
    <>
      <div className="mk-seg" role="tablist" aria-label="Movers">
        {(
          [
            ["up", "Top gainers"],
            ["down", "Top losers"],
            ["big", "Big names"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={side === k} className={side === k ? "on" : ""} onClick={() => setSide(k)}>
            {l}
          </button>
        ))}
      </div>
      {rows.length ? (
        <ul className="bf-movers">
          {rows.map((r) => (
            <li key={r.sym}>
              <Link href={`/t/${r.sym}`} prefetch={false}>
                <b>{r.sym}</b>
                <span className="bf-bar">
                  <i className={r.chgPct >= 0 ? "up" : "down"} style={{ width: `${Math.max(4, (Math.abs(r.chgPct) / top) * 100)}%` }} />
                </span>
                <span className="bf-px">{fig(r.price)}</span>
                <span className={`bf-ch ${r.chgPct >= 0 ? "up" : "down"}`}>{signedPct(r.chgPct)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="bf-empty">Movers are unavailable right now.</p>
      )}
      {side !== "big" ? <p className="bf-note">From Yahoo's day screener, which includes small and thinly traded stocks. Big moves there can reverse fast.</p> : null}
    </>
  );
}

function Sectors({ b }: { b: Brief }) {
  const top = Math.max(0.5, ...b.sectors.map((s) => Math.abs(s.chgPct)));
  return (
    <ul className="bf-sec">
      {b.sectors.map((s) => (
        <li key={s.symbol}>
          <span className="bf-sec-n">{s.name}</span>
          <span className="bf-sec-bar">
            <span className="bf-sec-mid" />
            <i
              className={s.chgPct >= 0 ? "up" : "down"}
              style={{ width: `${(Math.abs(s.chgPct) / top) * 50}%`, [s.chgPct >= 0 ? "left" : "right"]: "50%" } as React.CSSProperties}
            />
          </span>
          <span className={`bf-ch ${s.chgPct >= 0 ? "up" : "down"}`}>{signedPct(s.chgPct)}</span>
        </li>
      ))}
    </ul>
  );
}

export function useClock() {
  const [c, setC] = useState(() => marketClock(Date.now()));
  useEffect(() => {
    const t = setInterval(() => setC(marketClock(Date.now())), 20_000);
    return () => clearInterval(t);
  }, []);
  return c;
}

export default function BriefSheet({ onClose, onMe }: { onClose: () => void; onMe: () => void }) {
  const read = useBrief();
  const clock = useClock();
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    try {
      setAuto(window.localStorage.getItem(BRIEF_AUTO_KEY) !== "off");
    } catch {
      /* no storage */
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);

  function toggleAuto() {
    const next = !auto;
    setAuto(next);
    try {
      window.localStorage.setItem(BRIEF_AUTO_KEY, next ? "on" : "off");
    } catch {
      /* no storage */
    }
  }

  const b = read.state === "ok" ? read.brief : null;
  const now = Date.now();
  const hour = Number(new Date(now).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }));
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const date = new Date(now).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric" });
  const asOf = b ? new Date(b.asOf).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) : null;

  return (
    <div className="bf" role="dialog" aria-modal="true" aria-label="Today's brief">
      <div className="bf-in">
        <header className="bf-top">
          <div>
            <span className="bf-date">{date}</span>
            <h2>{greet}</h2>
          </div>
          <button type="button" className="bf-x" aria-label="Close the brief" onClick={onClose}>
            ×
          </button>
        </header>

        <div className={`bf-clock ${clock.open ? "on" : ""}`}>
          <i aria-hidden />
          <b>{clock.label}</b>
          <span>{clock.next}</span>
          {clock.note ? <em>{clock.note}</em> : null}
        </div>

        {read.state === "pending" ? <div className="bf-skel" aria-label="Loading the brief" /> : null}
        {read.state === "unavailable" ? (
          <section className="bf-sec-card">
            <DataTag kind="unavail" />
            <p className="bf-empty">{read.reason}. Try again in a minute.</p>
          </section>
        ) : null}

        {b ? (
          <>
            <section className="bf-hero">
              <span className="bf-kicker">The day in one line</span>
              <p>{b.headline}</p>
            </section>

            {b.mood ? (
              <section className="bf-sec-card bf-mood">
                <div className="td-head">
                  <span className="bf-kicker">Market mood</span>
                  <DataTag kind="calc" title="August's own score: the plain average of the four inputs below, each scored 0 to 100. Not CNN's Fear & Greed Index." />
                </div>
                <div className="bf-mood-top">
                  <MoodGauge mood={b.mood} />
                  <div className={`bf-score ${b.mood.tone}`}>
                    <b>{b.mood.score}</b>
                    <span>{b.mood.label}</span>
                  </div>
                </div>
                <ul className="bf-parts">
                  {b.mood.parts.map((p) => (
                    <li key={p.key}>
                      <span className="bf-part-l">
                        {p.label}
                        <em>{p.reading}</em>
                      </span>
                      <span className="bf-part-bar">
                        <i style={{ width: `${p.score}%` }} className={p.score < 45 ? "fear" : p.score > 55 ? "greed" : "neutral"} />
                      </span>
                      <b>{p.score}</b>
                    </li>
                  ))}
                </ul>
                <p className="bf-note">August's own read: the average of these inputs, 0 is extreme fear and 100 is extreme greed. Not CNN's index, and not a signal to buy or sell.</p>
              </section>
            ) : null}

            <Watchlist compact onEdit={onMe} />

            {b.tape.length ? (
              <section className="bf-sec-card">
                <div className="td-head">
                  <span className="bf-kicker">The big numbers</span>
                  <DataTag kind="delayed" detail={asOf ? `${asOf} ET` : undefined} title="Yahoo Finance delayed quotes" />
                </div>
                <div className="bf-grid">
                  {b.tape.map((t) => (
                    <div key={t.symbol} className="bf-tile">
                      <span>{t.label}</span>
                      <b>{t.kind === "yield" ? `${t.price.toFixed(2)}%` : fig(t.price)}</b>
                      <i className={t.chgPct >= 0 ? "up" : "down"}>{signedPct(t.chgPct, 2)}</i>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="bf-sec-card">
              <div className="td-head">
                <span className="bf-kicker">What's moving</span>
                <DataTag kind="delayed" title="Yahoo Finance delayed day screener" />
              </div>
              <Movers b={b} />
            </section>

            {b.sectors.length ? (
              <section className="bf-sec-card">
                <div className="td-head">
                  <span className="bf-kicker">Sectors today</span>
                  <DataTag kind="delayed" title="The 11 SPDR sector funds, Yahoo delayed quotes" />
                </div>
                <Sectors b={b} />
              </section>
            ) : null}

            <section className="bf-sec-card">
              <div className="td-head">
                <span className="bf-kicker">This week</span>
                <DataTag kind="delayed" title="US events from the free Forex Factory weekly calendar; earnings dates from Yahoo" />
              </div>
              <Week b={b} />
            </section>

            {b.headlines.length ? (
              <section className="bf-sec-card">
                <div className="td-head">
                  <span className="bf-kicker">Headlines</span>
                  <span className="bf-src">CNBC</span>
                </div>
                <ul className="bf-news">
                  {b.headlines.map((h) => (
                    <li key={h.link}>
                      <a href={h.link} target="_blank" rel="noopener noreferrer">
                        {h.title}
                      </a>
                      {h.publishedAt ? <em>{etTime(h.publishedAt)}</em> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {b.missing.length ? <p className="bf-note">Couldn't read {b.missing.join(", ")} just now; the rest is current.</p> : null}
          </>
        ) : null}

        <div className="bf-end">
          <button type="button" className="mk-btn primary bf-go" onClick={onClose}>
            See today's trades
          </button>
          <label className="bf-auto">
            <input type="checkbox" checked={auto} onChange={toggleAuto} />
            Open this brief on my first visit each day
          </label>
          <p className="bf-note">
            Delayed quotes from Yahoo Finance, events from the free Forex Factory calendar, headlines from CNBC. For information only, not advice.
          </p>
        </div>
      </div>
    </div>
  );
}

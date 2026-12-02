"use client";

// REVIVAL P10 — THE SWIPE HOME (look A). Four tabs at the bottom, nothing on
// top but the name: Today is the deck (one trade per card), Flow is the
// unusual options feed and the options slips, Congress is the trade reports,
// Me holds search, follows, saved cards, the theme and the way to the classic
// desk. Few words by design; every number keeps its source tag.

import { useCallback, useEffect, useState } from "react";
import Deck from "@/components/swipe/Deck";
import MeTab from "@/components/swipe/MeTab";
import UnusualCard from "@/components/flow/UnusualCard";
import CongressCard from "@/components/flow/CongressCard";
import OptionsIdeasCard from "@/components/OptionsIdeasCard";
import FlowSummaryCard from "@/components/flow/FlowSummaryCard";
import StrategyFinder from "@/components/StrategyFinder";
import Disclaimer from "@/components/Disclaimer";
import "@/app/swipe.css";

type Tab = "today" | "flow" | "congress" | "me";
const TABS: { id: Tab; label: string; d: string }[] = [
  { id: "today", label: "Today", d: "M5 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5zM19 7v12" },
  { id: "flow", label: "Flow", d: "M4 16l5-5 4 4 7-8M15 7h5v5" },
  { id: "congress", label: "Congress", d: "M3 20h18M5 20V10M9.5 20V10M14.5 20V10M19 20V10M3 10l9-6 9 6z" },
  { id: "me", label: "Me", d: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" },
];

function tabFromHash(): Tab {
  if (typeof window === "undefined") return "today";
  const h = window.location.hash.replace("#", "");
  return h === "flow" || h === "congress" || h === "me" ? h : "today";
}

export default function SwipeHome() {
  const [tab, setTab] = useState<Tab>("today");
  const [seen, setSeen] = useState<Record<Tab, boolean>>({ today: true, flow: false, congress: false, me: false });

  useEffect(() => {
    const sync = () => {
      const t = tabFromHash();
      setTab(t);
      setSeen((s) => (s[t] ? s : { ...s, [t]: true }));
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const go = useCallback((t: Tab) => {
    setTab(t);
    setSeen((s) => (s[t] ? s : { ...s, [t]: true }));
    const url = t === "today" ? window.location.pathname + window.location.search : `#${t}`;
    window.history.replaceState(null, "", url);
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <div className="swh" data-tab={tab}>
      <main className="swh-main">
        <section className={`swh-pane${tab === "today" ? "" : " swh-off"}`} aria-label="Today's trades">
          <Deck onFlow={() => go("flow")} />
        </section>

        {seen.flow ? (
          <section className={`swh-pane swh-scroll${tab === "flow" ? "" : " swh-off"}`} aria-label="Options flow">
            <header className="swh-head">
              <span className="swh-logo">august</span>
              <h1 className="swh-title">Flow</h1>
            </header>
            <FlowSummaryCard />
            <StrategyFinder symbol="SPY" editable />
            <UnusualCard limit={20} />
            <OptionsIdeasCard limit={5} />
          </section>
        ) : null}

        {seen.congress ? (
          <section className={`swh-pane swh-scroll${tab === "congress" ? "" : " swh-off"}`} aria-label="Congress trades">
            <header className="swh-head">
              <span className="swh-logo">august</span>
              <h1 className="swh-title">Congress</h1>
            </header>
            <CongressCard limit={40} />
          </section>
        ) : null}

        {seen.me ? (
          <section className={`swh-pane swh-scroll${tab === "me" ? "" : " swh-off"}`} aria-label="Me">
            <header className="swh-head">
              <span className="swh-logo">august</span>
              <h1 className="swh-title">Me</h1>
            </header>
            <MeTab active={tab === "me"} />
            <Disclaimer />
          </section>
        ) : null}
      </main>

      <nav className="swh-tabs" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`swh-tab${tab === t.id ? " on" : ""}`}
            aria-current={tab === t.id ? "page" : undefined}
            onClick={() => go(t.id)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={t.d} />
            </svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

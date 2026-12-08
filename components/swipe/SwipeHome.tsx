"use client";

// REVIVAL P10 — THE SWIPE HOME (look A). Four tabs at the bottom, nothing on
// top but the name: Today is the deck (one trade per card), Flow is the
// unusual options feed and the options slips (labelled Options since P23), Congress is the trade reports,
// Markets is the heat map, earnings ahead and price magnets,
// Me holds search, paper trades, follows, saved cards, the theme and the way to the classic
// desk. Few words by design; every number keeps its source tag.

import { useCallback, useEffect, useState } from "react";
import Deck from "@/components/swipe/Deck";
import MeTab from "@/components/swipe/MeTab";
import BigBetsCard from "@/components/flow/BigBetsCard";
import CongressCard from "@/components/flow/CongressCard";
import OptionsIdeasCard from "@/components/OptionsIdeasCard";
import FlowSummaryCard from "@/components/flow/FlowSummaryCard";
import StrategyFinder from "@/components/StrategyFinder";
import HeatMap from "@/components/markets/HeatMap";
import EarningsCard from "@/components/markets/EarningsCard";
import MagnetsCard from "@/components/markets/MagnetsCard";
import InsiderBuysCard from "@/components/markets/InsiderBuysCard";
import MacroCard from "@/components/markets/MacroCard";
import Disclaimer from "@/components/Disclaimer";
import TickerTape from "@/components/swipe/TickerTape";
import BriefBar from "@/components/swipe/BriefBar";
import InstallCard from "@/components/swipe/InstallCard";
import WelcomeSheet from "@/components/swipe/WelcomeSheet";
import CallItCard from "@/components/swipe/CallItCard";
import MyNewsCard from "@/components/swipe/MyNewsCard";
import TimeMachineCard from "@/components/swipe/TimeMachineCard";
import FeedbackCard from "@/components/swipe/FeedbackCard";
import { registerServiceWorker, resyncPush } from "@/lib/push-client";
import BriefSheet, { BRIEF_DAY_KEY } from "@/components/swipe/BriefSheet";
import "@/app/swipe.css";

type Tab = "today" | "flow" | "markets" | "congress" | "me";
const TABS: { id: Tab; label: string; d: string }[] = [
  { id: "today", label: "Today", d: "M5 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5zM19 7v12" },
  { id: "flow", label: "Options", d: "M4 16l5-5 4 4 7-8M15 7h5v5" },
  { id: "markets", label: "Markets", d: "M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z" },
  { id: "congress", label: "Congress", d: "M3 20h18M5 20V10M9.5 20V10M14.5 20V10M19 20V10M3 10l9-6 9 6z" },
  { id: "me", label: "Me", d: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" },
];

// REVIVAL P23 — every tab says in one plain line what's inside, and lists its
// sections as chips that jump straight to each one.
type Part = { id: string; label: string };
const INSIDE: Record<Exclude<Tab, "today">, { what: string; parts: Part[] }> = {
  flow: {
    what: "Where the big options money is going today, and a step-by-step builder for your own options trade. Updates by itself.",
    parts: [
      { id: "sec-bigbets", label: "Big bets" },
      { id: "sec-lean", label: "Bulls vs bears" },
      { id: "sec-builder", label: "Trade builder" },
      { id: "sec-slips", label: "Ready-made trades" },
    ],
  },
  markets: {
    what: "How the market is doing: what's up and down today, who reports earnings soon, where option bets are piled up, and which company insiders are buying.",
    parts: [
      { id: "sec-heat", label: "Heat map" },
      { id: "sec-earnings", label: "Earnings ahead" },
      { id: "sec-magnets", label: "Price magnets" },
      { id: "sec-insiders", label: "Insider buys" },
    ],
  },
  congress: { what: "Stock trades that members of Congress have reported, newest first.", parts: [] },
  me: { what: "Your own space: search a ticker, your watchlist, alerts, practice trades and saved cards.", parts: [] },
};
const TODAY_PARTS: Part[] = [
  { id: "sec-news", label: "My news" },
  { id: "callit", label: "Call It game" },
  { id: "timemachine", label: "Time Machine" },
  { id: "feedback", label: "Feedback" },
];

function Jumps({ parts, lead }: { parts: Part[]; lead?: string }) {
  if (!parts.length) return null;
  return (
    <nav className="swh-jumps" aria-label="On this page">
      {lead ? <span className="swh-jumps-lead">{lead}</span> : null}
      {parts.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => document.getElementById(p.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
        >
          {p.label}
        </button>
      ))}
    </nav>
  );
}

function PaneHead({ title, tab }: { title: string; tab: Exclude<Tab, "today"> }) {
  return (
    <>
      <header className="swh-head">
        <span className="swh-logo">august</span>
        <h1 className="swh-title">{title}</h1>
      </header>
      <p className="swh-what">{INSIDE[tab].what}</p>
      <Jumps parts={INSIDE[tab].parts} />
    </>
  );
}

function tabFromHash(): Tab {
  if (typeof window === "undefined") return "today";
  const h = window.location.hash.replace("#", "");
  return h === "flow" || h === "markets" || h === "congress" || h === "me" ? h : "today";
}

const etToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

export default function SwipeHome() {
  const [tab, setTab] = useState<Tab>("today");
  const [seen, setSeen] = useState<Record<Tab, boolean>>({ today: true, flow: false, markets: false, congress: false, me: false });
  const [brief, setBrief] = useState(false);

  // the brief opens only when tapped (or from a #brief link); until it has
  // been read today its button glows so people notice it
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    registerServiceWorker();
    // heal a device subscribed under the old push key, and keep the server
    // store in step with this device (fire-and-forget)
    void resyncPush();
    if (window.location.hash === "#brief") setBrief(true);
    try {
      setFresh(window.localStorage.getItem(BRIEF_DAY_KEY) !== etToday());
    } catch {
      setFresh(true);
    }
  }, []);

  const openBrief = useCallback(() => setBrief(true), []);
  const closeBrief = useCallback(() => {
    setBrief(false);
    setFresh(false);
    try {
      window.localStorage.setItem(BRIEF_DAY_KEY, etToday());
    } catch {
      /* no storage */
    }
    if (window.location.hash === "#brief") window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  useEffect(() => {
    const sync = () => {
      if (window.location.hash === "#brief") setBrief(true);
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
      <TickerTape />
      <WelcomeSheet />
      <main className="swh-main">
        <section className={`swh-pane${tab === "today" ? "" : " swh-off"}`} aria-label="Today's trades">
          <BriefBar onOpen={openBrief} fresh={fresh} />
          <Deck onFlow={() => go("flow")} />
          <Jumps parts={TODAY_PARTS} lead="Also on Today:" />
          <div id="sec-news" className="swh-sec">
            <MyNewsCard />
          </div>
          <CallItCard />
          <TimeMachineCard />
          <FeedbackCard />
          <InstallCard />
        </section>

        {seen.flow ? (
          <section className={`swh-pane swh-scroll${tab === "flow" ? "" : " swh-off"}`} aria-label="Options">
            <PaneHead title="Options" tab="flow" />
            <div id="sec-bigbets" className="swh-sec">
              <BigBetsCard />
            </div>
            <div id="sec-lean" className="swh-sec">
              <FlowSummaryCard />
            </div>
            <div id="sec-builder" className="swh-sec">
              <StrategyFinder symbol="SPY" editable />
            </div>
            <div id="sec-slips" className="swh-sec">
              <OptionsIdeasCard limit={5} />
            </div>
          </section>
        ) : null}

        {seen.markets ? (
          <section className={`swh-pane swh-scroll${tab === "markets" ? "" : " swh-off"}`} aria-label="Markets">
            <PaneHead title="Markets" tab="markets" />
            <div id="sec-heat" className="swh-sec">
              <HeatMap />
            </div>
            <div id="sec-earnings" className="swh-sec">
              <EarningsCard />
            </div>
            <div id="sec-magnets" className="swh-sec">
              <MagnetsCard symbol="SPY" editable />
            </div>
            <div id="sec-insiders" className="swh-sec">
              <InsiderBuysCard />
            </div>
            <MacroCard />
          </section>
        ) : null}

        {seen.congress ? (
          <section className={`swh-pane swh-scroll${tab === "congress" ? "" : " swh-off"}`} aria-label="Congress trades">
            <PaneHead title="Congress" tab="congress" />
            <CongressCard limit={40} />
          </section>
        ) : null}

        {seen.me ? (
          <section className={`swh-pane swh-scroll${tab === "me" ? "" : " swh-off"}`} aria-label="Me">
            <PaneHead title="Me" tab="me" />
            <MeTab active={tab === "me"} />
            <Disclaimer />
          </section>
        ) : null}
      </main>

      {brief ? (
        <BriefSheet
          onClose={closeBrief}
          onMe={() => {
            closeBrief();
            go("me");
          }}
        />
      ) : null}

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

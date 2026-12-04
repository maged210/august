"use client";

// REVIVAL P10 — ME. Find a ticker, the tickers you follow, the cards you
// saved on this device, and the way to the classic desk.

import { useEffect, useState } from "react";
import PaperTrades from "@/components/markets/PaperTrades";
import Watchlist from "@/components/swipe/Watchlist";
import AlertsBox from "@/components/swipe/AlertsBox";
import { cleanTicker, parseSaved, removeSaved, SAVED_KEY, type SavedCard } from "@/lib/deck";
import { readFollows } from "@/lib/follow-client";
import { isSetupId } from "@/lib/setups";

export default function MeTab({ active }: { active: boolean }) {
  const [q, setQ] = useState("");
  const [bad, setBad] = useState(false);
  const [saved, setSaved] = useState<SavedCard[]>([]);
  const [follows, setFollows] = useState<string[] | null>(null);
  const [writable, setWritable] = useState<boolean | null>(null);

  useEffect(() => {
    if (!active) return;
    try {
      setSaved(parseSaved(localStorage.getItem(SAVED_KEY)));
    } catch {
      setSaved([]);
    }
    readFollows().then((f) => {
      setFollows(f ? f.tickers : []);
      setWritable(f ? f.writable : null);
    });
  }, [active]);

  const drop = (id: string) => {
    const nextList = removeSaved(saved, id);
    setSaved(nextList);
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(nextList));
    } catch {
      /* private mode: the list lasts for this page only */
    }
  };

  return (
    <div className="me">
      <form
        className="me-search"
        onSubmit={(e) => {
          e.preventDefault();
          const sym = cleanTicker(q);
          if (!sym) return setBad(true);
          window.location.href = `/t/${encodeURIComponent(sym)}`;
        }}
      >
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setBad(false);
          }}
          placeholder="Search a ticker"
          aria-label="Search a ticker"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
        />
        <button type="submit">Go</button>
      </form>
      {bad ? <p className="me-note">Type a ticker like NVDA.</p> : null}

      <Watchlist />

      <PaperTrades active={active} />

      <AlertsBox active={active} writable={writable} />

      <section className="me-box">
        <h2>Following</h2>
        {follows === null ? (
          <p className="me-note">Loading</p>
        ) : follows.length ? (
          <ul className="me-chips">
            {follows.map((t) => (
              <li key={t}>
                <a href={`/t/${encodeURIComponent(t)}`}>{t}</a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="me-note">Tap ✓ on a trade to follow its ticker.</p>
        )}
      </section>

      <section className="me-box">
        <h2>Saved</h2>
        {saved.length ? (
          <ul className="me-list">
            {saved.map((s) => (
              <li key={s.id}>
                <a href={isSetupId(s.id) ? `/t/${encodeURIComponent(s.sym)}` : `/ideas/${encodeURIComponent(s.id)}`}>
                  <b>{s.sym}</b>
                  <span className={`me-side me-side-${s.side.toLowerCase()}`}>{s.side === "LONG" ? "Long" : s.side === "SHORT" ? "Short" : "Watch"}</span>
                </a>
                <button type="button" onClick={() => drop(s.id)} aria-label={`Remove ${s.sym}`}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="me-note">Tap ★ on a trade to keep it here.</p>
        )}
      </section>

      <section className="me-box me-rows">
        <a className="me-row" href="/?view=chat">
          <span>Classic desk</span>
          <span aria-hidden>›</span>
        </a>
      </section>
    </div>
  );
}

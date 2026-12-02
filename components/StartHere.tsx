"use client";

// REVIVAL-P8 — the first thing a new visitor reads: what AUGUST is, how to
// read a card, and where to jump. Three short lines, one tap to hide it
// (remembered in this browser only). Nothing here is advice.

import { useEffect, useState } from "react";

const KEY = "aug-start-hidden";

export default function StartHere() {
  const [hidden, setHidden] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(KEY) === "1");
    } catch {
      setHidden(false);
    }
  }, []);

  function hide() {
    setHidden(true);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* the card just comes back next visit */
    }
  }

  return (
    <>
      {hidden === false ? (
        <section className="sh-card" aria-label="Start here">
          <p className="sh-kicker">Start here</p>
          <h1 className="sh-title">Trade ideas you can read in five seconds.</h1>
          <ol className="sh-steps">
            <li><strong>Ticker and direction</strong> up top.</li>
            <li><strong>Entry, target, stop</strong> as three numbers.</li>
            <li><strong>Open</strong> to act, or tap <em>Why</em> for the reasoning.</li>
          </ol>
          <div className="sh-foot">
            <span className="sh-note">Research, not investment advice.</span>
            <button type="button" className="sh-hide" onClick={hide}>Got it</button>
          </div>
        </section>
      ) : null}
      <nav className="sh-jump" aria-label="Jump to">
        <a href="#ideas">Ideas</a>
        <a href="#flow">Flow</a>
        <a href="#options">Slips</a>
        <a href="#congress">Congress</a>
        <a href="#moving">Movers</a>
        <a href="#news">News</a>
      </nav>
    </>
  );
}

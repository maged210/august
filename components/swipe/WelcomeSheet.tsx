"use client";

// P21 — FIRST VISIT. A one-time sheet that says what August is, what each tab
// holds, and how to put it on the home screen. Closed for good with one tap
// (stored on this device). Reopens from a #welcome link.

import { useEffect, useState } from "react";
import { canInstall, isIos, onInstallChange, promptInstall, ShareGlyph, standalone } from "@/components/swipe/InstallCard";

const SEEN_KEY = "august.welcome.v1";

const TOUR: { tab: string; line: string }[] = [
  { tab: "Today", line: "Swipe through trade ideas, your news and the Call It earnings game." },
  { tab: "Options", line: "The biggest options bets of the day, which way traders lean, and a builder for your own trade." },
  { tab: "Markets", line: "Heat map, earnings coming up, the prices stocks gravitate to, and insider buys." },
  { tab: "Congress", line: "The stock trades members of Congress report." },
  { tab: "Me", line: "Your watchlist, Radar and alerts." },
];

export default function WelcomeSheet() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"prompt" | "ios" | "menu" | "installed">("menu");

  useEffect(() => {
    let first = false;
    try {
      first = window.localStorage.getItem(SEEN_KEY) !== "1";
    } catch {
      first = false; // no storage: never nag on every visit
    }
    const hash = window.location.hash;
    if ((first && hash !== "#brief") || hash === "#welcome") setOpen(true);
    const pick = () => setMode(standalone() ? "installed" : canInstall() ? "prompt" : isIos() ? "ios" : "menu");
    pick();
    const off = onInstallChange(pick);
    const onHash = () => {
      if (window.location.hash === "#welcome") setOpen(true);
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      off();
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function close() {
    try {
      window.localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* no storage */
    }
    if (window.location.hash === "#welcome") window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setOpen(false);
  }

  if (!open) return null;

  return (
    <div className="wel-scrim" onClick={close}>
      <div className="wel" role="dialog" aria-modal="true" aria-labelledby="wel-title" onClick={(e) => e.stopPropagation()}>
        <img className="wel-icon" src="/icon-192" alt="" width={56} height={56} />
        <h2 id="wel-title" className="wel-title">
          Welcome to August
        </h2>
        <p className="wel-sub">Free trade ideas, options flow and market news, made for your phone.</p>

        <ul className="wel-tour">
          {TOUR.map((t) => (
            <li key={t.tab}>
              <b>{t.tab}</b>
              <span>{t.line}</span>
            </li>
          ))}
        </ul>

        {mode !== "installed" ? (
          <div className="wel-home">
            <b>Put it on your home screen</b>
            {mode === "prompt" ? (
              <span>It opens full screen like an app, one tap away.</span>
            ) : mode === "ios" ? (
              <span>
                In Safari, tap <ShareGlyph /> Share, then <em>Add to Home Screen</em>.
              </span>
            ) : (
              <span>
                On iPhone: Share, then <em>Add to Home Screen</em>. On Android: the browser menu, then <em>Install app</em>.
              </span>
            )}
            {mode === "prompt" ? (
              <button type="button" className="wel-install" onClick={() => void promptInstall()}>
                Install August
              </button>
            ) : null}
          </div>
        ) : null}

        <button type="button" className="wel-go" onClick={close} autoFocus>
          Let&apos;s go
        </button>
        <p className="wel-fine">Delayed market data. Ideas to learn from, not financial advice.</p>
      </div>
    </div>
  );
}

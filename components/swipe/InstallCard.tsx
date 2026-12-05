"use client";

// ADD TO HOME SCREEN (REVIVAL P16) — August opens like an app once it's on the
// home screen: full screen, no browser bars, its own icon. Android and desktop
// Chrome offer a one-tap install; iPhone needs Share, then Add to Home Screen.
// Hidden once installed, or after the reader closes it.

import { useEffect, useState } from "react";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const HIDE_KEY = "august.install.hide";

// the browser can fire this before the card mounts, so catch it at load
let held: PromptEvent | null = null;
const subs = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    held = e as PromptEvent;
    subs.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    held = null;
    subs.forEach((f) => f());
  });
}

export function standalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

/** P21 — the welcome sheet shares the held install prompt */
export function canInstall(): boolean {
  return held !== null;
}
export async function promptInstall(): Promise<boolean> {
  if (!held) return false;
  const e = held;
  held = null;
  subs.forEach((f) => f());
  await e.prompt();
  const r = await e.userChoice.catch(() => null);
  return r?.outcome === "accepted";
}
export function onInstallChange(f: () => void): () => void {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export default function InstallCard() {
  const [mode, setMode] = useState<"none" | "prompt" | "ios" | "menu">("none");

  useEffect(() => {
    const pick = () => {
      try {
        if (window.localStorage.getItem(HIDE_KEY) === "1") return setMode("none");
      } catch {
        /* no storage */
      }
      if (standalone()) return setMode("none");
      if (held) return setMode("prompt");
      if (isIos()) return setMode("ios");
      // a phone browser without the install event: point at its menu
      setMode(window.matchMedia?.("(pointer: coarse)").matches ? "menu" : "none");
    };
    pick();
    subs.add(pick);
    return () => {
      subs.delete(pick);
    };
  }, []);

  if (mode === "none") return null;

  const hide = () => {
    try {
      window.localStorage.setItem(HIDE_KEY, "1");
    } catch {
      /* no storage */
    }
    setMode("none");
  };

  const install = async () => {
    if (!held) return;
    const e = held;
    held = null;
    await e.prompt();
    await e.userChoice.catch(() => null);
    setMode(standalone() ? "none" : "menu");
  };

  return (
    <aside className="ins" aria-label="Get the August app">
      <img className="ins-icon" src="/icon-192" alt="" width={44} height={44} />
      <div className="ins-text">
        <b>Get August on your home screen</b>
        {mode === "prompt" ? (
          <span>Opens full screen like an app, one tap away.</span>
        ) : mode === "ios" ? (
          <span>
            Tap <ShareGlyph /> Share, then <em>Add to Home Screen</em>.
          </span>
        ) : (
          <span>
            Open your browser menu and tap <em>Install app</em> or <em>Add to Home screen</em>.
          </span>
        )}
      </div>
      {mode === "prompt" ? (
        <button type="button" className="ins-go" onClick={install}>
          Install
        </button>
      ) : null}
      <button type="button" className="ins-x" onClick={hide} aria-label="Hide this">
        ✕
      </button>
    </aside>
  );
}

export function ShareGlyph() {
  return (
    <svg className="ins-share" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

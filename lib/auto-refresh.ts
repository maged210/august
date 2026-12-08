"use client";

// REVIVAL P23 — FLOW REFRESHES ITSELF. Maged asked for the Flow page to update
// on its own instead of a reload tap. The free option data only changes while
// the market trades, so the rule is: every 5 minutes while the market is open
// (9:25 am to 4:20 pm New York time on a trading day), every 15 minutes in the
// morning run-up from 7 am, hourly otherwise, and at once whenever the app
// comes back to the screen after that gap, on a new New York day, or when the
// market has opened since the last read. Nothing polls while the page is hidden.

import { useEffect, useRef } from "react";
import { etParts, isTradingDay } from "./brief";

const MIN = 60_000;
const OPEN = 9 * 60 + 30;

/** PURE. How long a read stays fresh at this instant. */
export function refreshGapMs(now: number): number {
  const t = etParts(now);
  const mins = t.h * 60 + t.mi;
  if (!isTradingDay(t)) return 60 * MIN;
  if (mins >= OPEN - 5 && mins < 16 * 60 + 20) return 5 * MIN;
  if (mins >= 7 * 60 && mins < OPEN - 5) return 15 * MIN;
  return 60 * MIN;
}

/** PURE. Should a read taken at `lastAt` be taken again at `now`? */
export function needsRefresh(lastAt: number | null, now: number): boolean {
  if (lastAt == null || !(lastAt > 0)) return true;
  if (now - lastAt >= refreshGapMs(now)) return true;
  const a = etParts(lastAt);
  const b = etParts(now);
  if (a.date !== b.date) return true;
  // the opening bell rang since the last read
  if (isTradingDay(b) && a.h * 60 + a.mi < OPEN && b.h * 60 + b.mi >= OPEN) return true;
  return false;
}

/** PURE. The line under a self-refreshing card: when it last checked and how. */
export function refreshLine(lastAt: number, now: number): string {
  const at = new Date(lastAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const gap = refreshGapMs(now) / MIN;
  return `Updated ${at} New York time. Refreshes by itself every ${gap === 60 ? "hour" : `${gap} minutes`}${gap === 5 ? " while the market is open" : ""}.`;
}

/** Calls `load` again whenever needsRefresh says so: checked once a minute
 *  while the page is visible, and at once when it comes back on screen. */
export function useAutoRefresh(load: () => unknown, lastAt: number | null, active = true): void {
  const last = useRef(lastAt);
  last.current = lastAt;
  const busy = useRef(false);
  const fn = useRef(load);
  fn.current = load;

  useEffect(() => {
    if (!active) return;
    const check = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (busy.current || last.current == null) return;
      if (!needsRefresh(last.current, Date.now())) return;
      busy.current = true;
      Promise.resolve(fn.current()).finally(() => {
        busy.current = false;
      });
    };
    const timer = window.setInterval(check, MIN);
    const onShow = () => check();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    window.addEventListener("pageshow", onShow);
    check();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
      window.removeEventListener("pageshow", onShow);
    };
  }, [active]);
}

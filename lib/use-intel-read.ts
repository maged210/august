"use client";

// One polled public read in lib/wire's vocabulary (revival/p3-options) — the
// options-ideas card and the flow table use it. The LATEST read decides the
// state: a failed poll after a good one renders UNAVAILABLE with its cause
// (DESIGN_LAWS L11), because a chain or a screener quietly held from an older
// read would be shown at an age nobody printed. Polling pauses while the tab
// is hidden (L9's pause-on-blur, applied to the network).

import { useEffect, useState } from "react";
import { readWire, type SourceFailure } from "@/lib/wire";

export type IntelRead<T> =
  | { state: "pending" }
  | { state: "unavailable"; reason: string }
  | { state: "ok"; rows: T[]; failed: SourceFailure[]; body: Record<string, unknown> };

const FETCH_TIMEOUT_MS = 20_000;

export function useIntelRead<T>(endpoint: string, key: string, pollMs: number): IntelRead<T> {
  const [read, setRead] = useState<IntelRead<T>>({ state: "pending" });

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    let lastRun = Date.now();
    const run = async () => {
      lastRun = Date.now();
      let res: Response | null = null;
      let body: unknown = null;
      try {
        res = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        body = await res.json().catch(() => null);
      } catch {
        res = null;
      }
      if (!alive) return;
      const w = readWire<T>(res, body, key);
      setRead(
        w.state === "ok"
          ? { state: "ok", rows: w.rows, failed: w.failed, body: (body ?? {}) as Record<string, unknown> }
          : { state: "unavailable", reason: w.reason },
      );
      schedule();
    };
    const schedule = () => {
      if (!alive) return;
      timer = setTimeout(() => {
        if (typeof document !== "undefined" && document.hidden) schedule();
        else void run();
      }, pollMs);
    };

    // REVIVAL P23: coming back to the app after a poll's worth of time
    // reads again at once instead of waiting out the rest of the timer
    const onShow = () => {
      if (!alive || document.hidden || Date.now() - lastRun < pollMs) return;
      if (timer) clearTimeout(timer);
      void run();
    };
    void run();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [endpoint, key, pollMs]);

  return read;
}

/** "14:05 ET" — every desk time is New York's */
export function fmtEtClock(ms: number): string {
  return (
    new Date(ms).toLocaleTimeString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }) + " ET"
  );
}

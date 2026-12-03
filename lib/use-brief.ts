"use client";

// THE DAILY BRIEF (REVIVAL P15) — one shared read of /api/intel/brief for the
// tape, the brief bar and the brief sheet: a single request every 60 seconds
// while anything shows it, paused while the tab is hidden.

import { useEffect, useState } from "react";
import type { Brief } from "@/lib/brief-server";

export type BriefRead = { state: "pending" } | { state: "unavailable"; reason: string } | { state: "ok"; brief: Brief; at: number };

let current: BriefRead = { state: "pending" };
const subs = new Set<(r: BriefRead) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight = false;
const POLL_MS = 60_000;

async function load() {
  if (inflight) return;
  inflight = true;
  try {
    const res = await fetch("/api/intel/brief", { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const body = (await res.json().catch(() => null)) as Brief | null;
    if (res.ok && body && body.ok) current = { state: "ok", brief: body, at: Date.now() };
    else if (current.state !== "ok") current = { state: "unavailable", reason: res.status === 429 ? "Too many reads; trying again shortly" : "The market brief couldn't be read" };
  } catch {
    if (current.state !== "ok") current = { state: "unavailable", reason: "The market brief couldn't be read" };
  } finally {
    inflight = false;
  }
  subs.forEach((f) => f(current));
  schedule();
}

function schedule() {
  if (timer) clearTimeout(timer);
  if (!subs.size) return;
  timer = setTimeout(() => {
    if (typeof document !== "undefined" && document.hidden) schedule();
    else void load();
  }, POLL_MS);
}

export function useBrief(): BriefRead {
  const [r, setR] = useState<BriefRead>(current);
  useEffect(() => {
    subs.add(setR);
    if (current.state === "pending" || (current.state === "ok" && Date.now() - current.at > POLL_MS)) void load();
    else {
      setR(current);
      if (!timer) schedule();
    }
    return () => {
      subs.delete(setR);
      if (!subs.size && timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, []);
  return r;
}

/** Signed percent, one decimal, with a real minus sign. */
export function signedPct(n: number, dp = 1): string {
  return `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(dp)}%`;
}

/** A price in plain dollars-style figures (no currency sign). */
export function fig(n: number): string {
  if (n >= 10_000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (n >= 100) return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 });
}

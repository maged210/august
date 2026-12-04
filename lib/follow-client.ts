"use client";
// REVIVAL P10 — the one follow call, shared by the ticker page's Follow button
// and the swipe deck's ✓. Following needs this device's push permission, so a
// follow asks for it first; the follow still saves when push can't be turned
// on, and the note says why. On a read-only preview the server refuses writes
// and the caller is told so before any request.

import { enablePush } from "@/lib/push-client";

export type FollowResult = { ok: boolean; following: boolean; note: string | null };

export const PREVIEW_NOTE = "Alerts turn on in the live app. This preview is read-only.";
export const FOLLOW_ON_NOTE = "It's on your Radar. You'll get an alert when it has earnings soon, unusual options or a big move.";

export async function readFollows(): Promise<{ tickers: string[]; writable: boolean } | null> {
  try {
    const r = await fetch("/api/follows", { cache: "no-store" });
    const b = (await r.json()) as { tickers?: string[]; writable?: boolean };
    return { tickers: Array.isArray(b.tickers) ? b.tickers : [], writable: b.writable !== false };
  } catch {
    return null;
  }
}

export async function setFollow(ticker: string, on: boolean): Promise<FollowResult> {
  let pushNote: string | null = null;
  if (on) {
    const push = await enablePush().catch(() => ({ ok: false as const, reason: "error" as const }));
    if (!push.ok) {
      pushNote =
        push.reason === "ios-install"
          ? "On iPhone, add August to your Home Screen first, then alerts can reach you."
          : push.reason === "denied"
            ? "Notifications are blocked for this site, so alerts can't show."
            : "Alerts can't reach this browser yet.";
    }
  }
  try {
    const r = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticker, on }),
    });
    const b = (await r.json().catch(() => ({}))) as { ok?: boolean; tickers?: string[]; error?: string };
    if (!r.ok || !b.ok) return { ok: false, following: !on, note: b.error ?? "Couldn't save that just now." };
    const following = (b.tickers ?? []).includes(ticker);
    return { ok: true, following, note: following ? pushNote ?? FOLLOW_ON_NOTE : null };
  } catch {
    return { ok: false, following: !on, note: "Couldn't save that just now." };
  }
}

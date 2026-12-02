"use client";

// REVIVAL P9 — follow a ticker for unusual-activity alerts. Following needs
// this device's push permission (lib/push-client), so the first tap asks the
// browser for it. On a read-only preview the button says so instead.

import { useEffect, useState } from "react";
import TierTag from "@/components/flow/TierTag";
import { enablePush } from "@/lib/push-client";

type State = { loading: boolean; following: boolean; writable: boolean; note: string | null };

export default function FollowButton({ ticker }: { ticker: string }) {
  const [s, setS] = useState<State>({ loading: true, following: false, writable: true, note: null });

  useEffect(() => {
    let live = true;
    fetch("/api/follows", { cache: "no-store" })
      .then((r) => r.json())
      .then((b: { tickers?: string[]; writable?: boolean }) => {
        if (!live) return;
        setS({ loading: false, following: (b.tickers ?? []).includes(ticker), writable: b.writable !== false, note: null });
      })
      .catch(() => live && setS((p) => ({ ...p, loading: false })));
    return () => {
      live = false;
    };
  }, [ticker]);

  async function toggle() {
    if (!s.writable) {
      setS((p) => ({ ...p, note: "Alerts turn on in the live app. This preview is read-only." }));
      return;
    }
    const on = !s.following;
    setS((p) => ({ ...p, loading: true, note: null }));
    // the alert reaches this device only through a push subscription; the
    // follow still saves when push can't be turned on, and the note says why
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
      if (!r.ok || !b.ok) {
        setS((p) => ({ ...p, loading: false, note: b.error ?? "Couldn't save that just now." }));
        return;
      }
      const following = (b.tickers ?? []).includes(ticker);
      setS({
        loading: false,
        following,
        writable: true,
        note: following ? pushNote ?? "You'll get one alert a day, near the close, when it shows unusual options." : null,
      });
    } catch {
      setS((p) => ({ ...p, loading: false, note: "Couldn't save that just now." }));
    }
  }

  return (
    <div className="fb-wrap">
      <button type="button" className={`fb-btn${s.following ? " on" : ""}`} onClick={toggle} disabled={s.loading} aria-pressed={s.following}>
        {s.following ? "Following" : `Follow ${ticker}`}
      </button>
      <TierTag tier="premium" />
      {s.note ? <p className="fb-note">{s.note}</p> : null}
    </div>
  );
}

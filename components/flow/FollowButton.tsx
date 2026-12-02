"use client";

// REVIVAL P9 — follow a ticker for unusual-activity alerts. Following needs
// this device's push permission (lib/push-client), so the first tap asks the
// browser for it. On a read-only preview the button says so instead.

import { useEffect, useState } from "react";
import TierTag from "@/components/flow/TierTag";
import { PREVIEW_NOTE, readFollows, setFollow } from "@/lib/follow-client";

type State = { loading: boolean; following: boolean; writable: boolean; note: string | null };

export default function FollowButton({ ticker }: { ticker: string }) {
  const [s, setS] = useState<State>({ loading: true, following: false, writable: true, note: null });

  useEffect(() => {
    let live = true;
    readFollows().then((b) => {
      if (!live) return;
      if (!b) return setS((p) => ({ ...p, loading: false }));
      setS({ loading: false, following: b.tickers.includes(ticker), writable: b.writable, note: null });
    });
    return () => {
      live = false;
    };
  }, [ticker]);

  async function toggle() {
    if (!s.writable) {
      setS((p) => ({ ...p, note: PREVIEW_NOTE }));
      return;
    }
    const on = !s.following;
    setS((p) => ({ ...p, loading: true, note: null }));
    const r = await setFollow(ticker, on);
    setS({ loading: false, following: r.ok ? r.following : s.following, writable: true, note: r.note });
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

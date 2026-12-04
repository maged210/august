"use client";

// REVIVAL P18 — ALERTS on the Me tab. Shows whether this device can get
// Follow alerts, turns them on with one tap, and sends a test alert so you
// can see one arrive. Plain words only; every state says what to do next.

import { useCallback, useEffect, useState } from "react";
import { enablePush, getPushState, sendTestPush, type PushState } from "@/lib/push-client";
import { PREVIEW_NOTE } from "@/lib/follow-client";

const STATE_LINE: Record<PushState, string> = {
  on: "On for this device. Followed tickers send one alert a day, near the close, when they show unusual options.",
  off: "Off on this device. Turn them on to hear about the tickers you follow.",
  denied: "Blocked. Allow notifications for August in this browser's site settings, then come back.",
  "ios-install": "On iPhone, add August to your Home Screen and open it from there. Then turn alerts on.",
  unsupported: "This browser can't show alerts. Try Chrome, or August on your Home Screen.",
};

export default function AlertsBox({ active, writable }: { active: boolean; writable: boolean | null }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = useCallback(() => void getPushState().then(setState), []);
  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  const turnOn = async () => {
    setBusy(true);
    setNote(null);
    const r = await enablePush().catch(() => ({ ok: false as const, reason: "error" as const }));
    setBusy(false);
    refresh();
    if (r.ok) setNote({ ok: true, text: "Alerts are on. Send a test to see one." });
    else if (r.reason === "denied") setNote({ ok: false, text: "Notifications were blocked, so alerts can't show." });
    else if (r.reason !== "ios-install" && r.reason !== "unsupported")
      setNote({ ok: false, text: "Couldn't turn alerts on just now." });
  };

  const test = async () => {
    setBusy(true);
    setNote(null);
    const r = await sendTestPush();
    setBusy(false);
    setNote({ ok: r.ok, text: r.note });
    if (!r.ok) refresh();
  };

  const preview = writable === false;

  return (
    <section className="me-box me-alerts" aria-live="polite">
      <h2>Alerts</h2>
      {state === null ? (
        <p className="me-note">Checking this device</p>
      ) : (
        <>
          <p className={`me-alert-state me-alert-${state}`}>
            <span className="me-alert-dot" aria-hidden />
            {STATE_LINE[state]}
          </p>
          {preview ? <p className="me-note">{PREVIEW_NOTE}</p> : null}
          {state === "off" ? (
            <button type="button" className="me-btn me-btn-main" onClick={turnOn} disabled={busy || preview}>
              {busy ? "Turning on…" : "Turn on alerts"}
            </button>
          ) : null}
          {state === "on" ? (
            <button type="button" className="me-btn" onClick={test} disabled={busy || preview}>
              {busy ? "Sending…" : "Send a test alert"}
            </button>
          ) : null}
          {note ? <p className={`me-alert-note ${note.ok ? "is-ok" : "is-bad"}`}>{note.text}</p> : null}
        </>
      )}
    </section>
  );
}

"use client";

// REVIVAL P22 — TESTER FEEDBACK on Today. "Would you pay for August?" Tick the
// extras worth paying for, pick a rough monthly price, add a line if you like.
// One answer per device, changeable. On the read-only preview the answer stays
// on this device (said on the card).

import { useEffect, useState } from "react";
import { FEEDBACK_FEATURES, FEEDBACK_PRICES, NOTE_MAX, type FeatureId, type FeedbackAnswer, type PriceId } from "@/lib/feedback";

const LOCAL_KEY = "august.feedback.v1";

function readLocal(): FeedbackAnswer | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as FeedbackAnswer) : null;
  } catch {
    return null;
  }
}

function writeLocal(a: FeedbackAnswer) {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(a));
  } catch {
    /* no storage */
  }
}

export default function FeedbackCard() {
  const [features, setFeatures] = useState<FeatureId[]>([]);
  const [price, setPrice] = useState<PriceId | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<FeedbackAnswer | null>(null);
  const [editing, setEditing] = useState(true);
  const [writable, setWritable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const load = (a: FeedbackAnswer) => {
      setFeatures(a.features);
      setPrice(a.price);
      setNote(a.note);
      setDone(a);
      setEditing(false);
    };
    const local = readLocal();
    if (local) load(local);
    let live = true;
    fetch("/api/feedback")
      .then((r) => r.json())
      .then((b: { ok?: boolean; writable?: boolean; mine?: FeedbackAnswer | null }) => {
        if (!live || !b?.ok) return;
        setWritable(b.writable === true);
        if (b.mine && (!local || b.mine.at >= local.at)) load(b.mine);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const toggle = (id: FeatureId) => setFeatures((fs) => (fs.includes(id) ? fs.filter((f) => f !== id) : [...fs, id]));

  async function send() {
    if (!price) {
      setErr("Pick a price first.");
      return;
    }
    setBusy(true);
    setErr(null);
    const answer: FeedbackAnswer = { features, price, note: note.trim().slice(0, NOTE_MAX), at: Date.now() };
    try {
      const r = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ features, price, note: answer.note }),
      });
      const b = (await r.json().catch(() => ({}))) as { ok?: boolean; mine?: FeedbackAnswer; error?: string };
      if (b.ok && b.mine) {
        writeLocal(b.mine);
        setDone(b.mine);
        setEditing(false);
      } else if (r.status === 503) {
        // read-only preview: keep it on this device
        setWritable(false);
        writeLocal(answer);
        setDone(answer);
        setEditing(false);
      } else {
        setErr(b.error === "Pick a price first." ? b.error : "Couldn't send that just now. Try again in a moment.");
      }
    } catch {
      setErr("Couldn't send that just now. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  const priceLabel = (id: PriceId) => FEEDBACK_PRICES.find((p) => p.id === id)?.label ?? "";

  return (
    <section className="fb" id="feedback" aria-label="Would you pay for August?">
      <header className="fb-head">
        <span className="fb-kicker">Quick question</span>
        <h2 className="fb-title">Would you pay for August?</h2>
        <p className="fb-sub">August stays free. We&apos;re thinking about a paid plan with extras. Tell us which are worth it.</p>
      </header>

      {done && !editing ? (
        <div className="fb-thanks">
          <p className="fb-thanks-big">Thanks, that helps a lot.</p>
          <p className="fb-thanks-line">
            {done.features.length ? `You'd pay for ${done.features.length} extra${done.features.length === 1 ? "" : "s"}` : "No extras picked"}, at{" "}
            <b>{priceLabel(done.price).toLowerCase()}</b>.
          </p>
          {writable === false ? <p className="fb-fine">This is a preview, so your answer stays on this device.</p> : null}
          <button type="button" className="fb-edit" onClick={() => setEditing(true)}>
            Change my answer
          </button>
        </div>
      ) : (
        <>
          <fieldset className="fb-group">
            <legend>Which would you pay for? Tick any.</legend>
            <ul className="fb-list">
              {FEEDBACK_FEATURES.map((f) => {
                const on = features.includes(f.id);
                return (
                  <li key={f.id}>
                    <button type="button" className={`fb-opt${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggle(f.id)}>
                      <span className="fb-box" aria-hidden>
                        {on ? "✓" : ""}
                      </span>
                      {f.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </fieldset>

          <fieldset className="fb-group">
            <legend>What would you pay?</legend>
            <div className="fb-prices" role="radiogroup" aria-label="Price">
              {FEEDBACK_PRICES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={price === p.id}
                  className={`fb-price${price === p.id ? " is-on" : ""}`}
                  onClick={() => {
                    setPrice(p.id);
                    setErr(null);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </fieldset>

          <label className="fb-note">
            <span>Anything that would make it a must-have? (optional)</span>
            <textarea value={note} maxLength={NOTE_MAX} rows={2} onChange={(e) => setNote(e.target.value)} placeholder="One line is plenty" />
          </label>

          {err ? <p className="fb-err">{err}</p> : null}
          <button type="button" className="fb-send" disabled={busy} onClick={() => void send()}>
            {busy ? "Sending" : done ? "Update my answer" : "Send my answer"}
          </button>
          <p className="fb-fine">Anonymous. One answer per phone, and you can change it later.</p>
        </>
      )}
    </section>
  );
}

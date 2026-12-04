"use client";

// REVIVAL P19 — WATCHLIST RADAR on the Me tab. The tickers you follow plus
// your watchlist, read live: earnings in the next few days with the move the
// options price in, unusual options, a big move, a new 1-month high or low.
// Followed tickers also alert you (the radar cron, a few times a trading day).
// The read works on the read-only preview; following needs the live app.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWatchlist } from "@/lib/watch-client";
import { PREVIEW_NOTE, setFollow } from "@/lib/follow-client";
import type { RadarRow, RadarKind } from "@/lib/radar";

const MAX_FOLLOWS = 10;
/** shown until the person has tickers of their own */
const STARTER = ["NVDA", "AAPL", "TSLA", "AMZN", "META", "MSFT"];

const TAG: Record<RadarKind, string> = {
  earnings: "Earnings",
  options: "Options",
  move: "Big move",
  high: "New high",
  low: "New low",
};

type Props = {
  active: boolean;
  follows: string[] | null;
  writable: boolean | null;
  onFollows: (list: string[]) => void;
};

export default function RadarBox({ active, follows, writable, onFollows }: Props) {
  const { list: watch, ready } = useWatchlist();
  const [rows, setRows] = useState<RadarRow[] | null>(null);
  const [asOf, setAsOf] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const mine = useMemo(() => {
    const all = [...(follows ?? []), ...watch];
    return [...new Set(all.map((s) => s.toUpperCase()).filter((s) => /^[A-Z]{1,5}$/.test(s)))].slice(0, 12);
  }, [follows, watch]);
  const starter = mine.length === 0;
  const symbols = starter ? STARTER : mine;
  const key = symbols.join(",");

  const load = useCallback(async () => {
    if (!key) {
      setRows([]);
      return;
    }
    setFailed(false);
    try {
      const r = await fetch(`/api/radar?symbols=${encodeURIComponent(key)}`, { cache: "no-store" });
      const b = (await r.json()) as { ok?: boolean; rows?: RadarRow[]; asOf?: number };
      if (!r.ok || !b.ok || !Array.isArray(b.rows)) throw new Error("bad");
      setRows(b.rows);
      setAsOf(b.asOf ?? Date.now());
    } catch {
      setFailed(true);
    }
  }, [key]);

  useEffect(() => {
    if (!active || follows === null || !ready) return;
    void load();
  }, [active, follows, ready, load]);

  const followed = new Set(follows ?? []);
  const toAdd = mine.filter((s) => !followed.has(s)).slice(0, Math.max(0, MAX_FOLLOWS - followed.size));
  const preview = writable === false;

  const addAll = async () => {
    if (preview) return setNote({ ok: false, text: PREVIEW_NOTE });
    setBusy(true);
    setNote(null);
    let list = [...(follows ?? [])];
    let last: string | null = null;
    let fails = 0;
    for (const s of toAdd) {
      const r = await setFollow(s, true);
      if (r.ok && r.following) {
        list = [...new Set([...list, s])];
        last = r.note;
      } else fails += 1;
    }
    setBusy(false);
    onFollows(list);
    if (fails && !last) setNote({ ok: false, text: "Couldn't add them just now. Try again in a minute." });
    else setNote({ ok: true, text: last ?? "They're on your Radar." });
  };

  const live = (rows ?? []).filter((r) => r.ok && r.signals.length) as Extract<RadarRow, { ok: true }>[];
  const quiet = (rows ?? []).filter((r) => r.ok && !r.signals.length).map((r) => r.symbol);
  const unread = (rows ?? []).filter((r) => !r.ok).map((r) => r.symbol);

  return (
    <section className="me-box radar" aria-live="polite">
      <div className="radar-head">
        <h2>
          <span className="radar-ping" aria-hidden />
          Radar
        </h2>
        {asOf ? (
          <button type="button" className="radar-refresh" onClick={() => void load()} aria-label="Check again">
            ↻
          </button>
        ) : null}
      </div>
      <p className="radar-lede">
        Earnings coming up, unusual options and big moves on the tickers you care about. Followed tickers send you an alert.
      </p>

      {follows && follows.length ? (
        <ul className="me-chips radar-chips">
          {follows.map((t) => (
            <li key={t}>
              <a href={`/t/${encodeURIComponent(t)}`}>
                <span className="radar-on" aria-hidden />
                {t}
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      {toAdd.length ? (
        <button type="button" className="me-btn me-btn-main" disabled={busy} onClick={addAll}>
          {busy ? "Adding" : followed.size ? `Add ${toAdd.length} more from my watchlist` : "Put my watchlist on Radar"}
        </button>
      ) : null}
      {preview && toAdd.length ? <p className="me-note">{PREVIEW_NOTE}</p> : null}
      {note ? <p className={`me-alert-note ${note.ok ? "is-ok" : "is-bad"}`}>{note.text}</p> : null}

      {starter ? (
        <p className="radar-starter">Showing popular tickers. Star a ticker or add it to your watchlist above to make this yours.</p>
      ) : null}
      {rows === null && !failed ? (
        <p className="me-note">Scanning {symbols.length} tickers</p>
      ) : failed ? (
        <p className="me-note">Couldn't scan just now. Tap ↻ to try again.</p>
      ) : (
        <>
          {live.length ? (
            <ul className="radar-list">
              {live.map((r) => (
                <li key={r.symbol}>
                  <a href={`/t/${encodeURIComponent(r.symbol)}`} className="radar-row">
                    <div className="radar-sym">
                      <b>{r.symbol}</b>
                      {r.chgPct != null ? (
                        <span className={r.chgPct >= 0 ? "radar-up" : "radar-down"}>
                          {r.chgPct >= 0 ? "+" : ""}
                          {r.chgPct.toFixed(2)}%
                        </span>
                      ) : null}
                    </div>
                    {r.signals.map((s) => (
                      <p key={s.kind} className="radar-sig">
                        <span className={`radar-tag radar-tag-${s.kind}`}>{TAG[s.kind]}</span>
                        {s.body}
                      </p>
                    ))}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="me-note">Nothing stands out right now. That&apos;s fine: no news is often good news.</p>
          )}
          {quiet.length ? <p className="radar-quiet">Quiet: {quiet.join(", ")}</p> : null}
          {unread.length ? <p className="radar-quiet">Couldn&apos;t read: {unread.join(", ")}</p> : null}
        </>
      )}
      <p className="radar-foot">Delayed data. Alerts check a few times each trading day.</p>
    </section>
  );
}

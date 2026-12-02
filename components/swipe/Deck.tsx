"use client";

// REVIVAL P10 — THE DECK. One open trade idea per card, full plans first.
// Swipe left or ✕ to skip, swipe right or ★ to save it on this device, ✓ to
// follow the ticker for alerts. The ring is reward vs risk from the idea's
// own levels (lib/deck), never a probability.

import { useEffect, useRef, useState } from "react";
import type { PublicIdea } from "@/lib/ideas";
import { readWire } from "@/lib/wire";
import { cell } from "@/lib/idea-glance";
import { addSaved, deckOf, parseSaved, ringShare, rrLabel, SAVED_KEY, type DeckCard } from "@/lib/deck";
import type { Setup } from "@/lib/setups";
import { PREVIEW_NOTE, readFollows, setFollow } from "@/lib/follow-client";

type Load = { state: "loading" } | { state: "down"; reason: string } | { state: "ok"; cards: DeckCard[] };

const FLING = 90; // px of drag that counts as a swipe

export default function Deck({ onFlow }: { onFlow: () => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [at, setAt] = useState(0);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<"left" | "right" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [writable, setWritable] = useState(true);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    const get = <T,>(url: string, key: string) =>
      fetch(url, { cache: "no-store" }).then(
        (res) => res.json().then((b: unknown) => readWire<T>(res, b, key), () => readWire<T>(res, null, key)),
        () => readWire<T>(null, null, key),
      );
    const pull = () =>
      Promise.all([get<PublicIdea>("/api/ideas", "ideas"), get<Setup>("/api/setups", "rows")]).then(([ideas, setups]) => {
        if (!live) return;
        // either half is enough for a deck; both down is the one honest failure
        if (ideas.state !== "ok" && setups.state !== "ok") {
          setLoad((p) => (p.state === "ok" ? p : { state: "down", reason: ideas.reason }));
          return;
        }
        setLoad({
          state: "ok",
          cards: deckOf(ideas.state === "ok" ? ideas.rows : [], setups.state === "ok" ? setups.rows : []),
        });
      });
    pull();
    readFollows().then((f) => live && f && setWritable(f.writable));
    return () => {
      live = false;
    };
  }, []);

  const say = (text: string) => {
    setToast(text);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  };

  const cards = load.state === "ok" ? load.cards : [];
  const card = cards[at] ?? null;

  const next = (dir: "left" | "right") => {
    setLeaving(dir);
    window.setTimeout(() => {
      setLeaving(null);
      setDx(0);
      setAt((i) => i + 1);
    }, 220);
  };

  const skip = () => card && next("left");

  const save = () => {
    if (!card) return;
    try {
      const list = parseSaved(localStorage.getItem(SAVED_KEY));
      localStorage.setItem(SAVED_KEY, JSON.stringify(addSaved(list, { id: card.id, sym: card.glance.sym, side: card.glance.side, at: Date.now() })));
      say(`Saved ${card.glance.sym}. Find it under Me.`);
    } catch {
      say("This browser won't let August save here.");
    }
    next("right");
  };

  const follow = async () => {
    if (!card) return;
    if (!writable) {
      say(PREVIEW_NOTE);
      return;
    }
    const sym = card.glance.sym;
    const r = await setFollow(sym, true);
    say(r.ok ? `Following ${sym}. ${r.note ?? ""}`.trim() : r.note ?? "Couldn't follow just now.");
    if (r.ok) next("right");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (document.querySelector(".swh")?.getAttribute("data-tab") !== "today") return;
      if (e.key === "ArrowLeft") skip();
      if (e.key === "ArrowRight") save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("a,button")) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    setDx(e.clientX - start.current.x);
  };
  const onUp = (e: React.PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    start.current = null;
    if (dx <= -FLING) skip();
    else if (dx >= FLING) save();
    else setDx(0);
  };

  const left = Math.max(0, cards.length - at);

  return (
    <div className="dk">
      <header className="dk-top">
        <span className="swh-logo">august</span>
        {load.state === "ok" && cards.length ? (
          <span className="dk-count">{card ? `${at + 1} of ${cards.length}` : "All done"}</span>
        ) : null}
      </header>

      <div className="dk-stage">
        {load.state === "loading" ? (
          <div className="dk-card dk-empty" aria-busy="true">
            <p className="dk-empty-big">Loading today&apos;s trades</p>
          </div>
        ) : load.state === "down" ? (
          <div className="dk-card dk-empty" role="status">
            <p className="dk-empty-big">Trades didn&apos;t load</p>
            <p className="dk-empty-small">{load.reason}</p>
            <button type="button" className="dk-pill" onClick={onFlow}>
              See options flow
            </button>
          </div>
        ) : !card ? (
          <div className="dk-card dk-empty">
            <p className="dk-empty-big">{cards.length ? "You're through today's trades" : "No open trades right now"}</p>
            <div className="dk-empty-row">
              {cards.length ? (
                <button type="button" className="dk-pill" onClick={() => setAt(0)}>
                  Start over
                </button>
              ) : null}
              <button type="button" className="dk-pill dk-pill-on" onClick={onFlow}>
                See options flow
              </button>
            </div>
          </div>
        ) : (
          <>
            {left > 2 ? <div className="dk-card dk-back2" aria-hidden /> : null}
            {left > 1 ? <div className="dk-card dk-back1" aria-hidden /> : null}
            <TradeCard
              key={card.id}
              card={card}
              style={{
                transform: leaving
                  ? `translateX(${leaving === "left" ? -140 : 140}%) rotate(${leaving === "left" ? -14 : 14}deg)`
                  : `translateX(${dx}px) rotate(${dx / 22}deg)`,
                transition: leaving || dx === 0 ? "transform .22s ease" : "none",
              }}
              hint={dx <= -40 ? "skip" : dx >= 40 ? "save" : null}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            />
          </>
        )}
      </div>

      <div className="dk-acts" aria-label="Card actions">
        <button type="button" className="dk-act dk-no" onClick={skip} disabled={!card} aria-label="Skip">
          ✕
        </button>
        <button type="button" className="dk-act dk-yes" onClick={follow} disabled={!card} aria-label={card ? `Follow ${card.glance.sym} for alerts` : "Follow"}>
          ✓
        </button>
        <button type="button" className="dk-act dk-save" onClick={save} disabled={!card} aria-label="Save">
          ★
        </button>
      </div>
      <p className="dk-legend" aria-hidden>
        <span>Skip</span>
        <span>Follow</span>
        <span>Save</span>
      </p>

      <div className={`dk-toast${toast ? " on" : ""}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  );
}

function TradeCard({
  card,
  style,
  hint,
  ...pointer
}: {
  card: DeckCard;
  style: React.CSSProperties;
  hint: "skip" | "save" | null;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
}) {
  const g = card.glance;
  const side = g.side === "LONG" ? "▲ Long" : g.side === "SHORT" ? "▼ Short" : "Watch";
  const share = ringShare(card.rr);
  return (
    <article className={`dk-card dk-front dk-${g.side.toLowerCase()}`} style={style} {...pointer}>
      {hint ? <span className={`dk-hint dk-hint-${hint}`}>{hint === "skip" ? "Skip" : "Save"}</span> : null}
      <a className="dk-sym" href={`/t/${encodeURIComponent(g.sym)}`}>
        {g.sym}
      </a>
      <span className="dk-tags">
        <span className={`dk-side dk-side-${g.side.toLowerCase()}`}>{side}</span>
        <span
          className={`dk-kind dk-kind-${card.kind}`}
          title={
            card.kind === "sample"
              ? "Made up to show the layout. Not a real call."
              : card.kind === "screen"
                ? "Calculated by August's daily breakout and breakdown screen"
                : "A call from August's desk"
          }
        >
          {card.kind === "sample" ? "Sample" : card.kind === "screen" ? "Today's screen" : `Call · ${ageOf(card.createdAt)}`}
        </span>
      </span>

      <div className="dk-ring" style={{ ["--share" as string]: `${Math.round(share * 100)}%` }} aria-label={card.rr != null ? `Reward is ${rrLabel(card.rr)} the risk` : "No full plan yet"}>
        <b>
          {card.rr != null ? rrLabel(card.rr) : g.side === "WATCH" ? "Watch" : "—"}
          <small>{card.rr != null ? "reward vs risk" : "no full plan"}</small>
        </b>
      </div>

      {g.side !== "WATCH" ? (
        <dl className="dk-lv">
          <div>
            <dt>Entry</dt>
            <dd>{g.entry ? cell(g.entry.level) : "—"}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd className="dk-up">{cell(g.target)}</dd>
          </div>
          <div>
            <dt>Stop</dt>
            <dd className="dk-down">{cell(g.stop)}</dd>
          </div>
        </dl>
      ) : null}

      <p className="dk-line">{g.line}</p>
      {card.kind === "screen" ? (
        <p className="dk-rule">Levels worked out by a fixed rule, not a call. Not a recommendation.</p>
      ) : null}
      <a className="dk-more" href={card.href}>
        {card.kind === "call" ? "Why this trade" : "See the chart"}
      </a>
    </article>
  );
}

/** "today", "yesterday", "3 days ago" */
function ageOf(ms: number): string {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

"use client";

// REVIVAL P10 — THE DECK. One open trade idea per card, full plans first.
// Swipe left or ✕ to skip, swipe right or ★ to save it on this device, ✓ to
// follow the ticker for alerts. The ring is reward vs risk from the idea's
// own levels (lib/deck), never a probability.

import { useEffect, useRef, useState } from "react";
import type { PublicIdea } from "@/lib/ideas";
import { readWire } from "@/lib/wire";
import { cell } from "@/lib/idea-glance";
import {
  addSaved,
  deckOf,
  parseSaved,
  ringShare,
  rrLabel,
  SAVED_KEY,
  type DeckCard,
} from "@/lib/deck";
import type { Setup } from "@/lib/setups";
import { PREVIEW_NOTE, readFollows, setFollow } from "@/lib/follow-client";
import type { Headline } from "@/lib/headlines";
import {
  chartGeo,
  fmtSigned,
  headlineFor,
  pctTo,
  planState,
  rangeOf,
  type LiveQuote,
} from "@/lib/deck-live";
import { fmtEtClock } from "@/lib/use-intel-read";
import DataTag from "@/components/DataTag";
import { changeWhen } from "@/lib/brief";

type Load =
  | { state: "loading" }
  | { state: "down"; reason: string }
  | { state: "ok"; cards: DeckCard[] };
type Live =
  | { state: "loading" }
  | { state: "down" }
  | { state: "ok"; quotes: Record<string, LiveQuote> };
type NewsRow = Headline & { tickers?: string[] };

const FLING = 90; // px of drag that counts as a swipe

export default function Deck({ onFlow }: { onFlow: () => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [at, setAt] = useState(0);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<"left" | "right" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [writable, setWritable] = useState(true);
  const [live, setLive] = useState<Live>({ state: "loading" });
  const [news, setNews] = useState<NewsRow[]>([]);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    const get = <T,>(url: string, key: string) =>
      fetch(url, { cache: "no-store" }).then(
        (res) =>
          res.json().then(
            (b: unknown) => readWire<T>(res, b, key),
            () => readWire<T>(res, null, key),
          ),
        () => readWire<T>(null, null, key),
      );
    const pull = () =>
      Promise.all([
        get<PublicIdea>("/api/ideas", "ideas"),
        get<Setup>("/api/setups", "rows"),
      ]).then(([ideas, setups]) => {
        if (!live) return;
        // either half is enough for a deck; both down is the one honest failure
        if (ideas.state !== "ok" && setups.state !== "ok") {
          setLoad((p) =>
            p.state === "ok" ? p : { state: "down", reason: ideas.reason },
          );
          return;
        }
        setLoad({
          state: "ok",
          cards: deckOf(
            ideas.state === "ok" ? ideas.rows : [],
            setups.state === "ok" ? setups.rows : [],
          ),
        });
      });
    pull();
    readFollows().then((f) => live && f && setWritable(f.writable));
    // REVIVAL P23: the deck is new each New York morning; an app left open
    // overnight picks up the new cards when it comes back on screen
    const dayOf = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    let day = dayOf();
    const onShow = () => {
      if (document.hidden || dayOf() === day) return;
      day = dayOf();
      setAt(0);
      pull();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, []);

  const say = (text: string) => {
    setToast(text);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  };

  const cards = load.state === "ok" ? load.cards : [];
  const card = cards[at] ?? null;
  const symKey = [...new Set(cards.map((c) => c.glance.sym))]
    .slice(0, 20)
    .join(",");

  // P17 — delayed quotes for every symbol in the deck, refreshed each minute
  // while the page is in view, and the newest headline naming each one
  useEffect(() => {
    if (!symKey) return;
    let alive = true;
    const run = () =>
      fetch(`/api/intel/quotes?symbols=${encodeURIComponent(symKey)}`, {
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((b: { quotes?: Record<string, LiveQuote> }) => {
          if (!alive) return;
          const q =
            b && b.quotes && typeof b.quotes === "object" ? b.quotes : {};
          setLive((p) =>
            Object.keys(q).length
              ? { state: "ok", quotes: q }
              : p.state === "ok"
                ? p
                : { state: "down" },
          );
        })
        .catch(
          () =>
            alive && setLive((p) => (p.state === "ok" ? p : { state: "down" })),
        );
    run();
    const t = window.setInterval(
      () => document.visibilityState === "visible" && run(),
      60_000,
    );
    fetch("/api/headlines", { cache: "no-store" })
      .then(
        (res) =>
          res.json().then(
            (b: unknown) => readWire<NewsRow>(res, b, "headlines"),
            () => readWire<NewsRow>(res, null, "headlines"),
          ),
        () => readWire<NewsRow>(null, null, "headlines"),
      )
      .then((h) => {
        if (alive && h.state === "ok") setNews(h.rows);
      });
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [symKey]);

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
      localStorage.setItem(
        SAVED_KEY,
        JSON.stringify(
          addSaved(list, {
            id: card.id,
            sym: card.glance.sym,
            side: card.glance.side,
            at: Date.now(),
          }),
        ),
      );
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
    say(
      r.ok
        ? `Following ${sym}. ${r.note ?? ""}`.trim()
        : (r.note ?? "Couldn't follow just now."),
    );
    if (r.ok) next("right");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (document.querySelector(".swh")?.getAttribute("data-tab") !== "today")
        return;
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
            <p className="dk-empty-big">
              {cards.length
                ? "You're through today's trades"
                : "No open trades right now"}
            </p>
            <p className="dk-empty-small">New cards come in every morning.</p>
            <div className="dk-empty-row">
              {cards.length ? (
                <button
                  type="button"
                  className="dk-pill"
                  onClick={() => setAt(0)}
                >
                  Start over
                </button>
              ) : null}
              <button
                type="button"
                className="dk-pill dk-pill-on"
                onClick={onFlow}
              >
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
                transition:
                  leaving || dx === 0 ? "transform .22s ease" : "none",
              }}
              hint={dx <= -40 ? "skip" : dx >= 40 ? "save" : null}
              live={
                live.state === "ok"
                  ? (live.quotes[card.glance.sym] ?? null)
                  : live.state
              }
              headline={headlineFor(news, card.glance.sym)}
              count={`Trade ${at + 1} of ${cards.length}`}
              onSkip={skip}
              onFollow={follow}
              onSave={save}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            />
          </>
        )}
      </div>

      <div
        className={`dk-toast${toast ? " on" : ""}`}
        role="status"
        aria-live="polite"
      >
        {toast}
      </div>
    </div>
  );
}

const CW = 300;
const CH = 78;

function TradeCard({
  card,
  style,
  hint,
  live,
  headline,
  count,
  onSkip,
  onFollow,
  onSave,
  ...pointer
}: {
  card: DeckCard;
  style: React.CSSProperties;
  hint: "skip" | "save" | null;
  /** the delayed quote, or why there isn't one */
  live: LiveQuote | null | "loading" | "down";
  headline: NewsRow | null;
  count: string;
  onSkip: () => void;
  onFollow: () => void;
  onSave: () => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
}) {
  const g = card.glance;
  const side =
    g.side === "LONG" ? "▲ Long" : g.side === "SHORT" ? "▼ Short" : "Watch";
  const share = ringShare(card.rr);
  const q = live && typeof live === "object" ? live : null;
  const lv = { entry: g.entry?.level ?? null, target: g.target, stop: g.stop };
  const geo = q ? chartGeo(q.closes, q.price, lv, CW, CH) : null;
  const plan = q ? planState(g, q.price) : null;
  const range = q ? rangeOf(q.closes, q.price) : null;
  const dist = q
    ? ([
        ["Entry", pctTo(q.price, lv.entry)],
        ["Target", pctTo(q.price, lv.target)],
        ["Stop", pctTo(q.price, lv.stop)],
      ] as const)
    : null;
  return (
    <article
      className={`dk-card dk-front dk-${g.side.toLowerCase()}`}
      style={style}
      {...pointer}
    >
      {hint ? (
        <span className={`dk-hint dk-hint-${hint}`}>
          {hint === "skip" ? "Skip" : "Save"}
        </span>
      ) : null}

      <header className="dk-head">
        <div className="dk-id">
          <a className="dk-sym" href={`/t/${encodeURIComponent(g.sym)}`}>
            {g.sym}
          </a>
          <span className="dk-tags">
            <span className={`dk-side dk-side-${g.side.toLowerCase()}`}>
              {side}
            </span>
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
              {card.kind === "sample"
                ? "Sample"
                : card.kind === "screen"
                  ? "Today's screen"
                  : `Call · ${ageOf(card.createdAt)}`}
            </span>
          </span>
        </div>
        <div className="dk-px" aria-live="polite">
          {q ? (
            <>
              <b>{cell(q.price)}</b>
              <i className={q.chgPct >= 0 ? "dk-up" : "dk-down"}>
                {fmtSigned(q.chgPct)} {changeWhen(Date.now())}
              </i>
            </>
          ) : live === "loading" ? (
            <i className="dk-px-wait">Getting price…</i>
          ) : (
            <DataTag
              kind="unavail"
              compact
              title="The delayed quote didn't answer just now"
            />
          )}
        </div>
      </header>

      {geo ? (
        <figure
          className="dk-chart"
          aria-label={`${g.sym} daily closes over the last month, with the plan's levels`}
        >
          <div className="dk-plot">
            <svg
              viewBox={`0 0 ${CW} ${CH}`}
              preserveAspectRatio="none"
              aria-hidden
            >
              <polygon
                points={geo.area}
                className={`dk-area ${q!.closes[0] <= q!.price ? "up" : "down"}`}
              />
              {geo.levels.map((l) => (
                <line
                  key={l.key}
                  x1="0"
                  x2={CW}
                  y1={l.y}
                  y2={l.y}
                  className={`dk-lvl dk-lvl-${l.key}`}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <polyline
                points={geo.line}
                className={`dk-pl ${q!.closes[0] <= q!.price ? "up" : "down"}`}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {geo.levels.map((l) => (
              <span
                key={l.key}
                className={`dk-lvl-tag dk-lvl-tag-${l.key}`}
                style={{
                  top: `${Math.min(92, Math.max(8, (l.y / CH) * 100))}%`,
                }}
              >
                {l.key === "entry"
                  ? "Entry"
                  : l.key === "target"
                    ? "Target"
                    : "Stop"}
              </span>
            ))}
          </div>
          <figcaption>
            <span>1 month, daily</span>
            <DataTag
              kind="delayed"
              detail={`as of ${fmtEtClock(q!.asOf)}`}
              compact
              title="Yahoo quote, delayed"
            />
          </figcaption>
        </figure>
      ) : null}

      <div className="dk-mid">
        <div
          className="dk-ring"
          style={{ ["--share" as string]: `${Math.round(share * 100)}%` }}
          aria-label={
            card.rr != null
              ? `Reward is ${rrLabel(card.rr)} the risk`
              : "No full plan yet"
          }
        >
          <b>
            {card.rr != null
              ? rrLabel(card.rr)
              : g.side === "WATCH"
                ? "Watch"
                : "—"}
            <small>{card.rr != null ? "reward vs risk" : "no full plan"}</small>
          </b>
        </div>
        {g.side !== "WATCH" ? (
          <dl className="dk-lv">
            {(
              [
                ["Entry", lv.entry, ""],
                ["Target", lv.target, "dk-up"],
                ["Stop", lv.stop, "dk-down"],
              ] as const
            ).map(([name, v, cls], i) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd className={cls}>{cell(v)}</dd>
                {dist && dist[i][1] != null ? (
                  <dd className="dk-away">
                    {fmtSigned(dist[i][1] as number)} away
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
        ) : (
          <p className="dk-line dk-line-side">{g.line}</p>
        )}
      </div>

      {plan ? (
        <p className={`dk-state dk-state-${plan.kind}`}>
          <span>{plan.text}</span>
          <DataTag
            kind="calc"
            compact
            title="Worked out from the delayed price and this card's own levels"
          />
        </p>
      ) : g.side !== "WATCH" ? (
        <p className="dk-line">{g.line}</p>
      ) : null}

      {range ? (
        <div
          className="dk-range"
          aria-label={`1-month range ${cell(range.lo)} to ${cell(range.hi)}`}
        >
          <span className="dk-range-cap">1-month range</span>
          <span className="dk-range-row">
            <i>{cell(range.lo)}</i>
            <span className="dk-range-bar">
              <span
                className="dk-range-dot"
                style={{ left: `${Math.round(range.at * 100)}%` }}
              />
            </span>
            <i>{cell(range.hi)}</i>
          </span>
        </div>
      ) : null}

      {headline ? (
        <a
          className="dk-news"
          href={headline.link}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className="dk-news-src">
            {headline.publisher}
            {headline.publishedAt ? ` · ${newsAge(headline.publishedAt)}` : ""}
          </span>
          <span className="dk-news-title">{headline.title}</span>
        </a>
      ) : null}

      {card.kind === "sample" && plan ? (
        <p className="dk-rule">{g.line}</p>
      ) : null}
      {card.kind === "screen" ? (
        <p className="dk-rule">
          Levels worked out by a fixed rule, not a call. Not a recommendation.
        </p>
      ) : null}

      <div className="dk-acts" aria-label="Card actions">
        <button
          type="button"
          className="dk-btn dk-no"
          onClick={onSkip}
          aria-label="Skip"
        >
          <span className="dk-act">✕</span>
          <small>Skip</small>
        </button>
        <button
          type="button"
          className="dk-btn dk-yes"
          onClick={onFollow}
          aria-label={`Follow ${g.sym} for alerts`}
        >
          <span className="dk-act">✓</span>
          <small>Follow</small>
        </button>
        <button
          type="button"
          className="dk-btn dk-save"
          onClick={onSave}
          aria-label="Save"
        >
          <span className="dk-act">★</span>
          <small>Save</small>
        </button>
      </div>

      <footer className="dk-foot">
        <span className="dk-count">{count}</span>
        <a className="dk-more" href={card.href}>
          {card.kind === "call" ? "Why this trade ›" : "See the chart ›"}
        </a>
      </footer>
    </article>
  );
}

/** "12m ago", "3h ago", "2d ago" */
function newsAge(ms: number): string {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  return m < 60
    ? `${m}m ago`
    : m < 48 * 60
      ? `${Math.round(m / 60)}h ago`
      : `${Math.round(m / 1440)}d ago`;
}

/** "today", "yesterday", "3 days ago" */
function ageOf(ms: number): string {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

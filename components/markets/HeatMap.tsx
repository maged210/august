"use client";

// HEAT MAP (REVIVAL P13) — the big names as tiles sized by market value and
// coloured by today's move; the sector funds on a second view; the four index
// funds on top. Tap a tile for its numbers and a way into the stock.
// Reads /api/intel/board (one delayed Yahoo snapshot, cached 60s).
// HONESTY: DELAYED; tile size is market value when the source gave it, equal
// otherwise (and the card says so).

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import { useIntelRead } from "@/lib/use-intel-read";
import { squarify } from "@/lib/treemap";
import type { BoardRow } from "@/lib/market-board";
import "@/app/today.css";
import "@/app/markets.css";

type View = "stocks" | "sectors";

const INDEX_LABEL: Record<string, string> = { SPY: "S&P 500", QQQ: "Nasdaq 100", DIA: "Dow 30", IWM: "Small caps" };

export function moveColor(chg: number): { bg: string; ink: string } {
  const a = 0.14 + 0.76 * Math.min(1, Math.abs(chg) / 3);
  if (Math.abs(chg) < 0.05) return { bg: "rgb(127 127 127 / 0.12)", ink: "var(--paper-ink)" };
  const rgb = chg > 0 ? "var(--paper-up-rgb)" : "var(--paper-down-rgb)";
  return { bg: `rgb(${rgb} / ${a.toFixed(2)})`, ink: a > 0.5 ? "#fff" : "var(--paper-ink)" };
}

export const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
export const money = (n: number) => (n >= 1000 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : `$${n.toFixed(2)}`);
const cap = (n: number) => (n >= 1e12 ? `$${(n / 1e12).toFixed(2)}T` : n >= 1e9 ? `$${(n / 1e9).toFixed(0)}B` : `$${(n / 1e6).toFixed(0)}M`);
export const dayLabel = (ms: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" }).format(new Date(ms));

export default function HeatMap() {
  const read = useIntelRead<BoardRow>("/api/intel/board", "rows", 60_000);
  const body = read.state === "ok" ? read.body : null;
  const rows = read.state === "ok" ? read.rows : [];
  const groups = (body?.groups ?? {}) as Record<string, string>;
  const sectorNames = (body?.sectors ?? {}) as Record<string, string>;
  const indexes = (Array.isArray(body?.indexes) ? body.indexes : []) as string[];
  const sized = body?.sized === true;
  const [view, setView] = useState<View>("stocks");
  const [pick, setPick] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 340));
    ro.observe(el);
    setW(el.clientWidth || 340);
    return () => ro.disconnect();
  }, [read.state]);

  const shown = useMemo(
    () => rows.filter((r) => (view === "stocks" ? groups[r.symbol] != null : sectorNames[r.symbol] != null)),
    [rows, view, groups, sectorNames],
  );
  const h = view === "stocks" ? Math.round(w * 1.05) : Math.round(w * 0.7);
  const tiles = useMemo(
    () => squarify(shown.map((r) => ({ weight: sized && r.marketCap ? Math.sqrt(r.marketCap) : 1, item: r })), { x: 0, y: 0, w, h }),
    [shown, sized, w, h],
  );
  const sel = rows.find((r) => r.symbol === pick) ?? null;
  const ups = shown.filter((r) => r.chgPct > 0).length;
  const downs = shown.filter((r) => r.chgPct < 0).length;

  return (
    <section className="td-card hm" aria-label="Market heat map">
      <div className="td-head">
        <h2 className="td-label">
          Heat map <TierTag tier="free" />
        </h2>
        {read.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail="Yahoo" title={typeof body?.source === "string" ? body.source : "Yahoo delayed"} />
          </span>
        ) : null}
      </div>
      <p className="td-what">How the biggest stocks and sectors are moving today. Green is up, red is down, bigger boxes are bigger companies.</p>

      {read.state === "pending" ? <p className="td-meta">Loading the market…</p> : null}
      {read.state === "unavailable" ? <p className="td-meta">Unavailable: {read.reason}</p> : null}

      {read.state === "ok" ? (
        <>
          <div className="hm-idx">
            {indexes.map((s) => {
              const r = rows.find((x) => x.symbol === s);
              if (!r) return null;
              return (
                <Link key={s} href={`/t/${s}`} className={`hm-ix ${r.chgPct > 0 ? "up" : r.chgPct < 0 ? "down" : ""}`}>
                  <b>{INDEX_LABEL[s] ?? s}</b>
                  <span>{pct(r.chgPct)}</span>
                </Link>
              );
            })}
          </div>

          <div className="hm-bar">
            <div className="mk-seg" role="tablist" aria-label="Heat map view">
              <button type="button" role="tab" aria-selected={view === "stocks"} className={view === "stocks" ? "on" : ""} onClick={() => setView("stocks")}>
                Big stocks
              </button>
              <button type="button" role="tab" aria-selected={view === "sectors"} className={view === "sectors" ? "on" : ""} onClick={() => setView("sectors")}>
                Sectors
              </button>
            </div>
            <span className="hm-breadth">
              <b className="up">{ups} up</b> · <b className="down">{downs} down</b>
            </span>
          </div>

          <div ref={box} className="hm-map" style={{ height: h }}>
            {tiles.map((t) => {
              const c = moveColor(t.item.chgPct);
              const small = t.w < 46 || t.h < 34;
              const label = view === "sectors" ? sectorNames[t.item.symbol] ?? t.item.symbol : t.item.symbol;
              return (
                <button
                  key={t.item.symbol}
                  type="button"
                  className={`hm-tile${pick === t.item.symbol ? " on" : ""}`}
                  style={{ left: t.x, top: t.y, width: t.w, height: t.h, background: c.bg, color: c.ink }}
                  onClick={() => setPick(pick === t.item.symbol ? null : t.item.symbol)}
                  aria-label={`${t.item.name} ${pct(t.item.chgPct)}`}
                >
                  {!small ? (
                    <>
                      <b style={{ fontSize: Math.max(11, Math.min(20, Math.sqrt(t.w * t.h) / 5)) }}>{label}</b>
                      <span>{pct(t.item.chgPct)}</span>
                    </>
                  ) : t.w >= 30 && t.h >= 18 ? (
                    <b style={{ fontSize: 9 }}>{view === "sectors" ? t.item.symbol : label}</b>
                  ) : null}
                </button>
              );
            })}
          </div>

          {sel ? (
            <div className="hm-sel">
              <div className="hm-sel-top">
                <div>
                  <b>{sel.symbol}</b> <span className="hm-sel-name">{sectorNames[sel.symbol] ?? sel.name}</span>
                </div>
                <button type="button" className="mk-x" onClick={() => setPick(null)} aria-label="Close">
                  ×
                </button>
              </div>
              <div className="mk-figs">
                <div>
                  <b>{money(sel.price)}</b>
                  <i>price</i>
                </div>
                <div>
                  <b className={sel.chgPct > 0 ? "up" : sel.chgPct < 0 ? "down" : ""}>{pct(sel.chgPct)}</b>
                  <i>today</i>
                </div>
                <div>
                  <b>{sel.marketCap ? cap(sel.marketCap) : "—"}</b>
                  <i>market value</i>
                </div>
                <div>
                  <b>{sel.earningsAt && sel.earningsAt - Date.now() < 45 * 864e5 ? dayLabel(sel.earningsAt) : "—"}</b>
                  <i>{sel.earningsEstimated ? "earnings (est.)" : "earnings"}</i>
                </div>
              </div>
              <div className="mk-acts">
                <Link className="mk-btn primary" href={`/t/${sel.symbol}#trade`}>
                  Find a trade
                </Link>
                <Link className="mk-btn" href={`/t/${sel.symbol}`}>
                  Open {sel.symbol}
                </Link>
              </div>
            </div>
          ) : (
            <p className="td-meta hm-hint">Tap any tile for its numbers.</p>
          )}

          <div className="td-foot">
            <span className="td-meta">
              {sized ? "Tile size is market value" : "Tiles are equal size (market value didn't load)"}; colour is today&apos;s move, deepest at ±3%. Delayed
              quotes. Not advice.
            </span>
          </div>
        </>
      ) : null}
    </section>
  );
}

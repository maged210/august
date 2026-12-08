"use client";

// STRATEGY FINDER — "what's the best way to trade my view?" Pick an outlook,
// a target price and a date; the finder prices every defined-risk shape on
// the delayed chain and shows the best few, each with its payoff chart.
// One fetch per ticker (/api/intel/chain); every change after that is
// instant, computed here by lib/strategy-finder (PURE).
// HONESTY: quotes DELAYED, every figure CALCULATED, chance is an estimate,
// "Not a recommendation" in rendered text whenever a trade is shown.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import DataTag from "@/components/DataTag";
import PayoffChart from "@/components/PayoffChart";
import TierTag from "@/components/flow/TierTag";
import { etDate, fmtDollars, NOT_A_RECOMMENDATION, type OptionChain } from "@/lib/options-ideas";
import { POP_FORMULA } from "@/lib/payoff";
import { addPaper, loadPaper, onPaperChange } from "@/lib/paper";
import { useAutoRefresh } from "@/lib/auto-refresh";
import {
  FINDER_RULES,
  bigMoveTarget,
  OUTLOOKS,
  SHAPE_PLAIN,
  defaultExpiry,
  defaultTarget,
  expiriesOf,
  findStrategies,
  type Outlook,
} from "@/lib/strategy-finder";
import "@/app/today.css";
import "@/app/options.css";
import "@/app/finder.css";
import "@/app/markets.css";

type Load = { state: "idle" } | { state: "pending" } | { state: "down"; reason: string } | { state: "ok"; chain: OptionChain; src: string };

const ICON: Record<Outlook, string> = {
  "very-bearish": "M6 6l12 12M18 9v9H9",
  bearish: "M4 8l6 6 4-4 6 6M20 11v5h-5",
  neutral: "M4 12h14M14 8l4 4-4 4",
  either: "M4 12h6l9-7M10 12l9 7M15 5h4v4M15 19h4v-4",
  bullish: "M4 16l6-6 4 4 6-6M15 8h5v5",
  "very-bullish": "M6 18L18 6M9 6h9v9",
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `${MON[m - 1]} ${d}`;
};
const usd = (n: number) => (n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`);

export default function StrategyFinder({ symbol: initial = "SPY", editable = false }: { symbol?: string; editable?: boolean }) {
  const [symbol, setSymbol] = useState(initial.toUpperCase());
  const [draft, setDraft] = useState(initial.toUpperCase());
  const [load, setLoad] = useState<Load>({ state: "idle" });
  const [outlook, setOutlook] = useState<Outlook>("bullish");
  const [target, setTarget] = useState("");
  const [expiry, setExpiry] = useState<string | null>(null);
  const [tilt, setTilt] = useState(0.5);
  const [tracked, setTracked] = useState<Set<string>>(new Set());
  const [wantOutlook, setWantOutlook] = useState<Outlook | null>(null);

  useEffect(() => {
    const sync = () => setTracked(new Set(loadPaper().map((p) => p.id)));
    sync();
    // a link like /t/NVDA?outlook=either#trade opens the finder on that outlook
    const o = new URLSearchParams(window.location.search).get("outlook");
    if (o && OUTLOOKS.some((x) => x.id === o)) setWantOutlook(o as Outlook);
    // …and ?by=YYYY-MM-DD starts on the first expiry on or after that day
    const by = new URLSearchParams(window.location.search).get("by");
    if (by && /^\d{4}-\d{2}-\d{2}$/.test(by)) wantByRef.current = by;
    return onPaperChange(sync);
  }, []);

  const wantRef = useRef<Outlook | null>(null);
  wantRef.current = wantOutlook;
  const wantByRef = useRef<string | null>(null);

  // REVIVAL P23: the chain re-reads itself (lib/auto-refresh) without
  // touching the outlook, target or date someone already picked
  const [rev, setRev] = useState(0);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const loadedSym = useRef<string | null>(null);
  const refreshing = useRef(false);
  useAutoRefresh(() => {
    if (refreshing.current) return;
    refreshing.current = true;
    setRev((r) => r + 1);
  }, loadedAt);

  useEffect(() => {
    let alive = true;
    const quiet = loadedSym.current === symbol;
    if (!quiet) setLoad({ state: "pending" });
    fetch(`/api/intel/chain?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!alive) return;
        refreshing.current = false;
        if (!res.ok || !body || body.ok !== true || !body.chain) {
          // a quiet re-read that fails keeps the chain already on screen
          if (!quiet) setLoad({ state: "down", reason: typeof body?.error === "string" ? body.error : "the options chain didn't answer" });
          return;
        }
        const chain = body.chain as OptionChain;
        setLoad({ state: "ok", chain, src: typeof body.sourceShort === "string" ? body.sourceShort : "delayed" });
        setLoadedAt(Date.now());
        const all = expiriesOf(chain, etDate(Date.now()));
        if (quiet) {
          setExpiry((cur) => (cur && all.some((e) => e.expiry === cur) ? cur : (defaultExpiry(all)?.expiry ?? null)));
          return;
        }
        loadedSym.current = symbol;
        const by = wantByRef.current;
        const ex = (by ? all.find((e) => e.expiry >= by) : undefined) ?? defaultExpiry(all);
        setExpiry(ex?.expiry ?? null);
        const o: Outlook = wantRef.current ?? "bullish";
        const big = o === "either" && ex ? bigMoveTarget(chain, ex.expiry) : null;
        if (chain.underlying) setTarget(String(big ?? defaultTarget(chain.underlying, o)));
        setOutlook(o);
      })
      .catch(() => {
        if (!alive) return;
        refreshing.current = false;
        if (!quiet) setLoad({ state: "down", reason: "the options chain didn't answer in time" });
      });
    return () => {
      alive = false;
      refreshing.current = false;
    };
  }, [symbol, rev]);

  const chain = load.state === "ok" ? load.chain : null;
  const price = chain?.underlying ?? null;
  const expiries = useMemo(() => (chain ? expiriesOf(chain, etDate(Date.now())) : []), [chain]);
  const ex = expiries.find((e) => e.expiry === expiry) ?? null;
  const t = Number(target);
  const ideas = useMemo(
    () => (chain && ex && t > 0 ? findStrategies({ chain, outlook, target: t, expiry: ex.expiry, dte: ex.dte, tilt }) : []),
    [chain, ex, outlook, t, tilt],
  );

  const targetFor = (o: Outlook, e: string | null) => {
    if (!price) return "";
    const big = o === "either" && chain && e ? bigMoveTarget(chain, e) : null;
    return String(big ?? defaultTarget(price, o));
  };
  const pickOutlook = (o: Outlook) => {
    setOutlook(o);
    setTarget(targetFor(o, expiry));
  };
  const pickExpiry = (e: string) => {
    setExpiry(e);
    if (outlook === "either") setTarget(targetFor("either", e));
  };
  const move = price && t > 0 ? ((t - price) / price) * 100 : null;

  return (
    <section className="td-card sf" aria-label="Build an options trade">
      <div className="td-head">
        <h2 className="td-label">
          Build an options trade <TierTag tier="free" />
        </h2>
        {load.state === "ok" ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail={load.src} title={`${load.src} delayed chain`} />
            <DataTag kind="calc" title={`${FINDER_RULES} ${POP_FORMULA}`} />
          </span>
        ) : null}
      </div>

      <p className="sf-what">
        Answer {editable ? 4 : 3} quick questions{editable ? " about a stock" : ""}. You get up to 3 ready-made options trades, each with what it costs, the most you could lose and
        a chart of how it pays.
      </p>

      {editable ? (
        <p className="sf-step">
          <b>1</b> Pick a stock
        </p>
      ) : null}
      <div className="sf-sym">
        {editable ? (
          <form
            className="sf-symform"
            onSubmit={(e) => {
              e.preventDefault();
              const s = draft.trim().toUpperCase().replace(/^\$/, "");
              if (/^[A-Z]{1,5}$/.test(s)) setSymbol(s);
            }}
          >
            <input
              aria-label="Ticker"
              value={draft}
              onChange={(e) => setDraft(e.target.value.toUpperCase())}
              maxLength={6}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
            <button type="submit">Go</button>
          </form>
        ) : (
          <span className="sf-tkr">{symbol}</span>
        )}
        {price ? <span className="sf-price">{usd(price)}</span> : null}
      </div>

      {load.state === "pending" ? <p className="td-meta">Loading {symbol}&apos;s options…</p> : null}
      {load.state === "down" ? <p className="td-meta">Can&apos;t read {symbol}&apos;s options right now: {load.reason}.</p> : null}

      {chain && price ? (
        <>
          <p className="sf-step">
            <b>{editable ? 2 : 1}</b> Where do you think {symbol} is going?
          </p>
          <div className="sf-outlooks" role="radiogroup" aria-label="Your outlook">
            {OUTLOOKS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={outlook === o.id}
                className={`sf-out sf-out-${o.id}${outlook === o.id ? " on" : ""}`}
                onClick={() => pickOutlook(o.id)}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={ICON[o.id]} />
                </svg>
                <span>{o.label}</span>
              </button>
            ))}
          </div>

          <p className="sf-step">
            <b>{editable ? 3 : 2}</b> How far, and by when?
          </p>
          <label className="sf-row">
            <span>{outlook === "either" ? "Move to about" : "Target price"}</span>
            <span className="sf-input">
              $<input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Target price" />
            </span>
            {move != null ? <span className={`sf-move ${move > 0 ? "up" : move < 0 ? "down" : ""}`}>{`${move > 0 ? "+" : ""}${move.toFixed(1)}%`}</span> : null}
          </label>

          <div className="sf-dates" role="radiogroup" aria-label="By when">
            {expiries.map((e) => (
              <button
                key={e.expiry}
                type="button"
                role="radio"
                aria-checked={e.expiry === expiry}
                className={`sf-date${e.expiry === expiry ? " on" : ""}`}
                onClick={() => pickExpiry(e.expiry)}
              >
                <b>{day(e.expiry)}</b>
                <i>{e.dte}d</i>
              </button>
            ))}
          </div>

          <p className="sf-step">
            <b>{editable ? 4 : 3}</b> Bigger payoff or better odds?
          </p>
          <label className="sf-tilt">
            <span>Bigger payoff</span>
            <input type="range" min={0} max={1} step={0.25} value={tilt} onChange={(e) => setTilt(Number(e.target.value))} aria-label="Bigger payoff or better odds" />
            <span>Better odds</span>
          </label>

          <p className="sf-results">
            {ideas.length
              ? `${ideas.length === 1 ? "1 trade fits" : `${ideas.length} trades fit`} your view on ${symbol}`
              : "No trades fit yet"}
          </p>
          {ideas.length === 0 ? (
            <p className="td-meta">
              No defined-risk trade makes money at that target by {ex ? day(ex.expiry) : "that date"}. Try a further target or a later date.
            </p>
          ) : (
            <ul className="sf-ideas">
              {ideas.map((i) => (
                <li key={i.legsText} className="sf-idea">
                  <div className="sf-idea-top">
                    <b>{i.name}</b>
                    <span>{i.legsText}</span>
                  </div>
                  <p className="sf-plain">{SHAPE_PLAIN[i.shape]}</p>
                  <div className="sf-figs">
                    <div>
                      <b className="up">{fmtDollars(i.profitAtTarget)}</b>
                      <i>profit at target</i>
                    </div>
                    <div>
                      <b>{Math.round(i.returnOnRisk * 100)}%</b>
                      <i>return on risk</i>
                    </div>
                    <div title={POP_FORMULA}>
                      <b>{i.chance != null ? `${Math.round(i.chance * 100)}%` : "—"}</b>
                      <i>chance of profit</i>
                    </div>
                    <div>
                      <b className="down">{fmtDollars(i.maxLoss)}</b>
                      <i>max risk</i>
                    </div>
                  </div>
                  <PayoffChart pos={i.pos} price={price} target={t} label={`${symbol} ${i.name}, ${i.legsText}`} />
                  <p className="sf-cost">
                    {i.cost >= 0 ? `Costs ${fmtDollars(i.cost)}` : `Pays you ${fmtDollars(-i.cost)} up front`} per contract at the natural price · max gain{" "}
                    {i.maxGain == null ? "no cap" : fmtDollars(i.maxGain)}
                  </p>
                  {(() => {
                    const id = `${symbol}|${ex?.expiry}|${i.legsText}`;
                    const on = tracked.has(id);
                    return (
                      <button
                        type="button"
                        className={`mk-btn sf-track${on ? " on" : ""}`}
                        disabled={on || !ex}
                        onClick={() =>
                          ex &&
                          addPaper({
                            id,
                            symbol,
                            name: i.name,
                            legsText: i.legsText,
                            expiry: ex.expiry,
                            legs: i.pos.legs.map((l) => ({ right: l.right, strike: l.strike, qty: l.qty })),
                            net: i.pos.net,
                            savedAt: Date.now(),
                            priceThen: price,
                          })
                        }
                      >
                        {on ? "Tracking on your Me tab" : "Track (practice)"}
                      </button>
                    );
                  })()}
                </li>
              ))}
            </ul>
          )}

          <p className="op-note">
            <strong>{NOT_A_RECOMMENDATION}.</strong> Quotes DELAYED ({load.state === "ok" ? load.src : "delayed"}). Every figure is CALCULATED per one
            contract at expiry; chance of profit is an estimate from implied volatility, not a promise.
            {editable ? (
              <>
                {" "}
                <Link className="td-link" href={`/t/${symbol}`}>
                  More on {symbol}
                </Link>
              </>
            ) : null}
          </p>
        </>
      ) : null}
    </section>
  );
}

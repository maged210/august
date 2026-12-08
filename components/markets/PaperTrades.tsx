"use client";

// PAPER TRADES (REVIVAL P13) — the trades the reader tracked from Find a
// trade, kept in this browser only, marked against today's delayed chain:
// profit or loss so far, the payoff chart with today's price, and a remove
// button. Nothing is sent anywhere; no money, no order (rendered text says so).

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import DataTag from "@/components/DataTag";
import TierTag from "@/components/flow/TierTag";
import PayoffChart from "@/components/PayoffChart";
import { etDate, fmtDollars, type OptionChain } from "@/lib/options-ideas";
import { PAPER_RULES, loadPaper, markPaper, onPaperChange, paperPosition, removePaper, type PaperMark, type PaperTrade } from "@/lib/paper";
import "@/app/today.css";
import "@/app/markets.css";

type Chains = Record<string, { state: "pending" } | { state: "down"; reason: string } | { state: "ok"; chain: OptionChain }>;

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtDollars(Math.abs(n))}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

export default function PaperTrades({ active = true }: { active?: boolean }) {
  const [list, setList] = useState<PaperTrade[]>([]);
  const [chains, setChains] = useState<Chains>({});
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setList(loadPaper());
    return onPaperChange(() => setList(loadPaper()));
  }, []);

  const symbols = useMemo(() => [...new Set(list.map((t) => t.symbol))].sort().join(","), [list]);
  useEffect(() => {
    if (!active || !symbols) return;
    let alive = true;
    for (const s of symbols.split(",")) {
      setChains((c) => (c[s]?.state === "ok" ? c : { ...c, [s]: { state: "pending" } }));
      fetch(`/api/intel/chain?symbol=${encodeURIComponent(s)}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) })
        .then(async (res) => {
          const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
          if (!alive) return;
          setChains((c) => ({
            ...c,
            [s]: res.ok && b?.ok === true && b.chain ? { state: "ok", chain: b.chain as OptionChain } : { state: "down", reason: typeof b?.error === "string" ? b.error : "the chain didn't answer" },
          }));
        })
        .catch(() => alive && setChains((c) => ({ ...c, [s]: { state: "down", reason: "the chain didn't answer in time" } })));
    }
    return () => {
      alive = false;
    };
  }, [symbols, active, tick]);

  const today = etDate(Date.now());
  const marks: Record<string, PaperMark | null> = {};
  for (const t of list) {
    const c = chains[t.symbol];
    marks[t.id] = c?.state === "ok" ? markPaper(t, c.chain, today) : c?.state === "down" ? { ok: false, reason: c.reason } : null;
  }
  const marked = list.map((t) => marks[t.id]).filter((m): m is Extract<PaperMark, { ok: true }> => m != null && m.ok);
  const total = marked.reduce((s, m) => s + m.pnl, 0);
  const winners = marked.filter((m) => m.pnl > 0).length;

  return (
    <section className="td-card pt" aria-label="Paper trades">
      <div className="td-head">
        <h2 className="td-label">
          My paper trades <TierTag tier="free" />
        </h2>
        {list.length ? (
          <span className="td-chips">
            <DataTag kind="delayed" detail="Yahoo" />
            <DataTag kind="calc" title={PAPER_RULES} />
          </span>
        ) : null}
      </div>

      {list.length === 0 ? (
        <div className="pt-empty">
          <p>Practice a trade without risking a dollar.</p>
          <p className="td-meta">
            Open <b>Build an options trade</b> on the Options tab or any ticker, then tap <b>Track</b> on a trade. It shows up here with its profit or loss as prices
            move.
          </p>
        </div>
      ) : (
        <>
          <div className="mk-figs pt-sum">
            <div>
              <b className={total > 0 ? "up" : total < 0 ? "down" : ""}>{marked.length ? signed(total) : "—"}</b>
              <i>total so far</i>
            </div>
            <div>
              <b>{list.length}</b>
              <i>tracked</i>
            </div>
            <div>
              <b>{marked.length ? `${winners}/${marked.length}` : "—"}</b>
              <i>in profit</i>
            </div>
            <div>
              <button type="button" className="mk-btn pt-refresh" onClick={() => setTick((n) => n + 1)}>
                Refresh
              </button>
            </div>
          </div>

          <ul className="pt-list">
            {list.map((t) => {
              const m = marks[t.id];
              const isOpen = open === t.id;
              const c = chains[t.symbol];
              const price = c?.state === "ok" ? c.chain.underlying : null;
              return (
                <li key={t.id} className="pt-row">
                  <button type="button" className="pt-head" onClick={() => setOpen(isOpen ? null : t.id)} aria-expanded={isOpen}>
                    <span className="pt-name">
                      <b>{t.symbol}</b> {t.name}
                      <i>
                        {t.legsText} · {day(t.expiry)}
                      </i>
                    </span>
                    <span className="pt-pnl">
                      {m == null ? (
                        <i>…</i>
                      ) : m.ok ? (
                        <>
                          <b className={m.pnl > 0 ? "up" : m.pnl < 0 ? "down" : ""}>{signed(m.pnl)}</b>
                          <i>{m.pnlPct != null ? `${m.pnlPct > 0 ? "+" : m.pnlPct < 0 ? "−" : ""}${Math.abs(m.pnlPct)}%` : ""}{m.expired ? " · expired" : ""}</i>
                        </>
                      ) : (
                        <i title={m.reason}>no mark</i>
                      )}
                    </span>
                  </button>
                  {isOpen ? (
                    <div className="pt-body">
                      <p className="td-meta">
                        Saved {new Date(t.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })} at{" "}
                        {t.net >= 0 ? `${fmtDollars(t.net * 100)} paid` : `${fmtDollars(-t.net * 100)} received`} per contract
                        {t.priceThen ? ` with ${t.symbol} at $${t.priceThen.toFixed(2)}` : ""}
                        {m && m.ok ? (m.value >= 0 ? `. Worth ${fmtDollars(m.value * 100)} now at mid.` : `. Costs ${fmtDollars(-m.value * 100)} to close now at mid.`) : m && !m.ok ? `. Can't mark it now: ${m.reason}.` : "."}
                      </p>
                      <PayoffChart pos={paperPosition(t)} price={price} target={null} include={t.priceThen ? [t.priceThen] : []} label={`${t.symbol} ${t.name}`} />
                      <div className="mk-acts">
                        <Link className="mk-btn" href={`/t/${t.symbol}#trade`}>
                          Open {t.symbol}
                        </Link>
                        <button type="button" className="mk-btn danger" onClick={() => removePaper(t.id)}>
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <div className="td-foot">
            <span className="td-meta">Practice only: kept in this browser, no money and no order. Marked at mid prices, so a real close would cost a bit more.</span>
          </div>
        </>
      )}
    </section>
  );
}

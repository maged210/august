// PAPER TRADES (REVIVAL P13) — a trade the reader saved from the finder, kept
// in their own browser only (nothing is sent or stored on a server), marked
// against today's delayed chain. PURE parts here; the component keeps them.
//
// THE MATH (fixed, documented, nothing tuned):
//   saved price = the natural price the finder showed (pay the ask, take the
//     bid), per share, positive = paid.
//   value now = each leg at its current mid (bid and ask averaged), bought
//     legs added and sold legs subtracted, per share.
//   profit or loss = (value now − saved price) × 100 per contract.
//   After expiry, each leg is worth what it's in the money at today's price.
// HONESTY: practice only. No money, no order, no broker. Mid prices flatter a
// little; a real close pays the spread.

import type { OptionChain, OptionRight } from "./options-ideas";
import { CONTRACT, type Position } from "./payoff";

export type PaperLeg = { right: OptionRight; strike: number; qty: number };

export type PaperTrade = {
  id: string;
  symbol: string;
  name: string;
  legsText: string;
  expiry: string;
  legs: PaperLeg[];
  /** per share at the saved price: positive = paid, negative = received */
  net: number;
  /** epoch ms */
  savedAt: number;
  /** the underlying's price when saved */
  priceThen: number | null;
};

export type PaperMark =
  | { ok: true; value: number; pnl: number; pnlPct: number | null; expired: boolean }
  | { ok: false; reason: string };

export const PAPER_KEY = "august.paper.v1";
export const PAPER_MAX = 30;
export const PAPER_RULES =
  "Practice only: saved in this browser, no money, no order. Saved at the price the finder showed. Marked at each leg's current mid (bid and ask averaged), so a real close would pay a little more. After expiry, each leg is worth what it's in the money at today's price.";

export function paperPosition(t: PaperTrade): Position {
  return { legs: t.legs.map((l) => ({ right: l.right, strike: l.strike, qty: l.qty })), net: t.net };
}

/** PURE. A saved trade marked against a chain read at `today` (YYYY-MM-DD). */
export function markPaper(t: PaperTrade, chain: OptionChain, today: string): PaperMark {
  const u = chain.underlying;
  const expired = t.expiry < today;
  let value = 0;
  for (const l of t.legs) {
    let px: number | null = null;
    if (expired) {
      if (u == null || !(u > 0)) return { ok: false, reason: "no price for the underlying" };
      px = l.right === "C" ? Math.max(0, u - l.strike) : Math.max(0, l.strike - u);
    } else {
      const q = chain.quotes.find((x) => x.expiry === t.expiry && x.right === l.right && x.strike === l.strike);
      if (!q || q.ask == null || !(q.ask > 0)) return { ok: false, reason: `no quote now for the ${l.strike} ${l.right === "C" ? "call" : "put"}` };
      px = q.bid != null && q.bid > 0 ? (q.bid + q.ask) / 2 : q.ask / 2;
    }
    value += l.qty * px;
  }
  const pnl = Math.round((value - t.net) * CONTRACT * 100) / 100;
  const risk = Math.abs(t.net) * CONTRACT;
  return { ok: true, value: Math.round(value * 100) / 100, pnl, pnlPct: risk > 0 ? Math.round((pnl / risk) * 1000) / 10 : null, expired };
}

/** PURE. Parse what was stored, dropping anything malformed. */
export function readPaper(raw: string | null): PaperTrade[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter(
      (t): t is PaperTrade =>
        t &&
        typeof t.id === "string" &&
        typeof t.symbol === "string" &&
        /^[A-Z]{1,5}$/.test(t.symbol) &&
        typeof t.expiry === "string" &&
        Array.isArray(t.legs) &&
        t.legs.every((l: PaperLeg) => (l.right === "C" || l.right === "P") && Number.isFinite(l.strike) && Number.isFinite(l.qty)) &&
        Number.isFinite(t.net),
    ).slice(0, PAPER_MAX);
  } catch {
    return [];
  }
}

// ── browser storage (client only) ───────────────────────────────────────────

const EVT = "august:paper";

export function loadPaper(): PaperTrade[] {
  try {
    return readPaper(window.localStorage.getItem(PAPER_KEY));
  } catch {
    return [];
  }
}

export function savePaper(list: PaperTrade[]): boolean {
  try {
    window.localStorage.setItem(PAPER_KEY, JSON.stringify(list.slice(0, PAPER_MAX)));
    window.dispatchEvent(new Event(EVT));
    return true;
  } catch {
    return false;
  }
}

export function addPaper(t: PaperTrade): boolean {
  const list = loadPaper().filter((x) => x.id !== t.id);
  return savePaper([t, ...list]);
}

export function removePaper(id: string): boolean {
  return savePaper(loadPaper().filter((x) => x.id !== id));
}

export function onPaperChange(fn: () => void): () => void {
  window.addEventListener(EVT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVT, fn);
    window.removeEventListener("storage", fn);
  };
}

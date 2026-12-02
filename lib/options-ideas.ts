// OPTIONS IDEAS (revival/p3-options) — a defined-risk debit vertical drawn
// from each LIVE equity idea, as PURE functions over the idea's own stated
// levels and a delayed options chain. No network, no React, node:test-friendly.
// The chain fetch lives in lib/options-chain.ts and is INJECTED here.
//
// THE LAW (DESIGN_LAWS L2, L11; CLAUDE.md):
//   - nothing here invents a number. Every price on a row is a quote the chain
//     carried; every derived figure (debit, max gain, max loss, breakeven,
//     reward/risk) is CALCULATED from those quotes and is labeled so.
//   - an idea that cannot be turned into a spread is SKIPPED WITH ITS REASON,
//     never silently dropped; a chain that didn't answer is a named failure,
//     never an empty list.
//   - this is arithmetic on someone else's quotes, not advice: the surface
//     says "Not a recommendation" in rendered text, and the wire carries the
//     disclaimer.
//
// THE SHAPE (fixed, documented, not tuned per row):
//   long  → CALL debit spread: buy the call nearest the entry, sell the call
//           nearest the target (above it).
//   short → PUT  debit spread: buy the put nearest the entry, sell the put
//           nearest the target (below it).
//   expiry: the NEAREST listed expiry 14–42 calendar days out (2–6 weeks).
//   price: NATURAL — pay the long leg's ask, receive the short leg's bid. That
//          is the conservative fill a reader could actually get on a delayed
//          quote; the mid is reported beside it, never instead of it.

import { readEntry, statedPriceNumbers, type IdeaEvaluation, type IdeaSide } from "@/lib/ideas";
import { causeOf, type SourceFailure, type WireRead } from "@/lib/wire";

// ── the chain shape every source maps into ────────────────────────────────────

export type OptionRight = "C" | "P";

/** One listed contract, as the chain quoted it. Absent quotes are null —
 *  never 0, because a zero bid and no bid are different facts. */
export type OptionQuote = {
  right: OptionRight;
  strike: number;
  /** YYYY-MM-DD */
  expiry: string;
  bid: number | null;
  ask: number | null;
  /** implied volatility as a decimal, when the source gave a plausible one */
  iv?: number;
  /** today's contracts traded, when the source gave it (REVIVAL P9) */
  volume?: number;
  /** open interest at the prior close, when the source gave it */
  oi?: number;
  /** last trade price, when the source gave one */
  last?: number;
};

export type OptionChain = {
  symbol: string;
  /** the underlying's price as the chain reported it (null when absent) */
  underlying: number | null;
  quotes: OptionQuote[];
  /** the source's own timestamp, VERBATIM (null when it gave none) — never
   *  re-zoned or re-stamped; the reader sees what the source said */
  stamp: string | null;
  /** when AUGUST fetched it (epoch ms) — a cache hit keeps the original */
  fetchedAt: number;
};

export type ChainResult = { ok: true; chain: OptionChain } | { ok: false; reason: string };

/** The injected fetcher: one symbol → its chain or a stated failure. */
export type ChainFetcher = (symbol: string) => Promise<ChainResult>;

// ── constants (one place, cited by the surfaces) ──────────────────────────────

export const MIN_DTE = 14;
export const MAX_DTE = 42;
export const CONTRACT_MULTIPLIER = 100;
/** the QUOTE_SUSPECT rule (lib/ideas): a stated level more than 3× from the
 *  live price is a split or a symbol mismatch, and is never priced */
export const SUSPECT_RATIO = 3;
/** most chains fetched per request — the route is public; a book of fifty
 *  live calls must not become fifty upstream fetches */
export const MAX_CHAINS = 8;

export const OPTIONS_SOURCE = "Cboe delayed quotes";
export const NOT_A_RECOMMENDATION = "Not a recommendation";
export const DEBIT_FORMULA = "net debit = long leg ask − short leg bid (natural)";
export const MAX_LOSS_FORMULA = "max loss = net debit × 100";
export const MAX_GAIN_FORMULA = "max gain = (strike width − net debit) × 100";
export const BREAKEVEN_FORMULA = "breakeven = long strike ± net debit";
export const RR_FORMULA = "reward/risk = max gain ÷ max loss";

/** FLOW · PROXY (the flow table, /api/intel/flow) — the label travels with
 *  every number: this is equity VOLUME, not options flow. */
export const FLOW_LABEL = "PROXY · UNUSUAL VOLUME";
export const FLOW_NOT = "not options flow";
export const FLOW_SOURCE = "Yahoo most-actives screener";
export const FLOW_FORMULA = "vol × avg = today's volume ÷ 3-month average daily volume";

// ── level reading ─────────────────────────────────────────────────────────────

/** The slice of a live idea this file reads — PublicIdea satisfies it. */
export type IdeaInput = {
  id: string;
  instrument: string;
  entry: string;
  target: string;
  stop?: string;
  side?: IdeaSide;
  evaluation?: IdeaEvaluation;
};

export type IdeaLevels = { side: "long" | "short"; entry: number; target: number; stop: number };

export type LevelsResult = { ok: true; levels: IdeaLevels } | { ok: false; reason: string };

/** Futures, crypto and index names the book uses that have no listed equity
 *  option root at the chain source. Free-form instruments, so the check is a
 *  shape test plus this short list — a miss here only costs one failed fetch
 *  that is then NAMED, never a fabricated chain. */
const NON_EQUITY = new Set([
  "NQ", "ES", "YM", "RTY", "MNQ", "MES", "CL", "GC", "SI", "NG", "ZB", "ZN", "6E",
  "BTC", "ETH", "SOL", "XRP", "DOGE", "SPX", "NDX", "VIX", "DXY",
]);

/** PURE. The option root for a free-form instrument, or null when it is not a
 *  plain listed-equity ticker ("NVDA" → "NVDA"; "NQ", "BTC-USD", "^VIX",
 *  "Nvidia" → null). */
export function optionRootOf(instrument: string): string | null {
  const s = (instrument ?? "").trim().toUpperCase().replace(/^\$/, "");
  if (!/^[A-Z]{1,5}$/.test(s)) return null;
  if (NON_EQUITY.has(s)) return null;
  return s;
}

/** PURE. The idea's numeric entry, target and stop — or why it has none.
 *
 *  A CONFIRMED side only: a stated long or short. A watch row, or a side the
 *  desk never stated (the blotter's derived side), is not a direction to
 *  spend premium on.
 *  entry  — the daily pass's parsed trigger when it read one, else the entry
 *           text's own parsed crossing (readEntry, side-aware: a crossing
 *           against the side is a parse failure), else the ONE price the
 *           entry language states. Two prices with no crossing is ambiguous.
 *  target — the first stated price on the target side of the entry.
 *  stop   — the stop field's first price on the stop side, else the stop the
 *           entry text names (readEntry). Required: a call with no stated
 *           risk is not a defined-risk idea. */
export function ideaLevels(idea: IdeaInput): LevelsResult {
  const side = idea.side;
  if (side !== "long" && side !== "short") {
    return { ok: false, reason: side === "watch" ? "watch row — no stated direction" : "no stated side" };
  }
  if (idea.evaluation?.state === "QUOTE_SUSPECT") {
    return { ok: false, reason: "quote suspect — level is more than 3× from the price" };
  }

  let entry: number | null = null;
  const ev = idea.evaluation;
  if (ev && ev.level != null && Number.isFinite(ev.level) && ev.level > 0) entry = ev.level;
  const read = readEntry(idea.entry ?? "", side);
  if (entry == null && read.trigger?.kind === "level") entry = read.trigger.level;
  if (entry == null && read.trigger == null) {
    const stated = [...statedPriceNumbers(idea.entry ?? "")].filter((n) => n !== read.stop?.level);
    if (stated.length === 1) entry = stated[0];
  }
  if (entry == null) return { ok: false, reason: "no single numeric entry" };

  const beyond = (n: number) => (side === "long" ? n > entry! : n < entry!);
  const behind = (n: number) => (side === "long" ? n < entry! : n > entry!);

  const target = [...statedPriceNumbers(idea.target ?? "")].find(beyond) ?? null;
  if (target == null) {
    return { ok: false, reason: `no numeric target ${side === "long" ? "above" : "below"} the entry` };
  }

  let stop: number | null = [...statedPriceNumbers(idea.stop ?? "")].find(behind) ?? null;
  if (stop == null && read.stop && behind(read.stop.level)) stop = read.stop.level;
  if (stop == null) {
    return { ok: false, reason: `no numeric stop ${side === "long" ? "below" : "above"} the entry` };
  }
  return { ok: true, levels: { side, entry, target, stop } };
}

// ── dates ─────────────────────────────────────────────────────────────────────

/** the ET calendar date (YYYY-MM-DD) of an instant — expiries are exchange
 *  dates, so "days out" is counted on New York's calendar */
export function etDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

/** PURE. Whole calendar days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  const p = (d: string) => {
    const [y, m, dd] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((p(to) - p(from)) / 86_400_000);
}

/** PURE. The nearest expiry MIN_DTE–MAX_DTE days out, or null. */
export function pickExpiry(expiries: readonly string[], today: string): { expiry: string; dte: number } | null {
  let best: { expiry: string; dte: number } | null = null;
  for (const e of new Set(expiries)) {
    const dte = daysBetween(today, e);
    if (dte < MIN_DTE || dte > MAX_DTE) continue;
    if (!best || dte < best.dte) best = { expiry: e, dte };
  }
  return best;
}

// ── the spread ────────────────────────────────────────────────────────────────

export type SpreadLeg = { right: OptionRight; strike: number; bid: number | null; ask: number | null };

export type DebitVertical = {
  strategy: "call debit spread" | "put debit spread";
  expiry: string;
  dte: number;
  /** bought */
  long: SpreadLeg;
  /** sold */
  short: SpreadLeg;
  width: number;
  /** natural, per share: long ask − short bid */
  debit: number;
  /** mid, per share — null when either leg lacks a two-sided quote */
  debitMid: number | null;
  /** per contract (× 100), dollars */
  maxGain: number;
  maxLoss: number;
  breakeven: number;
  rewardRisk: number;
  /** CALCULATED estimate, 0–1: the chance the underlying finishes past the
   *  breakeven at expiry, from the bought leg's implied volatility
   *  (lognormal, no drift). Null when the chain gave no IV or no price. */
  chanceOfProfit: number | null;
};

export type SpreadResult = { ok: true; spread: DebitVertical } | { ok: false; reason: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
const finite = (n: number | null): n is number => n != null && Number.isFinite(n);

/** PURE. Nearest strike to `level` among `strikes`; a tie takes the lower. */
export function nearestStrike(strikes: readonly number[], level: number): number | null {
  let best: number | null = null;
  for (const k of strikes) {
    if (best == null) best = k;
    else {
      const d = Math.abs(k - level);
      const bd = Math.abs(best - level);
      if (d < bd || (d === bd && k < best)) best = k;
    }
  }
  return best;
}

/** PURE. The debit vertical toward the target, priced off the chain — or the
 *  reason it can't be. Every refusal names its cause. */
export function buildVertical(chain: OptionChain, levels: IdeaLevels, now: number): SpreadResult {
  const right: OptionRight = levels.side === "long" ? "C" : "P";
  const u = chain.underlying;
  if (finite(u) && u > 0) {
    const ratio = Math.max(levels.entry / u, u / levels.entry);
    if (ratio > SUSPECT_RATIO) {
      return { ok: false, reason: "entry is more than 3× from the underlying (split or symbol mismatch)" };
    }
  }
  const sideQuotes = chain.quotes.filter((q) => q.right === right);
  if (sideQuotes.length === 0) return { ok: false, reason: `the chain lists no ${right === "C" ? "calls" : "puts"}` };

  const pick = pickExpiry(sideQuotes.map((q) => q.expiry), etDate(now));
  if (!pick) return { ok: false, reason: `no expiry ${MIN_DTE}–${MAX_DTE} days out` };

  const atExp = sideQuotes.filter((q) => q.expiry === pick.expiry);
  const strikes = [...new Set(atExp.map((q) => q.strike))].sort((a, b) => a - b);
  const lo = strikes[0];
  const hi = strikes[strikes.length - 1];
  if (levels.entry < lo || levels.entry > hi) return { ok: false, reason: "entry is outside the listed strikes" };
  if (levels.target < lo || levels.target > hi) return { ok: false, reason: "target is outside the listed strikes" };

  const kLong = nearestStrike(strikes, levels.entry)!;
  const kShort = nearestStrike(strikes, levels.target)!;
  const ordered = right === "C" ? kShort > kLong : kShort < kLong;
  if (kShort === kLong || !ordered) {
    return { ok: false, reason: "entry and target land on the same strike" };
  }

  const qLong = atExp.find((q) => q.strike === kLong)!;
  const qShort = atExp.find((q) => q.strike === kShort)!;
  if (!finite(qLong.ask) || qLong.ask <= 0) return { ok: false, reason: "no ask on the bought leg" };
  if (!finite(qShort.bid) || qShort.bid < 0) return { ok: false, reason: "no bid on the sold leg" };
  if (qShort.bid === 0 && (!finite(qShort.ask) || qShort.ask === 0)) {
    return { ok: false, reason: "the sold leg has no market (quoted 0 by 0)" };
  }
  if (finite(qLong.bid) && qLong.bid > qLong.ask) return { ok: false, reason: "the bought leg's quote is crossed" };
  if (finite(qShort.ask) && qShort.bid > qShort.ask) return { ok: false, reason: "the sold leg's quote is crossed" };

  const width = Math.abs(kShort - kLong);
  const debit = qLong.ask - qShort.bid;
  if (!(debit > 0)) return { ok: false, reason: "the quotes price no debit — stale or crossed, not computed" };
  if (debit >= width) return { ok: false, reason: "the debit is at or above the strike width — no reward to compute" };

  const mid = (q: OptionQuote) => (finite(q.bid) && finite(q.ask) ? (q.bid + q.ask) / 2 : null);
  const mL = mid(qLong);
  const mS = mid(qShort);
  const debitMid = mL != null && mS != null ? r2(mL - mS) : null;

  const maxLoss = debit * CONTRACT_MULTIPLIER;
  const maxGain = (width - debit) * CONTRACT_MULTIPLIER;
  return {
    ok: true,
    spread: {
      strategy: right === "C" ? "call debit spread" : "put debit spread",
      expiry: pick.expiry,
      dte: pick.dte,
      long: { right, strike: kLong, bid: qLong.bid, ask: qLong.ask },
      short: { right, strike: kShort, bid: qShort.bid, ask: qShort.ask },
      width: r2(width),
      debit: r2(debit),
      debitMid,
      maxGain: r2(maxGain),
      maxLoss: r2(maxLoss),
      breakeven: r2(right === "C" ? kLong + debit : kLong - debit),
      rewardRisk: r2(maxGain / maxLoss),
      chanceOfProfit: chanceBeyond(u, right === "C" ? kLong + debit : kLong - debit, qLong.iv, pick.dte, right),
    },
  };
}

/** PURE. Standard normal CDF (Abramowitz–Stegun 7.1.26, |err| < 1.5e-7). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export const CHANCE_FORMULA =
  "chance of profit ≈ N(±d2), d2 = [ln(price ÷ breakeven) − σ²t/2] ÷ σ√t, σ = bought leg's implied volatility, t = days ÷ 365";

/** PURE. Chance the underlying finishes beyond `breakeven` (above for calls,
 *  below for puts) at expiry. Null when any input is missing or not sane. */
export function chanceBeyond(price: number | null, breakeven: number, iv: number | null | undefined, dte: number, right: OptionRight): number | null {
  if (!finite(price) || price <= 0 || !(breakeven > 0) || !finite(iv ?? null) || !(dte > 0)) return null;
  const s = iv as number;
  const t = dte / 365;
  const d2 = (Math.log(price / breakeven) - (s * s * t) / 2) / (s * Math.sqrt(t));
  const p = right === "C" ? normCdf(d2) : normCdf(-d2);
  return Math.round(p * 1000) / 1000;
}

// ── the book → rows ───────────────────────────────────────────────────────────

export type OptionIdeaRow = {
  ideaId: string;
  instrument: string;
  levels: IdeaLevels;
  underlying: number | null;
  /** the chain source's own timestamp, verbatim */
  chainStamp: string | null;
  /** when AUGUST fetched the chain (epoch ms) */
  chainFetchedAt: number;
} & DebitVertical;

export type SkippedIdea = { ideaId: string; instrument: string; reason: string };

export type OptionsIdeasRead = {
  read: WireRead<OptionIdeaRow>;
  /** live ideas that could not become a spread, each with its reason */
  skipped: SkippedIdea[];
};

/** Build the rows for a book of live ideas (newest first — the book's own
 *  order is kept; rows are not ranked, because ranking reads as advice).
 *
 *  STATES (lib/wire, DESIGN_LAWS L11):
 *    the book unreadable                 → unavailable, the book's reason
 *    no idea qualifies                   → ok, no rows, every skip named
 *    every chain fetch failed            → unavailable, the chain's cause
 *    some chains failed                  → ok, rows + `failed` naming them
 *    chains answered, math refused all   → ok, no rows, every skip named */
export async function buildOptionsIdeas(
  book: WireRead<IdeaInput>,
  fetchChain: ChainFetcher,
  now: number = Date.now(),
): Promise<OptionsIdeasRead> {
  if (book.state === "unavailable") return { read: book, skipped: [] };

  const skipped: SkippedIdea[] = [];
  const eligible: Array<{ idea: IdeaInput; root: string; levels: IdeaLevels }> = [];
  for (const idea of book.rows) {
    const root = optionRootOf(idea.instrument);
    if (!root) {
      skipped.push({ ideaId: idea.id, instrument: idea.instrument, reason: "not a listed-equity option symbol" });
      continue;
    }
    const lv = ideaLevels(idea);
    if (!lv.ok) {
      skipped.push({ ideaId: idea.id, instrument: idea.instrument, reason: lv.reason });
      continue;
    }
    eligible.push({ idea, root, levels: lv.levels });
  }

  // one fetch per symbol, capped — the overflow is named, not dropped
  const roots: string[] = [];
  for (const e of eligible) if (!roots.includes(e.root)) roots.push(e.root);
  const fetched = roots.slice(0, MAX_CHAINS);
  const chains = new Map<string, ChainResult>();
  const settled = await Promise.allSettled(fetched.map((r) => fetchChain(r)));
  settled.forEach((s, i) => {
    chains.set(
      fetched[i],
      s.status === "fulfilled" ? s.value : { ok: false, reason: causeOf(s.reason, "the chain fetch failed") },
    );
  });

  const rows: OptionIdeaRow[] = [];
  const failed: SourceFailure[] = [];
  let attempted = 0;
  let answered = 0;
  for (const { idea, root, levels } of eligible) {
    const c = chains.get(root);
    if (!c) {
      skipped.push({ ideaId: idea.id, instrument: idea.instrument, reason: `over the ${MAX_CHAINS}-chain limit for one read` });
      continue;
    }
    attempted += 1;
    if (!c.ok) {
      if (!failed.some((f) => f.source === `Options · ${root}`)) failed.push({ source: `Options · ${root}`, reason: c.reason });
      continue;
    }
    answered += 1;
    const s = buildVertical(c.chain, levels, now);
    if (!s.ok) {
      skipped.push({ ideaId: idea.id, instrument: idea.instrument, reason: s.reason });
      continue;
    }
    rows.push({
      ideaId: idea.id,
      instrument: root,
      levels,
      underlying: c.chain.underlying,
      chainStamp: c.chain.stamp,
      chainFetchedAt: c.chain.fetchedAt,
      ...s.spread,
    });
  }

  if (attempted > 0 && answered === 0) {
    const causes = [...new Set(failed.map((f) => f.reason))];
    return {
      read: { state: "unavailable", reason: `the options chain didn't answer — ${causes.join("; ")}` },
      skipped,
    };
  }
  return { read: { state: "ok", rows, failed }, skipped };
}

// ── display helpers (shared by the card and any later surface) ────────────────

/** "+$412" / "−$88" / "$0" — whole dollars per contract */
export function fmtDollars(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const r = Math.round(n);
  const s = `$${Math.abs(r).toLocaleString("en-US")}`;
  return r < 0 ? `−${s}` : s;
}

/** "NVDA 190/200 C · Jan 16" — the legs in one line */
export function legsLine(row: Pick<DebitVertical, "long" | "short" | "expiry">): string {
  const k = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
  const [y, m, d] = row.expiry.split("-").map(Number);
  const exp = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${k(row.long.strike)}/${k(row.short.strike)} ${row.long.right} · ${exp}`;
}

// REVIVAL P10 — THE SWIPE DECK (Maged picked look A, Dec 2). The home screen is
// one trade per full-screen card: swipe or tap ✕ to skip, ✓ to follow the
// ticker for alerts, ★ to save it. This file is the PURE part: which ideas
// become cards, in what order, and the one calculated figure on each card.
//
// HONESTY: the card's ring is REWARD vs RISK, calculated from the idea's own
// stated entry, target and stop. It is never a probability; AUGUST has no
// model of the chance a trade works, so the card never claims one.

import type { PublicIdea } from "./ideas";
import { glanceOf, type Glance } from "./idea-glance";
import { fmtLevel } from "./idea-card";
import type { Setup } from "./setups";

export const DECK_MAX = 15;
/** a saved call older than this is not "today's" trade (REVIVAL P11) */
export const FRESH_DAYS = 14;
const DAY_MS = 86_400_000;

export type DeckCard = {
  id: string;
  /** "call" — the desk's stated idea; "screen" — today's calculated setup;
   *  "sample" — a MADE-UP placeholder (preview only, lib/samples) */
  kind: "call" | "screen" | "sample";
  glance: Glance;
  /** reward ÷ risk from the stated levels, or null when a level is missing or backwards */
  rr: number | null;
  createdAt: number;
  /** where "Why this trade" goes */
  href: string;
};

/** PURE. Reward ÷ risk from entry, target and stop. LONG wants
 *  stop < entry < target, SHORT the mirror; anything else is null, never a
 *  made-up figure. */
export function rewardRisk(g: Pick<Glance, "side" | "entry" | "target" | "stop">): number | null {
  if (!g.entry || g.target == null || g.stop == null) return null;
  const e = g.entry.level;
  let reward: number;
  let risk: number;
  if (g.side === "LONG") {
    reward = g.target - e;
    risk = e - g.stop;
  } else if (g.side === "SHORT") {
    reward = e - g.target;
    risk = g.stop - e;
  } else return null;
  if (!(reward > 0) || !(risk > 0)) return null;
  const rr = reward / risk;
  return Number.isFinite(rr) ? rr : null;
}

/** PURE. How full the ring is: reward's share of reward + risk (0..1). */
export function ringShare(rr: number | null): number {
  if (rr == null || !(rr > 0)) return 0;
  return rr / (rr + 1);
}

/** PURE. "2.4×" style label for the ring's middle. */
export function rrLabel(rr: number): string {
  return rr >= 10 ? `${Math.round(rr)}×` : `${rr.toFixed(1)}×`;
}

function rank(c: DeckCard): number {
  // full plans first (a stated call before a screen), then trades missing a
  // number, then watch-only
  if (c.glance.side === "WATCH") return 4;
  if (c.rr == null) return 3;
  return c.kind === "call" ? 0 : c.kind === "screen" ? 1 : 2;
}

function stamp(idea: Pick<PublicIdea, "createdAt">): number {
  const t = typeof idea.createdAt === "number" ? idea.createdAt : Date.parse(String(idea.createdAt));
  return Number.isFinite(t) ? t : 0;
}

/** PURE. Is a saved call still one of today's trades? Open (no outcome), not
 *  gone stale or quote-suspect at the daily pass, and stated in the last
 *  FRESH_DAYS days. An undated call is not called fresh. */
export function isFresh(idea: PublicIdea, now: number): boolean {
  if (!idea || idea.outcome) return false;
  const st = idea.evaluation?.state;
  if (st === "STALE" || st === "QUOTE_SUSPECT") return false;
  const t = stamp(idea);
  return t > 0 && now - t <= FRESH_DAYS * DAY_MS;
}

/** PURE. A screen setup as a card. Its line says what it is in plain words. */
export function setupCard(s: Setup): DeckCard {
  const side = s.side === "long" ? "LONG" : "SHORT";
  const dir = s.side === "long" ? "above" : "below";
  const glance: Glance = {
    sym: s.sym,
    side,
    entry: { level: s.entry, dir },
    target: s.target,
    stop: s.stop,
    line: s.sample
      ? "Made-up sample idea to show the layout. Not a real call."
      : s.kind === "pullback"
        ? s.side === "long"
          ? `Uptrend, pulled back to its 20-day average. Acts on a move above ${fmtLevel(s.entry)}.`
          : `Downtrend, bounced to its 20-day average. Acts on a move below ${fmtLevel(s.entry)}.`
        : s.side === "long"
          ? `${s.distPct.toFixed(1)}% under its 20-day high. Acts on a move above ${fmtLevel(s.entry)}.`
          : `${s.distPct.toFixed(1)}% over its 20-day low. Acts on a move below ${fmtLevel(s.entry)}.`,
  };
  return { id: s.id, kind: s.sample ? "sample" : "screen", glance, rr: rewardRisk(glance), createdAt: s.asOf * 1000, href: `/t/${encodeURIComponent(s.sym)}` };
}

/** PURE. The cards: today's open calls and today's screen setups, full plans
 *  first (a stated call, then a screen, then a made-up sample), newest first inside each group, at
 *  most `max`. A screen setup for a symbol a fresh call already covers is
 *  left out so one ticker never shows twice. */
export function deckOf(ideas: PublicIdea[], setups: Setup[] = [], now: number = Date.now(), max = DECK_MAX): DeckCard[] {
  const cards: DeckCard[] = [];
  const seen = new Set<string>();
  const syms = new Set<string>();
  for (const idea of ideas) {
    if (!idea || seen.has(idea.id)) continue;
    if (!idea.instrument || !idea.instrument.trim()) continue;
    if (!isFresh(idea, now)) continue;
    seen.add(idea.id);
    const glance = glanceOf(idea);
    syms.add(glance.sym);
    cards.push({ id: idea.id, kind: "call", glance, rr: rewardRisk(glance), createdAt: stamp(idea), href: `/ideas/${encodeURIComponent(idea.id)}` });
  }
  for (const s of setups) {
    if (!s || seen.has(s.id) || syms.has(s.sym)) continue;
    seen.add(s.id);
    syms.add(s.sym);
    cards.push(setupCard(s));
  }
  cards.sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt);
  return cards.slice(0, Math.max(0, max));
}

// ── saved cards (this device only) ──────────────────────────────────────────

export const SAVED_KEY = "aug-saved";
export const SAVED_MAX = 50;

export type SavedCard = { id: string; sym: string; side: Glance["side"]; at: number };

/** PURE. A stored value → a clean saved list (bad entries dropped). */
export function parseSaved(raw: string | null): SavedCard[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter(
        (x): x is SavedCard =>
          !!x &&
          typeof x === "object" &&
          typeof (x as SavedCard).id === "string" &&
          typeof (x as SavedCard).sym === "string" &&
          ["LONG", "SHORT", "WATCH"].includes((x as SavedCard).side) &&
          typeof (x as SavedCard).at === "number",
      )
      .slice(0, SAVED_MAX);
  } catch {
    return [];
  }
}

/** PURE. Add a card to the saved list: newest first, no duplicates, capped. */
export function addSaved(list: SavedCard[], card: SavedCard): SavedCard[] {
  return [card, ...list.filter((s) => s.id !== card.id)].slice(0, SAVED_MAX);
}

/** PURE. Remove a card from the saved list. */
export function removeSaved(list: SavedCard[], id: string): SavedCard[] {
  return list.filter((s) => s.id !== id);
}

/** PURE. A typed ticker → a clean symbol, or null. */
export function cleanTicker(input: string): string | null {
  const s = input.trim().toUpperCase().replace(/^\$/, "");
  return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s) ? s : null;
}

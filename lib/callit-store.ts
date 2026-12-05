// REVIVAL P19 — CALL IT, server side: the cards, the crowd split, each
// player's pick and score. Picks are stored only where writes are allowed
// (lib/write-guard); the read-only preview keeps picks on the device.
//
// Keys (Upstash):
//   august:callit:meta          hash id → JSON { symbol, reportDay, session, movePct, earningsAt }
//   august:callit:crowd:{id}    hash { bigger, smaller } counts
//   august:callit:picks:{id}    hash principal → "bigger" | "smaller"
//   august:callit:score         hash principal → JSON CallScore
//   august:callit:done          hash id → JSON { actualPct } once graded

import { Redis } from "@upstash/redis";
import { BOARD_STOCKS, getBoard } from "./market-board";
import { getOptionChain } from "./options-chain";
import { etDay, expectedMove } from "./earnings";
import { sessionOf } from "./radar";
import {
  CALLIT_MAX_CARDS,
  CALLIT_WINDOW_DAYS,
  EMPTY_SCORE,
  cardId,
  rankPlayers,
  recentOnly,
  toResult,
  type CallCard,
  type CallResult,
  type CallPick,
  type CallScore,
  type Session,
} from "./callit";

const K_META = "august:callit:meta";
const K_CROWD = (id: string) => `august:callit:crowd:${id}`;
const K_PICKS = (id: string) => `august:callit:picks:${id}`;
const K_SCORE = "august:callit:score";
const K_DONE = "august:callit:done";
const TTL_S = 45 * 86_400;

export type CardMeta = { symbol: string; reportDay: string; session: Session; movePct: number; earningsAt: number };

let _redis: Redis | null | undefined;
function getRedis(): Redis | null {
  if (_redis !== undefined) return _redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    _redis = url && token && url.startsWith("https://") ? new Redis({ url, token }) : null;
  } catch {
    _redis = null;
  }
  return _redis;
}

const parse = <T,>(raw: unknown): T | null => {
  if (raw == null) return null;
  if (typeof raw === "object") return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return null;
  }
};

let cardsCache: { at: number; cards: Omit<CallCard, "crowd" | "mine">[]; next: { symbol: string; earningsAt: number } | null } | null = null;
const CARDS_TTL = 10 * 60_000;

/** The big names reporting in the next two weeks whose options price a move. */
export async function upcomingCards(now: number = Date.now()): Promise<
  { ok: true; cards: Omit<CallCard, "crowd" | "mine">[]; next: { symbol: string; earningsAt: number } | null } | { ok: false; reason: string }
> {
  if (cardsCache && now - cardsCache.at < CARDS_TTL) return { ok: true, cards: cardsCache.cards, next: cardsCache.next };
  const b = await getBoard();
  if (!b.ok) return { ok: false, reason: b.reason };
  if (b.source !== "quote") return { ok: false, reason: "earnings dates aren't in this read just now" };
  const stocks = new Set(BOARD_STOCKS.map((s) => s.symbol));
  const dated = b.rows
    .filter((r) => stocks.has(r.symbol) && r.earningsAt != null && r.earningsAt > now)
    .sort((a, c) => (a.earningsAt as number) - (c.earningsAt as number));
  const soon = dated.filter((r) => (r.earningsAt as number) <= now + CALLIT_WINDOW_DAYS * 86_400_000).slice(0, CALLIT_MAX_CARDS + 2);
  const cards: Omit<CallCard, "crowd" | "mine">[] = [];
  let i = 0;
  const worker = async () => {
    while (i < soon.length) {
      const r = soon[i++];
      const at = r.earningsAt as number;
      const chain = await getOptionChain(r.symbol);
      const mv = chain.ok ? expectedMove(chain.chain, etDay(at)) : null;
      if (!mv || !(mv.movePct > 0)) continue;
      const reportDay = etDay(at);
      cards.push({
        id: cardId(r.symbol, reportDay),
        symbol: r.symbol,
        name: r.name,
        price: chain.ok && chain.chain.underlying ? chain.chain.underlying : r.price,
        earningsAt: at,
        reportDay,
        session: sessionOf(at),
        estimated: r.earningsEstimated,
        movePct: mv.movePct,
        low: mv.low,
        high: mv.high,
      });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  cards.sort((a, c) => a.earningsAt - c.earningsAt);
  const top = cards.slice(0, CALLIT_MAX_CARDS);
  const later = dated.find((r) => !top.some((c) => c.symbol === r.symbol));
  const next = top.length ? null : later ? { symbol: later.symbol, earningsAt: later.earningsAt as number } : null;
  cardsCache = { at: now, cards: top, next };
  return { ok: true, cards: top, next };
}

/** Crowd counts and this player's picks for the cards. Never throws. */
export async function readCardState(
  ids: readonly string[],
  principal: string | null,
): Promise<Map<string, { crowd: { bigger: number; smaller: number } | null; mine: CallPick | null }>> {
  const out = new Map<string, { crowd: { bigger: number; smaller: number } | null; mine: CallPick | null }>();
  const r = getRedis();
  for (const id of ids) out.set(id, { crowd: null, mine: null });
  if (!r || !ids.length) return out;
  try {
    await Promise.all(
      ids.map(async (id) => {
        const [crowd, mine] = await Promise.all([
          r.hgetall<Record<string, unknown>>(K_CROWD(id)),
          principal ? r.hget<string>(K_PICKS(id), principal) : Promise.resolve(null),
        ]);
        const bigger = Number(crowd?.bigger ?? 0) || 0;
        const smaller = Number(crowd?.smaller ?? 0) || 0;
        out.set(id, {
          crowd: bigger + smaller > 0 ? { bigger, smaller } : null,
          mine: mine === "bigger" || mine === "smaller" ? mine : null,
        });
      }),
    );
  } catch (e) {
    console.error("[callit] state:", e);
  }
  return out;
}

/** Store one pick. One per player per card, locked once the report is out. */
export async function recordPick(
  principal: string,
  card: Omit<CallCard, "crowd" | "mine">,
  pick: CallPick,
  now: number = Date.now(),
): Promise<{ ok: true; mine: CallPick; crowd: { bigger: number; smaller: number } } | { ok: false; error: string }> {
  const r = getRedis();
  if (!r) return { ok: false, error: "store_unconfigured" };
  if (now >= card.earningsAt) return { ok: false, error: "Picks are closed: the report is out." };
  const set = await r.hsetnx(K_PICKS(card.id), principal, pick);
  if (set) {
    await r.hincrby(K_CROWD(card.id), pick, 1);
    const meta: CardMeta = { symbol: card.symbol, reportDay: card.reportDay, session: card.session, movePct: card.movePct, earningsAt: card.earningsAt };
    await r.hsetnx(K_META, card.id, JSON.stringify(meta));
    await Promise.all([r.expire(K_PICKS(card.id), TTL_S), r.expire(K_CROWD(card.id), TTL_S)]);
  }
  const [mine, crowd] = await Promise.all([r.hget<string>(K_PICKS(card.id), principal), r.hgetall<Record<string, unknown>>(K_CROWD(card.id))]);
  return {
    ok: true,
    mine: mine === "smaller" ? "smaller" : "bigger",
    crowd: { bigger: Number(crowd?.bigger ?? 0) || 0, smaller: Number(crowd?.smaller ?? 0) || 0 },
  };
}

export async function readScore(principal: string): Promise<CallScore> {
  const r = getRedis();
  if (!r) return { ...EMPTY_SCORE };
  return parse<CallScore>(await r.hget(K_SCORE, principal).catch(() => null)) ?? { ...EMPTY_SCORE };
}

/** Open cards (picked on, not yet graded). */
export async function openCards(): Promise<Array<{ id: string; meta: CardMeta }>> {
  const r = getRedis();
  if (!r) return [];
  const [meta, done] = await Promise.all([r.hgetall<Record<string, unknown>>(K_META), r.hgetall<Record<string, unknown>>(K_DONE)]);
  return Object.entries(meta ?? {})
    .filter(([id]) => !done || !(id in done))
    .map(([id, raw]) => ({ id, meta: parse<CardMeta>(raw) }))
    .filter((x): x is { id: string; meta: CardMeta } => !!x.meta);
}

export async function picksFor(id: string): Promise<Record<string, CallPick>> {
  const r = getRedis();
  if (!r) return {};
  const all = (await r.hgetall<Record<string, string>>(K_PICKS(id))) ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v === "bigger" || v === "smaller")) as Record<string, CallPick>;
}

export async function saveScore(principal: string, s: CallScore): Promise<void> {
  const r = getRedis();
  if (r) await r.hset(K_SCORE, { [principal]: JSON.stringify(s) });
}

/** Mark a card graded; false when another run already did. */
export async function markDone(id: string, actualPct: number): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  return (await r.hsetnx(K_DONE, id, JSON.stringify({ actualPct }))) === 1;
}

/** The top players and where this player stands. Names come from the Pit;
 *  never an email. REVIVAL P20: top 10 plus your own rank. */
export async function standings(
  me: string | null,
  max = 10,
): Promise<{ top: Array<{ name: string; rank: number; right: number; best: number; you: boolean }>; mine: { rank: number; of: number; right: number; total: number } | null }> {
  const r = getRedis();
  if (!r) return { top: [], mine: null };
  try {
    const all = (await r.hgetall<Record<string, unknown>>(K_SCORE)) ?? {};
    const rows = Object.entries(all)
      .map(([pid, raw]) => ({ pid, s: parse<CallScore>(raw) }))
      .filter((x): x is { pid: string; s: CallScore } => !!x.s);
    const { top, mine } = rankPlayers(rows, me, max);
    const { getPlayer } = await import("./pit");
    const named = await Promise.all(
      top.map(async (x) => {
        const p = await getPlayer(x.pid).catch(() => null);
        const name = p?.name && p.name !== "PLAYER" ? p.name : "Anonymous";
        return { name, rank: x.rank, right: x.s.right, best: x.s.best, you: x.pid === me };
      }),
    );
    return { top: named, mine: mine ? { rank: mine.rank, of: mine.of, right: mine.s.right, total: mine.s.total } : null };
  } catch {
    return { top: [], mine: null };
  }
}

/** Graded cards from the last three weeks, newest first, with how the crowd did. */
export async function recentResults(now: number = Date.now(), max = 6): Promise<CallResult[]> {
  const r = getRedis();
  if (!r) return [];
  try {
    const [meta, done] = await Promise.all([r.hgetall<Record<string, unknown>>(K_META), r.hgetall<Record<string, unknown>>(K_DONE)]);
    const graded = Object.entries(done ?? {})
      .map(([id, raw]) => ({ id, d: parse<{ actualPct: number }>(raw), m: parse<CardMeta>((meta ?? {})[id]) }))
      .filter((x): x is { id: string; d: { actualPct: number }; m: CardMeta } => !!x.d && !!x.m && Number.isFinite(x.d.actualPct));
    const rows = await Promise.all(
      graded.map(async (x) => {
        const c = await r.hgetall<Record<string, unknown>>(K_CROWD(x.id)).catch(() => null);
        const bigger = Number(c?.bigger ?? 0) || 0;
        const smaller = Number(c?.smaller ?? 0) || 0;
        return toResult(x.id, x.m, x.d.actualPct, bigger + smaller ? { bigger, smaller } : null);
      }),
    );
    return recentOnly(rows, now, 21, max);
  } catch (e) {
    console.error("[callit] results:", e);
    return [];
  }
}

/** What August stored for a card when someone picked it, or null. */
export async function storedMeta(id: string): Promise<CardMeta | null> {
  const r = getRedis();
  if (!r) return null;
  return parse<CardMeta>(await r.hget(K_META, id).catch(() => null));
}

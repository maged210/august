// REVIVAL P9 — FOLLOW A TICKER, GET AN ALERT. A visitor (signed in or not —
// the Pit's principal, u:<email> | v:<visitorId>) follows up to MAX_FOLLOWS
// tickers. Once a trading day, near the close (vercel.json), the alert cron
// reads the unusual-activity feed for every followed ticker and pushes ONE
// alert per principal per ticker per day to the devices that principal
// already subscribed through the existing push setup (lib/push).
//
// Writes are guarded like every other write (lib/write-guard): previews are
// read-only unless PREVIEW_WRITES=1, so following on a preview answers 503.
//
// PURE: normalizeTicker, toggleFollow, followersByTicker, composeFollowAlert.

import { Redis } from "@upstash/redis";
import type { UnusualRow } from "@/lib/unusual-options";

export const MAX_FOLLOWS = 10;
const K_FOLLOWS = "august:follows:v1"; // hash principal → JSON string[]
const K_SENT = (day: string) => `august:follows:sent:${day}`; // hash "principal|TICKER" → 1

/** PURE. A plain US ticker, else null. */
export function normalizeTicker(raw: unknown): string | null {
  const t = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z]{1,5}$/.test(t) ? t : null;
}

/** PURE. The list after following (on) or unfollowing (off) a ticker.
 *  Following past the cap is refused (null) — never a silent drop. */
export function toggleFollow(list: readonly string[], ticker: string, on: boolean): string[] | null {
  const clean = list.filter((t) => normalizeTicker(t) === t);
  if (!on) return clean.filter((t) => t !== ticker);
  if (clean.includes(ticker)) return clean;
  if (clean.length >= MAX_FOLLOWS) return null;
  return [...clean, ticker];
}

/** PURE. principal → tickers  ⇒  ticker → principals */
export function followersByTicker(all: Record<string, readonly string[]>): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [p, list] of Object.entries(all)) {
    for (const t of list) {
      const k = normalizeTicker(t);
      if (!k) continue;
      m.set(k, [...(m.get(k) ?? []), p]);
    }
  }
  return m;
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/** PURE. One short push for one ticker's flagged contracts, or null. */
export function composeFollowAlert(ticker: string, rows: readonly UnusualRow[]): { title: string; body: string; url: string; tag: string } | null {
  if (rows.length === 0) return null;
  const top = rows[0];
  const kind = top.right === "C" ? "calls" : "puts";
  const prem = top.premium != null ? `, about ${money(top.premium)}` : "";
  const more = rows.length > 1 ? ` (+${rows.length - 1} more)` : "";
  return {
    title: `${ticker}: unusual options activity`,
    body: `$${top.strike} ${kind} for ${top.expiry}: ${top.volume.toLocaleString("en-US")} contracts${prem}${more}. Delayed data.`,
    url: `/t/${ticker}`,
    tag: `follow-${ticker}`,
  };
}

/** PURE. Parse one stored list defensively. */
export function parseFollowList(v: unknown): string[] {
  let arr: unknown = v;
  if (typeof v === "string") {
    try {
      arr = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map(normalizeTicker).filter((t): t is string => !!t).slice(0, MAX_FOLLOWS);
}

// ── store ───────────────────────────────────────────────────────────────────

export type FollowKv = {
  hget(key: string, field: string): Promise<unknown>;
  hset(key: string, fields: Record<string, unknown>): Promise<unknown>;
  hgetall(key: string): Promise<unknown>;
  hdel(key: string, field: string): Promise<unknown>;
  expire(key: string, seconds: number): Promise<unknown>;
};

let _redis: Redis | null | undefined;
function getRedis(): FollowKv | null {
  if (_redis !== undefined) return _redis as FollowKv | null;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    _redis = url && token && url.startsWith("https://") ? new Redis({ url, token }) : null;
  } catch {
    _redis = null;
  }
  return _redis as FollowKv | null;
}

export function followsConfigured(): boolean {
  return getRedis() !== null;
}

export async function readFollows(principal: string, kv: FollowKv | null = getRedis()): Promise<string[]> {
  if (!kv) return [];
  return parseFollowList(await kv.hget(K_FOLLOWS, principal));
}

export async function setFollow(
  principal: string,
  ticker: string,
  on: boolean,
  kv: FollowKv | null = getRedis(),
): Promise<{ ok: true; list: string[] } | { ok: false; error: string }> {
  if (!kv) return { ok: false, error: "store_unconfigured" };
  const cur = await readFollows(principal, kv);
  const next = toggleFollow(cur, ticker, on);
  if (!next) return { ok: false, error: `You can follow up to ${MAX_FOLLOWS} tickers.` };
  if (next.length === 0) await kv.hdel(K_FOLLOWS, principal);
  else await kv.hset(K_FOLLOWS, { [principal]: JSON.stringify(next) });
  return { ok: true, list: next };
}

export async function readAllFollows(kv: FollowKv | null = getRedis()): Promise<Record<string, string[]>> {
  if (!kv) return {};
  const raw = ((await kv.hgetall(K_FOLLOWS)) ?? {}) as Record<string, unknown>;
  const out: Record<string, string[]> = {};
  for (const [p, v] of Object.entries(raw)) {
    const list = parseFollowList(v);
    if (list.length) out[p] = list;
  }
  return out;
}

/** true when this principal already got today's alert for this ticker;
 *  otherwise marks it sent and returns false (best-effort dedupe). */
export async function alreadyAlerted(day: string, principal: string, ticker: string, kv: FollowKv | null = getRedis()): Promise<boolean> {
  if (!kv) return true;
  const key = K_SENT(day);
  const field = `${principal}|${ticker}`;
  if (await kv.hget(key, field)) return true;
  await kv.hset(key, { [field]: 1 });
  await kv.expire(key, 3 * 86_400);
  return false;
}

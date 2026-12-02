// THE OPTIONS CHAIN (revival/p3-options) — SERVER ONLY at the call site
// (getOptionChain fetches); parseCboeChain and parseOcc are PURE and tested.
//
// SOURCE: Cboe's free public delayed-quotes JSON —
//   https://cdn.cboe.com/api/global/delayed_quotes/options/{SYMBOL}.json
// Keyless, no account, read-only GET. Owner's default: free sources only, no
// key, no spend. The quotes are DELAYED (Cboe's public feed) and every surface
// labels them so; the payload's own timestamp rides along verbatim.
//
// HONESTY (DESIGN_LAWS L11): a failed fetch, a timeout, a 4xx/5xx, or a body
// in a shape this file does not recognise is a NAMED failure — never an empty
// chain, never a guessed one. The reader-facing causes carry no URL and no
// upstream text (the wire is public and republished — lib/wire's split); the
// operator gets the detail in the log.
//
// CACHE: in-process, per symbol — 5 minutes for a good chain (the source is
// delayed; re-pulling a multi-megabyte payload faster buys nothing), 60s for
// a failure (so an outage isn't hammered once per viewer, and a recovery is
// still seen within a minute). Only the PARSED quotes are kept, never the raw
// body. A cache hit keeps its original fetchedAt — it is exactly as old as its
// fetch (fix/quote-age).

import type { ChainResult, OptionChain, OptionQuote, OptionRight } from "@/lib/options-ideas";

const CBOE_BASE = "https://cdn.cboe.com/api/global/delayed_quotes/options/";
export const CHAIN_TIMEOUT_MS = 8_000;
export const CHAIN_TTL_MS = 5 * 60_000;
export const CHAIN_FAIL_TTL_MS = 60_000;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

// ── pure parsing ──────────────────────────────────────────────────────────────

/** PURE. An OCC option symbol ("AAPL250117C00190000") → its parts, or null.
 *  Strike is the last 8 digits ÷ 1000. */
export function parseOcc(
  sym: string,
): { root: string; expiry: string; right: OptionRight; strike: number } | null {
  const m = /^([A-Z0-9.]+?)\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec((sym ?? "").trim().toUpperCase());
  if (!m) return null;
  const [, root, yy, mm, dd, right, k] = m;
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const strike = Number(k) / 1000;
  if (!(strike > 0)) return null;
  return { root, expiry: `20${yy}-${mm}-${dd}`, right: right as OptionRight, strike };
}

/** a quote field: a finite, non-negative number, else null (absent ≠ zero) */
function px(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** PURE. Cboe's delayed-quotes body → an OptionChain, or the reason it can't
 *  be read. Only STANDARD contracts on the requested root are kept: an
 *  adjusted root ("AAPL1") carries a non-standard deliverable, and pricing a
 *  spread on it as if it were 100 shares would be a wrong number. */
export function parseCboeChain(raw: unknown, symbol: string, fetchedAt: number): ChainResult {
  const SHAPE = "the chain answered in a shape AUGUST doesn't read";
  if (!raw || typeof raw !== "object") return { ok: false, reason: SHAPE };
  const top = raw as Record<string, unknown>;
  const data = top.data;
  if (!data || typeof data !== "object") return { ok: false, reason: SHAPE };
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.options)) return { ok: false, reason: SHAPE };

  const root = symbol.trim().toUpperCase();
  const quotes: OptionQuote[] = [];
  for (const o of d.options) {
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    const occ = parseOcc(String(r.option ?? ""));
    if (!occ || occ.root !== root) continue;
    const iv = px(r.iv);
    const volume = px(r.volume);
    const oi = px(r.open_interest);
    const last = px(r.last_trade_price);
    quotes.push({
      right: occ.right,
      strike: occ.strike,
      expiry: occ.expiry,
      bid: px(r.bid),
      ask: px(r.ask),
      // implied volatility as a decimal (0.35 = 35%); kept only when plausible
      ...(iv !== null && iv > 0.01 && iv < 5 ? { iv } : {}),
      // REVIVAL P9: activity fields for the unusual-activity feed (absent ≠ 0)
      ...(volume !== null ? { volume: Math.round(volume) } : {}),
      ...(oi !== null ? { oi: Math.round(oi) } : {}),
      ...(last !== null && last > 0 ? { last } : {}),
    });
  }
  if (quotes.length === 0) return { ok: false, reason: `the chain listed no standard ${root} contracts` };

  const u = px(d.current_price);
  const stamp = typeof top.timestamp === "string" && top.timestamp.trim() ? top.timestamp.trim() : null;
  const chain: OptionChain = { symbol: root, underlying: u != null && u > 0 ? u : null, quotes, stamp, fetchedAt };
  return { ok: true, chain };
}

/** PURE. An HTTP status → the reader-facing cause (no URL, no body). */
export function chainStatusCause(status: number, symbol: string): string {
  // Cboe's CDN answers 403 both for a symbol with no options file and when it
  // turns a server away, so a 403 says both rather than guess which.
  if (status === 403) return `Cboe has no options for ${symbol} or refused the read (HTTP 403)`;
  if (status === 404) return `Cboe lists no options for ${symbol} (HTTP 404)`;
  if (status === 429) return "Cboe rate limited the read (HTTP 429)";
  return `Cboe answered HTTP ${status}`;
}

// ── the fetch + cache ─────────────────────────────────────────────────────────

type CacheEntry = { exp: number; result: ChainResult };
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<ChainResult>>();

async function fetchCboeChain(symbol: string): Promise<ChainResult> {
  const at = Date.now();
  let res: Response;
  try {
    res = await fetch(`${CBOE_BASE}${encodeURIComponent(symbol)}.json`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(CHAIN_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error(`[options-chain] ${symbol} fetch failed:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
    return { ok: false, reason: timeout ? `Cboe gave no answer in ${CHAIN_TIMEOUT_MS / 1000}s` : "Cboe couldn't be reached" };
  }
  if (!res.ok) {
    console.error(`[options-chain] ${symbol} HTTP ${res.status}`);
    return { ok: false, reason: chainStatusCause(res.status, symbol) };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch (e) {
    console.error(`[options-chain] ${symbol} body unreadable:`, e instanceof Error ? e.message : e);
    return { ok: false, reason: "the chain's answer couldn't be read" };
  }
  return parseCboeChain(body, symbol, at);
}

// ── the provider switch (REVIVAL P9b) ────────────────────────────────────────
// Cboe's CDN refuses the Vercel server (HTTP 403), so the owner chose Yahoo's
// free data for now. OPTIONS_PROVIDER picks the source: "yahoo" (default) or
// "cboe". A paid real-time feed slots in here as one more case.

export type ChainProvider = "yahoo" | "cboe";

/** PURE. The configured chain source; anything unknown falls back to Yahoo. */
export function chainProvider(env: Record<string, string | undefined> = process.env): ChainProvider {
  const v = (env.OPTIONS_PROVIDER ?? "").trim().toLowerCase();
  return v === "cboe" ? "cboe" : "yahoo";
}

/** PURE. How a surface names the source: the long name and a short tag. */
export function chainSource(p: ChainProvider = chainProvider()): { name: string; short: string } {
  return p === "cboe"
    ? { name: "Cboe delayed quotes", short: "Cboe" }
    : { name: "Yahoo Finance delayed quotes", short: "Yahoo" };
}

async function fetchChain(symbol: string): Promise<ChainResult> {
  if (chainProvider() === "cboe") return fetchCboeChain(symbol);
  const { fetchYahooChain } = await import("@/lib/yahoo-options");
  return fetchYahooChain(symbol);
}

/** One symbol's delayed chain, cached in-process. Never throws. */
export async function getOptionChain(symbol: string): Promise<ChainResult> {
  const key = symbol.trim().toUpperCase();
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.exp > now) return hit.result;
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = fetchChain(key)
    .catch((e): ChainResult => {
      console.error(`[options-chain] ${key}:`, e);
      return { ok: false, reason: "the chain fetch failed" };
    })
    .then((result) => {
      // only an EXPIRED entry is ever replaced; a failure is held 60s, then retried
      cache.set(key, { exp: Date.now() + (result.ok ? CHAIN_TTL_MS : CHAIN_FAIL_TTL_MS), result });
      return result;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

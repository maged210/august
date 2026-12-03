// YAHOO OPTIONS CHAIN (REVIVAL P9b) — SERVER ONLY at the call site.
//
// WHY: Cboe's free delayed-quotes CDN answers HTTP 403 to the Vercel server
// for every symbol, so the unusual-activity feed and the options slips had no
// data. The owner chose Yahoo Finance's free options data "for now" (Dec 2).
// It is UNOFFICIAL: no key, no account, and Yahoo can change or close it
// without notice. Quotes are delayed and every surface says so.
//
// HOW: Yahoo's options endpoint wants the same cookie + "crumb" pair its own
// pages use. We get them the ordinary way (one cookie request, one crumb
// request), keep them in-process for 30 minutes, and refresh once on a 401.
// One chain read = the expiry list plus up to MAX_EXPIRIES dated reads, merged
// into the same OptionChain shape the Cboe parser produced, so nothing
// downstream changes. Swap back or to a paid feed with OPTIONS_PROVIDER
// (lib/options-chain).
//
// HONESTY (DESIGN_LAWS L11): every failure is NAMED, with no URL and no
// upstream text in the reader-facing reason; the operator gets the detail in
// the log. A partial read (some expiries failed) keeps what did read.

import type { ChainResult, OptionChain, OptionQuote, OptionRight } from "@/lib/options-ideas";
import { parseOcc } from "@/lib/options-chain";

export const YAHOO_SOURCE = "Yahoo Finance delayed quotes";
export const YAHOO_SHORT = "Yahoo";
export const YAHOO_TIMEOUT_MS = 8_000;
export const MAX_EXPIRIES = 6;
const SESSION_TTL_MS = 30 * 60_000;
const HOST = "https://query2.finance.yahoo.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// ── pure ─────────────────────────────────────────────────────────────────────

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export type YahooRead =
  | { ok: true; quotes: OptionQuote[]; underlying: number | null; stamp: string | null; expirations: number[] }
  | { ok: false; reason: string };

/** PURE. One Yahoo options answer → its quotes, the underlying, and the list
 *  of expiry dates (epoch seconds) it offers. Only standard contracts on the
 *  requested root are kept, as with Cboe. */
export function parseYahooOptions(raw: unknown, symbol: string): YahooRead {
  const SHAPE = "the chain answered in a shape AUGUST doesn't read";
  const root = symbol.trim().toUpperCase();
  const oc = (raw as { optionChain?: { result?: unknown; error?: unknown } } | null)?.optionChain;
  if (!oc || !Array.isArray(oc.result)) return { ok: false, reason: SHAPE };
  const res = oc.result[0] as Record<string, unknown> | undefined;
  if (!res) return { ok: false, reason: `Yahoo lists no options for ${root}` };

  const expirations = Array.isArray(res.expirationDates)
    ? (res.expirationDates as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const q = (res.quote ?? {}) as Record<string, unknown>;
  const u = num(q.regularMarketPrice);
  const t = num(q.regularMarketTime);
  const stamp = t ? new Date(t * 1000).toISOString() : null;

  const quotes: OptionQuote[] = [];
  const blocks = Array.isArray(res.options) ? (res.options as unknown[]) : [];
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    for (const [key, right] of [["calls", "C"], ["puts", "P"]] as const) {
      const list = (b as Record<string, unknown>)[key];
      if (!Array.isArray(list)) continue;
      for (const c of list) {
        if (!c || typeof c !== "object") continue;
        const r = c as Record<string, unknown>;
        const occ = parseOcc(String(r.contractSymbol ?? ""));
        if (!occ || occ.root !== root || occ.right !== (right as OptionRight)) continue;
        const iv = num(r.impliedVolatility);
        const volume = num(r.volume);
        const oi = num(r.openInterest);
        const last = num(r.lastPrice);
        quotes.push({
          right: occ.right,
          strike: occ.strike,
          expiry: occ.expiry,
          bid: num(r.bid),
          ask: num(r.ask),
          ...(iv !== null && iv > 0.01 && iv < 5 ? { iv } : {}),
          ...(volume !== null ? { volume: Math.round(volume) } : {}),
          ...(oi !== null ? { oi: Math.round(oi) } : {}),
          ...(last !== null && last > 0 ? { last } : {}),
        });
      }
    }
  }
  return { ok: true, quotes, underlying: u != null && u > 0 ? u : null, stamp, expirations };
}

/** PURE. Which expiries to read: within 0–120 days, at most `max`. The three
 *  nearest first (where most activity is), then the ones the slips need
 *  (14–42 days), then the rest spread out. Sorted ascending. */
export function pickExpiries(expirations: number[], now: number, max = MAX_EXPIRIES): number[] {
  const day = 86_400;
  const nowS = Math.floor(now / 1000);
  const ok = [...new Set(expirations)]
    .filter((e) => e >= nowS - day && e <= nowS + 120 * day)
    .sort((a, b) => a - b);
  if (ok.length <= max) return ok;
  const take = new Set<number>(ok.slice(0, 3));
  for (const e of ok) {
    if (take.size >= max) break;
    const dte = (e - nowS) / day;
    if (dte >= 14 && dte <= 42 && take.size < Math.min(max, 6)) take.add(e);
  }
  const rest = ok.filter((e) => !take.has(e));
  const room = max - take.size;
  for (let i = 0; i < room && rest.length; i++) {
    take.add(rest[Math.floor((i * rest.length) / room)]);
  }
  return [...take].sort((a, b) => a - b).slice(0, max);
}

/** PURE. A Yahoo HTTP status → the reader-facing cause. */
export function yahooStatusCause(status: number, symbol: string): string {
  if (status === 404) return `Yahoo lists no options for ${symbol} (HTTP 404)`;
  if (status === 401 || status === 403) return `Yahoo refused the options read (HTTP ${status})`;
  if (status === 429) return "Yahoo rate limited the read (HTTP 429)";
  return `Yahoo answered HTTP ${status}`;
}

/** PURE. The cookie pairs ("name=value") from Set-Cookie header values. */
export function cookiePairs(setCookies: string[]): string {
  return setCookies
    .map((c) => c.split(";")[0]?.trim() ?? "")
    .filter((p) => /^[A-Za-z0-9_.-]+=.+/.test(p))
    .join("; ");
}

// ── session + fetch ──────────────────────────────────────────────────────────

type Session = { cookie: string; crumb: string; exp: number };
let session: Session | null = null;
let sessionP: Promise<Session | { error: string }> | null = null;

function setCookiesOf(res: Response): string[] {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === "function") return h.getSetCookie();
  const one = res.headers.get("set-cookie");
  return one ? one.split(/,(?=\s*[A-Za-z0-9_.-]+=)/) : [];
}

async function newSession(): Promise<Session | { error: string }> {
  try {
    const first = await fetch("https://fc.yahoo.com/", {
      headers: { "User-Agent": UA },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(YAHOO_TIMEOUT_MS),
    });
    const cookie = cookiePairs(setCookiesOf(first));
    if (!cookie) {
      console.error(`[yahoo-options] no cookie (HTTP ${first.status})`);
      return { error: "Yahoo didn't start a session" };
    }
    const cr = await fetch(`${HOST}/v1/test/getcrumb`, {
      headers: { "User-Agent": UA, Cookie: cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(YAHOO_TIMEOUT_MS),
    });
    const crumb = (await cr.text()).trim();
    if (!cr.ok || !crumb || crumb.length > 64 || /[<\s{]/.test(crumb)) {
      console.error(`[yahoo-options] crumb failed (HTTP ${cr.status})`);
      return { error: "Yahoo didn't start a session" };
    }
    return { cookie, crumb, exp: Date.now() + SESSION_TTL_MS };
  } catch (e) {
    console.error("[yahoo-options] session:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return { error: "Yahoo couldn't be reached" };
  }
}

async function getSession(force = false): Promise<Session | { error: string }> {
  if (!force && session && session.exp > Date.now()) return session;
  if (!sessionP) {
    sessionP = newSession()
      .then((s) => {
        if ("crumb" in s) session = s;
        return s;
      })
      .finally(() => {
        sessionP = null;
      });
  }
  return sessionP;
}

async function readOnce(symbol: string, date: number | null, retried = false): Promise<YahooRead> {
  const s = await getSession(retried);
  if ("error" in s) return { ok: false, reason: s.error };
  const url =
    `${HOST}/v7/finance/options/${encodeURIComponent(symbol)}?crumb=${encodeURIComponent(s.crumb)}` +
    (date ? `&date=${date}` : "");
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": UA, Cookie: s.cookie, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(YAHOO_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error(`[yahoo-options] ${symbol} fetch failed:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
    return { ok: false, reason: timeout ? `Yahoo gave no answer in ${YAHOO_TIMEOUT_MS / 1000}s` : "Yahoo couldn't be reached" };
  }
  if (res.status === 401 && !retried) return readOnce(symbol, date, true);
  if (!res.ok) {
    console.error(`[yahoo-options] ${symbol} HTTP ${res.status}`);
    return { ok: false, reason: yahooStatusCause(res.status, symbol) };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, reason: "the chain's answer couldn't be read" };
  }
  return parseYahooOptions(body, symbol);
}

/** One symbol's chain from Yahoo, across up to MAX_EXPIRIES expiries. Never
 *  throws. Not cached here: lib/options-chain caches every provider. */
export async function fetchYahooChain(symbol: string, now = Date.now()): Promise<ChainResult> {
  const root = symbol.trim().toUpperCase();
  const first = await readOnce(root, null);
  if (!first.ok) return first;
  const wanted = pickExpiries(first.expirations, now);
  const firstExpiry = first.quotes[0]?.expiry ?? null;
  const byExpiry = new Map<string, OptionQuote[]>();
  for (const q of first.quotes) byExpiry.set(q.expiry, [...(byExpiry.get(q.expiry) ?? []), q]);

  // read the other expiries three at a time; the first answer already holds one
  const todo = wanted.filter((e) => new Date(e * 1000).toISOString().slice(0, 10) !== firstExpiry);
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const e = todo[i++];
      const r = await readOnce(root, e);
      if (r.ok) for (const q of r.quotes) byExpiry.set(q.expiry, [...(byExpiry.get(q.expiry) ?? []), q]);
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  const quotes = [...byExpiry.values()].flat();
  if (quotes.length === 0) return { ok: false, reason: `the chain listed no standard ${root} contracts` };
  const chain: OptionChain = { symbol: root, underlying: first.underlying, quotes, stamp: first.stamp, fetchedAt: now };
  return { ok: true, chain };
}

/** One authorised Yahoo JSON read on the same cookie + crumb session the
 *  options chain uses (the quote endpoint wants it too). `path` starts with
 *  "/" and carries its own query; the crumb is appended. Never throws; a
 *  failure is NAMED with no URL and no upstream text. Not cached here. */
export async function yahooJson(path: string, retried = false): Promise<{ ok: true; body: unknown } | { ok: false; reason: string }> {
  const s = await getSession(retried);
  if ("error" in s) return { ok: false, reason: s.error };
  const url = `${HOST}${path}${path.includes("?") ? "&" : "?"}crumb=${encodeURIComponent(s.crumb)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": UA, Cookie: s.cookie, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(YAHOO_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error("[yahoo-json] fetch failed:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return { ok: false, reason: timeout ? `Yahoo gave no answer in ${YAHOO_TIMEOUT_MS / 1000}s` : "Yahoo couldn't be reached" };
  }
  if (res.status === 401 && !retried) return yahooJson(path, true);
  if (!res.ok) {
    console.error(`[yahoo-json] HTTP ${res.status}`);
    return { ok: false, reason: `Yahoo answered HTTP ${res.status}` };
  }
  try {
    return { ok: true, body: await res.json() };
  } catch {
    return { ok: false, reason: "Yahoo's answer couldn't be read" };
  }
}

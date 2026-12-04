// REVIVAL P0 — owner-only health check. One cheap READ per outside dependency,
// each reported as OK or UNAVAILABLE with a plain cause. L11: failure is a
// state, so a dead dependency is a row in the table, never a thrown page.
// Nothing here writes, and no key value ever leaves this file: a check reports
// only whether a key is set and what the service answered.

import { Redis } from "@upstash/redis";
import { currentVapidKeyState, VAPID_CAUSE } from "@/lib/vapid-check";

export type HealthState = "OK" | "UNAVAILABLE" | "NOT_CONFIGURED" | "NOT_PROBED";

export type HealthRow = {
  name: string;
  state: HealthState;
  cause: string;
  ms: number;
};

const TIMEOUT_MS = 6_000;
const UA = "AUGUST/0.0.6 (personal desk; health check)";

/** PURE. Turn an HTTP status into a cause a person can read. */
export function causeForStatus(status: number): string {
  if (status === 401 || status === 403) return `key rejected (HTTP ${status})`;
  if (status === 404) return "endpoint not found (HTTP 404)";
  if (status === 429) return "rate limited (HTTP 429)";
  if (status >= 500) return `service error (HTTP ${status})`;
  return `HTTP ${status}`;
}

/** PURE. Turn a thrown fetch error into a cause, never echoing a URL or key. */
export function causeForError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "TimeoutError" || name === "AbortError") return `no answer in ${TIMEOUT_MS / 1000}s`;
  return "network error";
}

/** PURE. The one-line summary the panel shows above the table. */
export function summarize(rows: HealthRow[]): { ok: number; down: number; line: string } {
  const down = rows.filter((r) => r.state === "UNAVAILABLE" || r.state === "NOT_CONFIGURED").length;
  const ok = rows.filter((r) => r.state === "OK").length;
  const line = down === 0 ? `All ${ok} checked dependencies answer.` : `${down} of ${rows.length} need attention.`;
  return { ok, down, line };
}

async function timed(name: string, run: () => Promise<{ state: HealthState; cause: string }>): Promise<HealthRow> {
  const t0 = Date.now();
  try {
    const r = await run();
    return { name, ...r, ms: Date.now() - t0 };
  } catch (err) {
    return { name, state: "UNAVAILABLE", cause: causeForError(err), ms: Date.now() - t0 };
  }
}

async function httpCheck(url: string, init: RequestInit = {}): Promise<{ state: HealthState; cause: string }> {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, ...(init.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return res.ok ? { state: "OK", cause: "" } : { state: "UNAVAILABLE", cause: causeForStatus(res.status) };
}

/** Listing models spends no tokens; it only proves the key is accepted. */
function checkAnthropic() {
  return timed("Anthropic (AI drafting)", async () => {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return { state: "NOT_CONFIGURED", cause: "ANTHROPIC_API_KEY is not set" };
    return httpCheck("https://api.anthropic.com/v1/models?limit=1", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    });
  });
}

function checkUpstash() {
  return timed("Upstash (database)", async () => {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) return { state: "NOT_CONFIGURED", cause: "Upstash URL or token is not set" };
    const pong = await new Redis({ url, token }).ping();
    return pong === "PONG" ? { state: "OK", cause: "" } : { state: "UNAVAILABLE", cause: "ping did not answer PONG" };
  });
}

/** Every Supadata call can spend a credit, so this reports the key only. */
function checkSupadata() {
  return timed("Supadata (video transcripts)", async () =>
    process.env.TRANSCRIPT_PROVIDER_API_KEY
      ? { state: "NOT_PROBED", cause: "key is set; not called, since each call can spend a credit" }
      : { state: "NOT_CONFIGURED", cause: "TRANSCRIPT_PROVIDER_API_KEY is not set" },
  );
}

function checkYahoo() {
  return timed("Yahoo Finance (quotes)", () =>
    httpCheck("https://query1.finance.yahoo.com/v8/finance/chart/SPY?interval=1d&range=1d"),
  );
}

function checkCnbc() {
  return timed("CNBC (news feed)", () => httpCheck("https://www.cnbc.com/id/100003114/device/rss/rss.html"));
}

function checkCalendar() {
  return timed("Economic calendar", () => httpCheck("https://nfs.faireconomy.media/ff_calendar_thisweek.json"));
}

function checkPushKeys() {
  return timed("Push alerts (VAPID keys)", async () => {
    const k = currentVapidKeyState();
    return {
      state: k === "ok" ? "OK" : k === "missing" ? "NOT_CONFIGURED" : "UNAVAILABLE",
      cause: VAPID_CAUSE[k],
    };
  });
}

export async function runHealthChecks(): Promise<HealthRow[]> {
  return Promise.all([
    checkAnthropic(),
    checkUpstash(),
    checkSupadata(),
    checkYahoo(),
    checkCnbc(),
    checkCalendar(),
    checkPushKeys(),
  ]);
}

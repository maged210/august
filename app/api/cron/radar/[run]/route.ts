// REVIVAL P19 — WATCHLIST RADAR cron at /api/cron/radar/{open,midday,close}
// (one path per schedule). A few set times each trading day
// (vercel.json): for every followed ticker, look for earnings soon, unusual
// options, a big move or a new 1-month high/low (lib/radar), and push each
// follower one alert per ticker holding only signals they haven't had today.
// Replaces /api/cron/follow-alerts (its unusual-options alert is now one of the
// Radar's signals). AUTH: same model as the other crons. Writes-off answers 503.
import { timingSafeEqual } from "node:crypto";
import { alreadyAlerted, followersByTicker, readAllFollows } from "@/lib/follows";
import { composeRadarPush, scanRadar } from "@/lib/radar";
import { sendToPrincipal } from "@/lib/push";
import { etDate } from "@/lib/pit";
import { writesAllowed, writesOffReason } from "@/lib/write-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const MAX_TICKERS = 40;

async function handle(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (!tokensMatch(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
      return new Response("Unauthorized", { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return new Response("CRON_SECRET not configured", { status: 503 });
  }
  if (!writesAllowed()) {
    return Response.json({ ok: false, error: "writes_off", detail: writesOffReason() }, { status: 503 });
  }
  try {
    const now = Date.now();
    const day = etDate(new Date(now));
    const byTicker = followersByTicker(await readAllFollows());
    const tickers = [...byTicker.keys()].slice(0, MAX_TICKERS);
    const rows = await scanRadar(tickers, now);
    let alerts = 0;
    let sent = 0;
    for (const r of rows) {
      if (!r.ok || !r.signals.length) continue;
      for (const p of byTicker.get(r.symbol) ?? []) {
        // one dedupe mark per (follower, ticker, kind, day): a signal pushes once
        const fresh = [];
        for (const s of r.signals) {
          if (!(await alreadyAlerted(day, p, `${r.symbol}|${s.kind}`))) fresh.push(s);
        }
        const push = composeRadarPush(r.symbol, fresh);
        if (!push) continue;
        alerts += 1;
        const res = await sendToPrincipal(p, push);
        sent += res.sent;
      }
    }
    return Response.json(
      { ok: true, tickers: tickers.length, skipped: rows.filter((r) => !r.ok).length, alerts, devices: sent },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "pass_failed";
    console.error("[cron/radar]", msg);
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;

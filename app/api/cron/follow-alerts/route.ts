// REVIVAL P9 — once a trading day near the close (vercel.json, 20:45 UTC,
// Mon–Fri): for every followed ticker, read the unusual-activity feed and push
// one alert per follower per ticker per day to their subscribed devices.
// AUTH: identical model to /api/cron/intel-track. Writes-off answers 503.
import { timingSafeEqual } from "node:crypto";
import { alreadyAlerted, composeFollowAlert, followersByTicker, readAllFollows } from "@/lib/follows";
import { readActivity } from "@/lib/unusual-options";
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
    const reads = await readActivity(tickers, now, undefined, 4);
    let sent = 0;
    let alerts = 0;
    for (const r of reads) {
      if (!r.ok) continue;
      const alert = composeFollowAlert(r.symbol, r.rows);
      if (!alert) continue;
      for (const p of byTicker.get(r.symbol) ?? []) {
        if (await alreadyAlerted(day, p, r.symbol)) continue;
        alerts += 1;
        const res = await sendToPrincipal(p, alert);
        sent += res.sent;
      }
    }
    return Response.json(
      { ok: true, tickers: tickers.length, skipped: reads.filter((r) => !r.ok).length, alerts, devices: sent },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "pass_failed";
    console.error("[cron/follow-alerts]", msg);
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;

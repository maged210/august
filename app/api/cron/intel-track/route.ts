// The daily settle pass. PROTECTED. Settles the tracked set (chore/terminal-cut:
// the TRACKED lane is retired and every row is CLOSED, so this is housekeeping
// over a frozen set — it no longer ingests), then evaluates the
// live book (INTEGRITY-1), settles THE CALL and
// flushes the day's push. Idempotent and cheap — snapshot dedupe makes
// double-pings no-ops.
//
// CADENCE, HONESTLY (fix/p0-live-trust): this is the ONLY scheduled job in the
// app — vercel.json, `"10 22 * * *"`, ONE run per day at 22:10 UTC, after the
// close in both EST and EDT. The previous comment claimed "an external pinger
// hits this every ~10–15 min during market hours"; no such pinger exists
// (confirmed with the owner 2026-09-04). The page-load pass behind
// GET /api/intel/tracker went with the owner desk (chore/terminal-cut).
//
// What that costs, so it is not rediscovered later: the tracker records only
// what it OBSERVES. With one post-close observation per day, an ARMED call
// whose stated trigger is touched intraday and unwound before the close is
// never transitioned — it stays ARMED, and every downstream TRIGGERED count
// under-reports the desk's own record. The PRICE_HISTORY_CAP ring, sized in
// lib/intel/tracker.ts for a ~15-min cadence, holds one point per day instead,
// so feed sparklines are daily lines, not intraday shape. Adding market-hours
// entries to vercel.json is the fix if that matters; until then this is the
// real cadence.
//
// AUTH: identical model to /api/cron/watchers — `Authorization: Bearer
// <CRON_SECRET>`, timing-safe compare, refuses in production when unset.
import { timingSafeEqual } from "node:crypto";
import { runCallPass } from "@/lib/call";
import { flushCallPush, registerCallPush } from "@/lib/call-push";
import { runBookPass } from "@/lib/ideas-eval";
import { runIngest } from "@/lib/ingest";
import { runOutcomePass } from "@/lib/outcome-pass";
import { writesAllowed, writesOffReason } from "@/lib/write-guard";
import { runTrackerPass } from "@/lib/intel/trackerStore";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // quote batch across N tickers can take a few seconds

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function handle(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.get("authorization") ?? "";
    if (!tokensMatch(auth, `Bearer ${secret}`)) {
      return new Response("Unauthorized", { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return new Response("CRON_SECRET not configured", { status: 503 });
  }

  // REVIVAL-P1: every step below writes. A preview shares the production
  // database, so the pass refuses to run anywhere writes are off.
  if (!writesAllowed()) {
    return Response.json({ ok: false, error: "writes_off", detail: writesOffReason() }, { status: 503 });
  }
  const started = Date.now();

  const rl = await checkRateLimit("intel-track", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);

  try {
    // chore/terminal-cut — the tracked set is retired (housekeeping only), so
    // its pass is NON-FATAL like the actuals/call/push steps: an Upstash blip
    // on the dead lane must never block the live book, THE CALL or the push.
    let result: Awaited<ReturnType<typeof runTrackerPass>> = { configured: false, ran: false, skippedReason: "not run", tracked: [] };
    try {
      result = await runTrackerPass();
    } catch (err) {
      console.warn("[cron/intel-track] tracker pass skipped:", err instanceof Error ? err.message : err);
    }
    // INTEGRITY-1 — the published book (lib/ideas.ts) is evaluated in the SAME
    // daily pass: every LIVE idea's stated trigger vs the daily close, stale
    // marking, and conflict demotion to REVIEW. See lib/ideas-eval.ts.
    const book = await runBookPass();
    // REVIVAL-P1 — outcomes: TRIGGERED calls that reached target or stop, and
    // calls that aged out, close with a sticky, timestamped result.
    let outcomes: Awaited<ReturnType<typeof runOutcomePass>> | null = null;
    try {
      outcomes = await runOutcomePass();
    } catch (err) {
      console.warn("[cron/intel-track] outcome pass skipped:", err instanceof Error ? err.message : err);
    }
    // THE CALL (feature/the-call) — the same daily pass (22:10 UTC, after
    // Yahoo's bar is final in both EST and EDT) settles today's call against
    // today's close, then generates tomorrow's from the regime state at this
    // moment. Non-fatal: a call failure never breaks the tracker.
    let call: Awaited<ReturnType<typeof runCallPass>> | { configured: false; settled: null; generated: null } = {
      configured: false,
      settled: null,
      generated: null,
    };
    // feature/pwa-push — the settle seam's ONE subscriber: the handler
    // stashes the settle; flushCallPush (below, AFTER the pass) sends the
    // day's single notification once tomorrow's call exists too.
    registerCallPush();
    try {
      call = await runCallPass();
    } catch (err) {
      console.warn("[cron/intel-track] call pass skipped:", err instanceof Error ? err.message : err);
    }
    let push: Awaited<ReturnType<typeof flushCallPush>> = null;
    try {
      push = await flushCallPush();
    } catch (err) {
      console.warn("[cron/intel-track] call push skipped:", err instanceof Error ? err.message : err);
    }
    // REVIVAL-P1 — scheduled ingest runs LAST with whatever time is left, so
    // it can never starve the book, THE CALL or the push. Drafts only.
    let ingest: Awaited<ReturnType<typeof runIngest>> | null = null;
    try {
      ingest = await runIngest(Date.now(), started + 45_000);
    } catch (err) {
      console.warn("[cron/intel-track] ingest skipped:", err instanceof Error ? err.message : err);
    }
    console.log(
      `[cron/intel-track] configured=${result.configured} tracked=${result.tracked.length} quoted=${result.quoted ?? 0} transitions=${result.transitions ?? 0} book=${book.live} bookCounts=${JSON.stringify(book.counts)} review=${book.demotedToReview} call=${call.settled ?? "-"}/${call.generated ?? "-"}`,
    );
    // Do NOT echo the full tracked set to the pinger — summary only.
    return new Response(
      JSON.stringify({
        ok: true,
        configured: result.configured,
        tracked: result.tracked.length,
        quoted: result.quoted ?? 0,
        transitions: result.transitions ?? 0,
        evicted: result.evicted ?? 0,
        book,
        outcomes,
        ingest: ingest
          ? { ran: ingest.ran, reason: ingest.reason, videos: ingest.videos.length, drafts: ingest.videos.reduce((n, v) => n + v.drafts, 0) }
          : null,
        call: { settled: call.settled, generated: call.generated },
        push: push ? { recipients: push.recipients, sent: push.sent, pruned: push.pruned, failed: push.failed } : null,
      }),
      { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "pass_failed";
    console.error("[cron/intel-track]", msg);
    return new Response(JSON.stringify({ ok: false, error: msg }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export const GET = handle;
export const POST = handle;

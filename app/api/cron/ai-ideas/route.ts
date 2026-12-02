// REVIVAL-P8 — August's own ideas, once a day after the close (vercel.json,
// 22:25 UTC, after intel-track). Its own route so a slow model call can never
// starve the book, THE CALL or the push. Drafts only; the owner approves each.
// AUTH: identical model to /api/cron/intel-track.
import { timingSafeEqual } from "node:crypto";
import { runAiIdeas } from "@/lib/ai-ideas";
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
  const started = Date.now();
  try {
    const run = await runAiIdeas(started, started + 52_000);
    return Response.json(
      { ok: true, ran: run.ran, reason: run.reason ?? null, drafts: run.drafts.length, rejected: run.rejected.length },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "pass_failed";
    console.error("[cron/ai-ideas]", msg);
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;

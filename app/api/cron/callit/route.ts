// REVIVAL P19 — CALL IT grading, once each trading day after the close
// (vercel.json). For every card someone picked on whose reaction close is now
// final: grade each pick, update the player's streak and push the result.
// AUTH: same model as the other crons. Writes-off answers 503.
import { timingSafeEqual } from "node:crypto";
import { getDailyBars } from "@/lib/markets";
import { sendToPrincipal } from "@/lib/push";
import { gradeCall, nextScore, reactionMove, resultLine } from "@/lib/callit";
import { markDone, openCards, picksFor, readScore, saveScore } from "@/lib/callit-store";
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
  try {
    const now = Date.now();
    let graded = 0;
    let pushed = 0;
    for (const { id, meta } of await openCards()) {
      const bars = await getDailyBars(meta.symbol).catch(() => []);
      const m = reactionMove(bars, meta.reportDay, meta.session, now);
      if (!m) continue;
      if (!(await markDone(id, m.pct))) continue;
      graded += 1;
      for (const [p, pick] of Object.entries(await picksFor(id))) {
        const right = gradeCall(pick, meta.movePct, m.pct);
        const score = nextScore(await readScore(p), right);
        await saveScore(p, score);
        const streak = right && score.streak > 1 ? ` Streak: ${score.streak}.` : "";
        const res = await sendToPrincipal(p, {
          title: right ? `${meta.symbol}: you called it` : `${meta.symbol}: not this time`,
          body: `${resultLine(meta.symbol, pick, meta.movePct, m.pct, right)}${streak}`,
          url: "/#callit",
          tag: `callit-${id}`,
        });
        pushed += res.sent;
      }
    }
    return Response.json({ ok: true, graded, devices: pushed }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "pass_failed";
    console.error("[cron/callit]", msg);
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;

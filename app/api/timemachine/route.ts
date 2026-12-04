// REVIVAL P19 — TIME MACHINE. GET /api/timemachine?s=NVDA&d=2020-03-23
// → { ok, result: TmResult, note } | 400/404 with a plain reason. Read-only.
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { TM_NOTE, readTimeMachine } from "@/lib/timemachine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("timemachine", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const sp = req.nextUrl.searchParams;
  const r = await readTimeMachine(sp.get("s"), sp.get("d"));
  if (!r.ok) return Response.json({ ok: false, error: r.reason }, { status: 404 });
  return Response.json({ ok: true, result: r.result, note: TM_NOTE }, { headers: { "Cache-Control": "public, s-maxage=1800" } });
}

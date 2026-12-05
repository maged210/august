// REVIVAL P20 — THE BIG BETS BOARD. GET /api/bigbets → BigBetsBody.
// Read-only (free delayed Yahoo chains), so it works on the preview.
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { readBigBets } from "@/lib/big-bets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bigbets", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const body = await readBigBets();
  return Response.json(body, { status: body.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}

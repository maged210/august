import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { getBrief } from "@/lib/brief-server";

// THE DAILY BRIEF (REVIVAL P15) — clock, mood, tape, the day in a sentence,
// movers, sectors, the week's events and earnings, headlines. One read,
// cached 60s at the edge; a piece that fails is named in `missing`.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const b = await getBrief();
  return Response.json(b, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=60" } });
}

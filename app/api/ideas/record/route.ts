import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { readRecordIdeas } from "@/lib/ideas";
import { DISCLAIMER_CALLS } from "@/lib/disclaimer";
import { trackRecord, type IdeaOutcome } from "@/lib/outcomes";
import { wireBody } from "@/lib/wire";

// REVIVAL-P1 — the public RECORD. Every graded call (TARGET HIT / STOPPED /
// EXPIRED) with the summary computed from them. The summary is labeled
// CALCULATED: it is our arithmetic over our own calls, not a market feed.
// Unreadable store → 503 (L11), never an empty record.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("ideas", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const read = await readRecordIdeas();
  const summary =
    read.state === "ok" ? trackRecord(read.rows.map((r) => r.outcome).filter((o): o is IdeaOutcome => !!o)) : null;
  const { body, status } = wireBody(read, "record", { summary, disclaimer: DISCLAIMER_CALLS });
  return Response.json(body, { status });
}

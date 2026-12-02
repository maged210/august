import { gateAdminOrRespond } from "@/lib/admin";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { runHealthChecks, summarize } from "@/lib/health";

// REVIVAL P0: owner-only, read-only. One cheap read per dependency; never
// returns a key value.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("admin", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const denied = await gateAdminOrRespond(req);
  if (denied) return denied;

  const rows = await runHealthChecks();
  return Response.json({ ok: true, checkedAt: new Date().toISOString(), summary: summarize(rows), rows });
}

import { gateAdminOrRespond } from "@/lib/admin";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { readAiIdeasLog } from "@/lib/ai-ideas";
import { writesAllowed, writesOffReason } from "@/lib/write-guard";

// REVIVAL-P8: owner-only, read-only. August's own idea runs (last 30), for
// the /admin revival panel. The run itself only happens in the daily cron.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("admin", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const denied = await gateAdminOrRespond(req);
  if (denied) return denied;
  const log = await readAiIdeasLog();
  return Response.json({ ok: true, ...log, writes: writesAllowed() ? "on" : writesOffReason() });
}

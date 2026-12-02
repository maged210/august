import { gateAdminOrRespond } from "@/lib/admin";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { readIngestLog } from "@/lib/ingest";
import { writesAllowed, writesOffReason } from "@/lib/write-guard";

// REVIVAL-P1: owner-only, read-only. The scheduled ingest's settings and its
// last 30 runs, for the /admin revival panel. The run itself only happens in
// the daily cron.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("admin", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const denied = await gateAdminOrRespond(req);
  if (denied) return denied;
  const log = await readIngestLog();
  return Response.json({
    ok: true,
    ...log,
    writes: writesAllowed() ? "on" : writesOffReason(),
  });
}

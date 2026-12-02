import { gateAdminOrRespond } from "@/lib/admin";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { ideasConfigured, listIdeas } from "@/lib/ideas";
import { proposeRetirement } from "@/lib/stale-book";

// REVIVAL P0: owner-only, read-only. Proposes ideas to retire; applying one is
// the owner's tap in /admin through PATCH /api/admin/ideas/[id].
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("admin", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const denied = await gateAdminOrRespond(req);
  if (denied) return denied;
  if (!ideasConfigured()) {
    return Response.json({ ok: false, error: "storage_not_configured" }, { status: 501 });
  }
  const rows = proposeRetirement(await listIdeas(), Date.now());
  return Response.json({ ok: true, rows });
}

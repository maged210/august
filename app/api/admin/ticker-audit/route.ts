import { gateAdminOrRespond } from "@/lib/admin";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { ideasConfigured, listIdeas } from "@/lib/ideas";
import { checkSymbol } from "@/lib/symbol-check";
import { judgeTicker, type TickerAuditRow } from "@/lib/ticker-audit";

// REVIVAL P0: owner-only, read-only. Runs the symbol check over every live and
// review idea and reports a verdict per row. Writes nothing.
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

  const ideas = (await listIdeas()).filter((i) => i.status === "live" || i.status === "review");
  const rows: TickerAuditRow[] = await Promise.all(
    ideas.map(async (i) => {
      const v = await checkSymbol(i.instrument, "");
      // checkSymbol reports a quote-source outage as an unconfirmed pass with
      // this flag; the audit must say "unavailable", never "ok", for it.
      const outage = v.ok && !v.confirmed && v.flag.includes("could not be checked");
      const resolved = !v.ok ? false : outage ? ("unavailable" as const) : true;
      const resolvedName = v.ok ? v.name : "";
      const j =
        !v.ok && v.reason === "private_company"
          ? { verdict: "private_company" as const, detail: v.detail }
          : judgeTicker({ instrument: i.instrument, thesis: i.thesis, resolved, resolvedName });
      return { id: i.id, status: i.status, instrument: i.instrument, resolvedName, ...j };
    }),
  );
  const flagged = rows.filter((r) => r.verdict !== "ok").length;
  return Response.json({ ok: true, checked: rows.length, flagged, rows });
}

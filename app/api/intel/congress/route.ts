import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { CONGRESS_SOURCE, readCongressFilings } from "@/lib/congress";

// REVIVAL P9 — the latest House trade filings (Periodic Transaction Reports),
// from the House Clerk's free public index. Filings, not parsed trades: each
// row links the official PDF. 503 names the failure (DESIGN_LAWS L11).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const r = await readCongressFilings();
  if (!r.ok) return Response.json({ ok: false, error: r.reason }, { status: 503 });
  return Response.json(
    {
      ok: true,
      asOf: new Date(r.fetchedAt).toISOString(),
      source: CONGRESS_SOURCE,
      label: "OFFICIAL FILINGS",
      note: "House members' trade reports, newest first. Open a filing to see its trades. Senate filings aren't included.",
      rows: r.rows,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

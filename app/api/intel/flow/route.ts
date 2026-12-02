import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { getFlow } from "@/lib/markets";
import { WIRE_DOWN_STATUS, causeOf } from "@/lib/wire";
import { FLOW_FORMULA, FLOW_LABEL, FLOW_NOT, FLOW_SOURCE } from "@/lib/options-ideas";

// FLOW · PROXY (revival/p3-options) — lib/markets buildFlow as a public read:
// today's volume against the 3-month average among Yahoo's most-active
// EQUITIES. It is a PROXY for unusual activity, NOT options flow (no sweeps,
// blocks or premium — those are a paid feed). The label travels on the wire.
//
// 200 { ok: true, asOf, source, label, screened, rows } — rows may be empty
//     when the screener answered with nothing to rank (a true empty).
// 503 { ok: false, error } — the screener didn't answer (DESIGN_LAWS L11).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const rl = await checkRateLimit("bars", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  try {
    const { rows, asOf, screened } = await getFlow();
    return Response.json(
      {
        ok: true,
        asOf: new Date(asOf).toISOString(),
        source: FLOW_SOURCE,
        label: `${FLOW_LABEL} (${FLOW_NOT})`,
        formula: FLOW_FORMULA,
        screened,
        rows,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    // the screener's own words go to the log; the public wire states the fact
    console.error("[intel/flow]", causeOf(e));
    return Response.json({ ok: false, error: "the volume screener didn't answer" }, { status: WIRE_DOWN_STATUS });
  }
}

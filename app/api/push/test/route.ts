// REVIVAL P18 — "Send a test alert". One push to ONE device: the caller's own
// subscription, named by its endpoint (an unguessable capability URL minted by
// the push service, so holding it is ownership, the same trust model as the
// DELETE in /api/push/subscribe). The endpoint must already be stored, so this
// can never reach a device that didn't subscribe. Tight per-IP limit.
// GET answers whether push is ready here, as booleans and a plain state; it
// never returns a key.
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { dispatch, getSubscription, pushConfigured, validatePushEndpoint, vapidReady } from "@/lib/push";
import { currentVapidKeyState } from "@/lib/vapid-check";
import { writesAllowed } from "@/lib/write-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEST_PAYLOAD = {
  title: "August alerts are on",
  body: "This is a test. Alerts for tickers you follow will look like this.",
  url: "/#me",
  tag: "august-test",
};

export async function GET(): Promise<Response> {
  return Response.json(
    { configured: pushConfigured(), keys: currentVapidKeyState(), writable: writesAllowed() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("pushTest", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  if (!writesAllowed()) return Response.json({ ok: false, error: "preview_read_only" }, { status: 503 });
  if (!pushConfigured() || !vapidReady()) return Response.json({ ok: false, error: "not_configured" }, { status: 501 });

  let endpoint = "";
  try {
    const b = (await req.json()) as { endpoint?: unknown };
    endpoint = typeof b.endpoint === "string" ? b.endpoint : "";
  } catch {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  if (!validatePushEndpoint(endpoint)) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });

  const stored = await getSubscription(endpoint);
  if (!stored) return Response.json({ ok: false, error: "not_subscribed" }, { status: 404 });

  const r = await dispatch([stored], TEST_PAYLOAD);
  if (r.sent === 1) return Response.json({ ok: true });
  return Response.json({ ok: false, error: r.pruned ? "stale" : "send_failed" }, { status: 502 });
}

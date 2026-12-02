// REVIVAL P9 — follow a ticker for unusual-activity alerts.
//   GET            → { ok, configured, writable, tickers }
//   POST {ticker, on} → { ok, tickers } | 4xx/503 with a plain reason
// Principal = the Pit's cid (u:<email> | v:<visitorId>), the same identity the
// push subscription is stored under, so an alert reaches this device.
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { resolveChatPrincipal } from "@/lib/user-scope";
import { pidFor } from "@/lib/pit";
import { followsConfigured, normalizeTicker, readFollows, setFollow } from "@/lib/follows";
import { writesAllowed } from "@/lib/write-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function withCookie(res: Response, setCookie: string | null): Response {
  if (setCookie) res.headers.append("Set-Cookie", setCookie);
  return res;
}

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("ideas", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const { principal, setCookie } = await resolveChatPrincipal(req);
  const cid = pidFor(principal);
  const tickers = cid ? await readFollows(cid).catch(() => []) : [];
  return withCookie(
    Response.json({ ok: true, configured: followsConfigured(), writable: writesAllowed(), tickers }, { headers: { "Cache-Control": "no-store" } }),
    setCookie,
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("push", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  if (!writesAllowed()) return Response.json({ ok: false, error: "Following is off on this preview." }, { status: 503 });
  const { principal, setCookie } = await resolveChatPrincipal(req);
  const cid = pidFor(principal);
  if (!cid || (cid === "v:dev-local" && process.env.NODE_ENV === "production")) {
    return Response.json({ ok: false, error: "no_identity" }, { status: 400 });
  }
  let body: { ticker?: unknown; on?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }
  const ticker = normalizeTicker(body?.ticker);
  if (!ticker) return Response.json({ ok: false, error: "not a ticker" }, { status: 400 });
  const r = await setFollow(cid, ticker, body?.on !== false).catch(() => ({ ok: false as const, error: "store_failed" }));
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: r.error === "store_unconfigured" ? 503 : 400 });
  return withCookie(Response.json({ ok: true, tickers: r.list }), setCookie);
}

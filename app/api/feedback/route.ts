// REVIVAL P22 — TESTER FEEDBACK. "Would you pay for August?"
//   GET              → { ok, writable, mine }           (this device's answer)
//   GET ?tally=1     → { ok, tally }                     (admin only)
//   POST { features, price, note } → { ok, mine } | 503 on the read-only preview
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { resolveChatPrincipal } from "@/lib/user-scope";
import { pidFor } from "@/lib/pit";
import { writesAllowed } from "@/lib/write-guard";
import { gateAdminOrRespond } from "@/lib/admin";
import { cleanAnswer, tallyAnswers } from "@/lib/feedback";
import { readAll, readMine, saveAnswer } from "@/lib/feedback-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function withCookie(res: Response, setCookie: string | null): Response {
  if (setCookie) res.headers.append("Set-Cookie", setCookie);
  return res;
}

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("feedback", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  if (req.nextUrl.searchParams.get("tally") != null) {
    const denied = await gateAdminOrRespond(req);
    if (denied) return denied;
    const tally = tallyAnswers(await readAll().catch(() => []));
    return Response.json({ ok: true, tally }, { headers: { "Cache-Control": "no-store" } });
  }
  const { principal, setCookie } = await resolveChatPrincipal(req);
  const cid = pidFor(principal);
  const mine = cid ? await readMine(cid).catch(() => null) : null;
  return withCookie(Response.json({ ok: true, writable: writesAllowed(), mine }, { headers: { "Cache-Control": "no-store" } }), setCookie);
}

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("feedback", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  if (!writesAllowed()) return Response.json({ ok: false, error: "preview" }, { status: 503 });
  const { principal, setCookie } = await resolveChatPrincipal(req);
  const cid = pidFor(principal);
  if (!cid || (cid === "v:dev-local" && process.env.NODE_ENV === "production")) {
    return Response.json({ ok: false, error: "no_identity" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }
  const answer = cleanAnswer(body);
  if (!answer) return Response.json({ ok: false, error: "Pick a price first." }, { status: 400 });
  const saved = await saveAnswer(cid, answer).catch(() => false);
  if (!saved) return Response.json({ ok: false, error: "store_unconfigured" }, { status: 503 });
  return withCookie(Response.json({ ok: true, mine: answer }), setCookie);
}

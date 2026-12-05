// REVIVAL P19 — CALL IT. Bigger or smaller than the move the options price in?
//   GET                → { ok, writable, cards, next, score, leaders (top 10), me (your rank), results, rules }
//   GET ?check=ID,ID   → { ok, results: { [id]: { actualPct } | null } }  (grades this device's picks)
//   POST { id, pick }  → { ok, mine, crowd } | 503 on the read-only preview
import { type NextRequest } from "next/server";
import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";
import { resolveChatPrincipal } from "@/lib/user-scope";
import { pidFor } from "@/lib/pit";
import { writesAllowed } from "@/lib/write-guard";
import { getDailyBars } from "@/lib/markets";
import { CALLIT_RULES, parseCardId, reactionMove, type Session } from "@/lib/callit";
import { readCardState, readScore, recentResults, recordPick, standings, upcomingCards } from "@/lib/callit-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function withCookie(res: Response, setCookie: string | null): Response {
  if (setCookie) res.headers.append("Set-Cookie", setCookie);
  return res;
}


export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("callit", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  const now = Date.now();

  const check = req.nextUrl.searchParams.get("check");
  if (check != null) {
    // "SYM:YYYY-MM-DD:session" — session is "open", "close" or "" (unknown)
    const asks = check.split(",").slice(0, 12);
    const results: Record<string, { actualPct: number; toDay: string } | null> = {};
    await Promise.all(
      asks.map(async (a) => {
        const [sym, day, s] = a.split(":");
        const id = `${sym}:${day}`;
        if (!parseCardId(id)) return;
        const session: Session = s === "open" ? "before the open" : s === "close" ? "after the close" : null;
        const bars = await getDailyBars(sym).catch(() => []);
        const m = reactionMove(bars, day, session, now);
        results[id] = m ? { actualPct: m.pct, toDay: m.toDay } : null;
      }),
    );
    return Response.json({ ok: true, results }, { headers: { "Cache-Control": "no-store" } });
  }

  const up = await upcomingCards(now);
  if (!up.ok) return Response.json({ ok: false, error: up.reason }, { status: 503 });
  const { principal, setCookie } = await resolveChatPrincipal(req);
  const cid = pidFor(principal);
  const state = await readCardState(up.cards.map((c) => c.id), cid);
  const cards = up.cards.map((c) => ({ ...c, ...(state.get(c.id) ?? { crowd: null, mine: null }) }));
  const [score, stand, results] = await Promise.all([cid ? readScore(cid) : null, standings(cid), recentResults(now)]);
  return withCookie(
    Response.json(
      { ok: true, writable: writesAllowed(), cards, next: up.next, score, leaders: stand.top, me: stand.mine, results, rules: CALLIT_RULES, asOf: now },
      { headers: { "Cache-Control": "no-store" } },
    ),
    setCookie,
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("callit", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);
  if (!writesAllowed()) return Response.json({ ok: false, error: "preview" }, { status: 503 });
  const { principal, setCookie } = await resolveChatPrincipal(req);
  const cid = pidFor(principal);
  if (!cid || (cid === "v:dev-local" && process.env.NODE_ENV === "production")) {
    return Response.json({ ok: false, error: "no_identity" }, { status: 400 });
  }
  let body: { id?: unknown; pick?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }
  const pick = body?.pick === "bigger" || body?.pick === "smaller" ? body.pick : null;
  if (!pick || !parseCardId(body?.id)) return Response.json({ ok: false, error: "bad pick" }, { status: 400 });
  const up = await upcomingCards();
  if (!up.ok) return Response.json({ ok: false, error: up.reason }, { status: 503 });
  const card = up.cards.find((c) => c.id === body.id);
  if (!card) return Response.json({ ok: false, error: "That card is closed." }, { status: 409 });
  const r = await recordPick(cid, card, pick).catch(() => ({ ok: false as const, error: "store_failed" }));
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: r.error === "store_unconfigured" ? 503 : 409 });
  return withCookie(Response.json(r), setCookie);
}


import { type NextRequest } from "next/server";
import { readHeadlines } from "@/lib/headlines";
import { readLiveIdeas } from "@/lib/ideas";
import { tagHeadlines } from "@/lib/news-tickers";
import { wireBody, wireOk } from "@/lib/wire";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { checkRateLimit, getIp, rateLimitedResponse } from "@/lib/ratelimit";

// Home-brief headlines (UX2-T2) — free public RSS, server-cached ~15 min in
// lib/headlines. Public like the quotes route; the CDN absorbs repeats too.
export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit("headlines", getIp(req));
  if (!rl.ok) return rateLimitedResponse(rl.reset);

  // PUBLIC-LANGUAGE P2 — the zero-third-party-brand alternative, OFF by
  // default: PUBLIC_FEED_MODE=desk swaps the headlines module for the desk's
  // own tape on the front page. Owner flips the env var; no code change.
  if (process.env.PUBLIC_FEED_MODE === "desk") {
    return Response.json(
      { ok: true, mode: "desk", headlines: [] },
      { headers: { "Cache-Control": "public, max-age=0, s-maxage=300" } },
    );
  }

  // L11 — three answers, not two: rows, rows-with-the-dead-feeds-named
  // (`degraded`), or 503 with the cause. An empty list now means the wires
  // published nothing, and only that.
  //
  // revival/p4-news — every row also carries `tickers` (lib/news-tickers: the
  // maintained list + the live book's instruments) and, when a matched ticker
  // is in the live book, `relatedIdeaId` + `relatedTicker` (absent otherwise).
  // Additive: every pre-existing field keeps its name and meaning. The book is
  // a READ (no write); when it can't be read the rows still carry tickers from
  // the maintained list, and `relatedUnavailable` names why no row can carry a
  // related idea — a missing link is never passed off as "no related idea".
  const [news, book] = await Promise.all([readHeadlines(), readLiveIdeas()]);
  const read =
    news.state === "ok"
      ? wireOk(tagHeadlines(news.rows, book.state === "ok" ? book.rows : []), news.failed)
      : news;
  const extra = book.state === "ok" ? {} : { relatedUnavailable: book.reason };
  const { body, status } = wireBody(read, "headlines", extra);
  return Response.json(body, {
    status,
    headers: {
      // the CDN must never hold a 503: the outage would outlive itself by five
      // minutes and every retry behind that edge would be answered from it
      "Cache-Control": status === 200 ? "public, max-age=0, s-maxage=300" : "no-store",
    },
  });
}

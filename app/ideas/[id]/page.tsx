// REVIVAL-P6 — ONE IDEA, its own address. Server-rendered so a shared link
// unfurls with the call's own title, description and card image. Public only
// for a live call or a closed call with an outcome; anything else is a 404,
// so drafts, review rows and denials never leak through a guessed id.

import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getIdea, relativeTime, toPublicIdea } from "@/lib/ideas";
import { isPublicIdea, outcomeWord, shareDescription, shareTitle } from "@/lib/idea-share";
import { statusOf, statusText } from "@/lib/idea-card";
import { cell, glanceOf } from "@/lib/idea-glance";
import Disclaimer from "@/components/Disclaimer";
import ShareButtons from "@/components/ShareButtons";
import "@/app/today.css";
import "@/app/front.css";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function load(id: string) {
  const idea = await getIdea(decodeURIComponent(id));
  return idea && isPublicIdea(idea) ? toPublicIdea(idea) : null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const idea = await load(id);
  if (!idea) return { title: "Idea not found · AUGUST" };
  const title = shareTitle(idea);
  const description = shareDescription(idea);
  return {
    title,
    description,
    openGraph: { title, description, type: "article" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function IdeaPage({ params }: Params) {
  const { id } = await params;
  const idea = await load(id);
  if (!idea) notFound();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const url = host ? `${proto}://${host}/ideas/${encodeURIComponent(idea.id)}` : `/ideas/${encodeURIComponent(idea.id)}`;
  const g = glanceOf(idea);
  const chip = statusOf(idea);
  const now = Date.now();
  return (
    <main className="home-landing ip-page">
      <div className="td ip-col">
        <a className="td-link ip-back" href="/">
          ← AUGUST
        </a>
        <article className="td-card ip-card" aria-label={`${idea.instrument} idea`}>
          <div className="ti-top">
            <h1 className="ti-sym ip-sym">{idea.instrument}</h1>
            <span className={`ti-kind ti-kind-${g.side === "WATCH" ? "watch" : "trade"} ti-side-${g.side.toLowerCase()}`}>{g.side}</span>
            <span className={`ti-status tone-${chip.tone}`}>
              {idea.outcome ? outcomeWord(idea.outcome.result) : statusText(chip)}
            </span>
          </div>
          {g.side !== "WATCH" ? (
            <dl className="ti-nums ip-nums">
              <div>
                <dt>Entry</dt>
                <dd>
                  {g.entry ? (
                    <>
                      <span className="ti-dir" aria-label={g.entry.dir}>{g.entry.dir === "above" ? "↑" : "↓"}</span>
                      {cell(g.entry.level)}
                    </>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              <div>
                <dt>Target</dt>
                <dd className="ti-up">{cell(g.target)}</dd>
              </div>
              <div>
                <dt>Stop</dt>
                <dd className="ti-down">{cell(g.stop)}</dd>
              </div>
            </dl>
          ) : null}
          <p className="ti-line">{g.line}</p>
          <details className="ti-why ip-why" open>
            <summary>Why</summary>
            <p className="ti-thesis ip-thesis">{idea.thesis}</p>
            <dl className="ti-levels ip-stated">
              <div>
                <dt>Entry as stated</dt>
                <dd>{idea.entry?.trim() || "not stated"}</dd>
              </div>
              <div>
                <dt>Target as stated</dt>
                <dd>{idea.target?.trim() || "not stated"}</dd>
              </div>
              <div>
                <dt>Stop as stated</dt>
                <dd>{idea.stop?.trim() || "not stated"}</dd>
              </div>
            </dl>
          </details>
          {idea.outcome ? (
            <p className="td-meta">
              {outcomeWord(idea.outcome.result)}: {idea.outcome.reason}
              {idea.outcome.r != null ? ` · ${idea.outcome.r > 0 ? "+" : ""}${idea.outcome.r}R (calculated)` : ""} ·{" "}
              {new Date(idea.outcome.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })}
            </p>
          ) : chip.reason ? (
            <p className="td-meta">Last check: {chip.reason}</p>
          ) : null}
          <div className="ti-foot">
            <span>
              stated {relativeTime(idea.updatedAt, now)} · levels as the source stated them
            </span>
            <a className="td-link" href={`/?view=terminal&idea=live:${encodeURIComponent(idea.id)}`}>
              Open in the terminal →
            </a>
          </div>
          <ShareButtons url={url} title={shareTitle(idea)} />
        </article>
        <Disclaimer />
      </div>
    </main>
  );
}

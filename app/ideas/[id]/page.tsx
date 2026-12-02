// REVIVAL-P6 — ONE IDEA, its own address. Server-rendered so a shared link
// unfurls with the call's own title, description and card image. Public only
// for a live call or a closed call with an outcome; anything else is a 404,
// so drafts, review rows and denials never leak through a guessed id.

import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getIdea, relativeTime, toPublicIdea } from "@/lib/ideas";
import { isPublicIdea, outcomeWord, shareDescription, shareTitle } from "@/lib/idea-share";
import { sideOf, statusOf, statusText } from "@/lib/idea-card";
import { presentAs } from "@/lib/tiers";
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
  const as = presentAs(idea);
  const side = sideOf(idea);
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
            <span className={`ti-kind ti-kind-${as.toLowerCase()}`}>{as === "WATCH" ? "WATCH" : side?.side ?? "TRADE"}</span>
            <span className={`ti-status tone-${chip.tone}`}>
              {idea.outcome ? outcomeWord(idea.outcome.result) : statusText(chip)}
            </span>
          </div>
          <p className="ti-thesis ip-thesis">{idea.thesis}</p>
          <dl className="ti-levels">
            <div>
              <dt>Entry</dt>
              <dd>{idea.entry}</dd>
            </div>
            <div>
              <dt>Target</dt>
              <dd>{idea.target?.trim() || "not stated"}</dd>
            </div>
            <div>
              <dt>Stop</dt>
              <dd>{idea.stop?.trim() || "not stated"}</dd>
            </div>
          </dl>
          {as === "WATCH" ? <p className="ti-watchnote">No crossable level stated yet, so this is a watch, not a trade.</p> : null}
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

import type { MetadataRoute } from "next";
import { readLiveIdeas, readRecordIdeas } from "@/lib/ideas";
import { siteUrl } from "@/lib/site";

// REVIVAL P7 — the front page, the legal pages and every public idea page
// (live calls and graded closed calls). A store outage still yields the
// static pages: failure is a state (L11), never a broken sitemap.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const pages: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: "hourly", priority: 1 },
    { url: `${base}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${base}/terms`, changeFrequency: "yearly", priority: 0.2 },
  ];
  try {
    const [live, record] = await Promise.all([readLiveIdeas(), readRecordIdeas()]);
    for (const read of [live, record]) {
      if (read.state === "unavailable") continue;
      for (const i of read.rows) {
        pages.push({ url: `${base}/ideas/${i.id}`, lastModified: new Date(i.updatedAt), changeFrequency: "daily", priority: 0.6 });
      }
    }
  } catch {
    /* the static pages stand alone */
  }
  return pages;
}

import type { MetadataRoute } from "next";
import { indexable, siteUrl } from "@/lib/site";

// REVIVAL P7 — production invites crawlers to the public pages; every preview
// and local build turns them away so test copies never reach a search index.
export default function robots(): MetadataRoute.Robots {
  if (!indexable()) return { rules: [{ userAgent: "*", disallow: "/" }] };
  const base = siteUrl();
  return {
    rules: [{ userAgent: "*", allow: ["/", "/ideas/"], disallow: ["/api/", "/admin", "/welcome", "/login"] }],
    sitemap: `${base}/sitemap.xml`,
  };
}

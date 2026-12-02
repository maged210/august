// REVIVAL P7 — one answer to "what is this site's address?" for the sitemap,
// robots and share links. An explicit NEXT_PUBLIC_SITE_URL wins; otherwise the
// production domain Vercel exposes; locally, localhost.
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const prod = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prod) return `https://${prod.replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}

/** Search engines index production only; previews and local builds say no. */
export function indexable(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === "production";
}

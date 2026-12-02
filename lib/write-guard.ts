// REVIVAL-P1 — preview deployments share the production Upstash database.
// A preview must never write to it. One switch decides, in one place:
//
//   production (VERCEL_ENV=production)        → writes ON
//   preview / development on Vercel           → writes OFF unless PREVIEW_WRITES=1
//   local (no VERCEL_ENV)                     → writes OFF unless AUGUST_LOCAL_WRITES=1
//
// PURE given its env argument, so the tests pin every branch.

type Env = Record<string, string | undefined>;

export function writesAllowed(env: Env = process.env): boolean {
  const v = env.VERCEL_ENV;
  if (v === "production") return true;
  if (v) return env.PREVIEW_WRITES === "1";
  return env.AUGUST_LOCAL_WRITES === "1";
}

/** Why writes are off, in one honest line — shown in run logs and 503s. */
export function writesOffReason(env: Env = process.env): string {
  const v = env.VERCEL_ENV;
  if (v) return `writes are off on ${v} deployments (they share the production database)`;
  return "writes are off locally unless AUGUST_LOCAL_WRITES=1";
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Middleware decision: block a mutating API call on a non-production Vercel
 *  deployment. Sign-in (/api/auth) passes so the owner can view admin reads. */
export function blockPreviewWrite(method: string, pathname: string, env: Env = process.env): boolean {
  const v = env.VERCEL_ENV;
  if (!v || v === "production") return false;
  if (env.PREVIEW_WRITES === "1") return false;
  if (!MUTATING.has(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/api/auth/")) return false;
  return true;
}

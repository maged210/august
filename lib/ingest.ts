// REVIVAL-P1 — scheduled INGEST. SERVER ONLY. Once a day (inside the 22:10
// UTC cron) it reads the YouTube channels the owner lists, finds videos it
// has not processed, and runs each through the same path as a hand-pasted
// transcript: fetch → store → extract → DRAFT ideas. Nothing publishes: every
// row lands in the /admin queue and waits for the owner's approval.
//
// Guard rails, all on by default:
//   INGEST_CHANNELS       comma-separated YouTube channel ids (UC…). Unset = the
//                         default list (Stocked Up, the owner's pick 2026-12-02);
//                         "off" = OFF.
//   INGEST_DAILY_BUDGET   videos per New York day, default 3, max 10
//   dedupe                by videoId (the transcript store + a seen-set here)
//   window                only videos published in the last 48 hours
//   writes                only where lib/write-guard allows (production)
// Every run is logged (last 30) and shown on the /admin revival panel.

import { Redis } from "@upstash/redis";
import { createIdea } from "@/lib/ideas";
import { createTapeEntry } from "@/lib/tape";
import { fetchTranscript } from "@/lib/transcript-fetch";
import {
  aiConfigured,
  extractFromTranscript,
  extractionFailure,
  findTranscriptsForVideo,
  storeTranscript,
  updateTranscript,
} from "@/lib/transcripts";
import { etParts } from "@/lib/tiers";
import { writesAllowed, writesOffReason } from "@/lib/write-guard";

// ── pure ────────────────────────────────────────────────────────────────────

const CHANNEL_RE = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
export const DEFAULT_DAILY_BUDGET = 3;
export const WINDOW_MS = 48 * 3_600_000;

export function parseChannelList(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (raw ?? "").split(/[,\s]+/)) {
    const id = part.trim();
    if (CHANNEL_RE.test(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The owner's pick (2026-12-02): Stocked Up, youtube.com/@StockedUp. */
export const STOCKED_UP_CHANNEL = "UC-m6zNItyoDk5lSykDlhE4Q";
export const DEFAULT_CHANNELS: readonly string[] = [STOCKED_UP_CHANNEL];

/** PURE. The channels to read: the env list when set, "off" for none, and the
 *  default list when the variable is unset or blank. */
export function ingestChannels(raw: string | undefined): string[] {
  const t = (raw ?? "").trim();
  if (!t) return [...DEFAULT_CHANNELS];
  if (t.toLowerCase() === "off") return [];
  return parseChannelList(t);
}

export function dailyBudget(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || raw === undefined || raw.trim() === "") return DEFAULT_DAILY_BUDGET;
  return Math.max(0, Math.min(10, Math.floor(n)));
}

export type FeedVideo = { videoId: string; title: string; published: number; channelId: string };

function decode(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Parse a YouTube channel Atom feed (feeds/videos.xml). Tolerant: a malformed
 *  entry is skipped, never guessed. */
export function parseYouTubeFeed(xml: string, channelId: string): FeedVideo[] {
  const out: FeedVideo[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const id = e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim() ?? "";
    const title = decode(e.match(/<title>([^<]*)<\/title>/)?.[1]?.trim() ?? "");
    const pub = Date.parse(e.match(/<published>([^<]+)<\/published>/)?.[1] ?? "");
    if (!VIDEO_RE.test(id) || !Number.isFinite(pub)) continue;
    out.push({ videoId: id, title, published: pub, channelId });
  }
  return out;
}

/** Newest-first candidates inside the window, minus anything seen, capped. */
export function pickNewVideos(videos: FeedVideo[], seen: Set<string>, now: number, limit: number): FeedVideo[] {
  const fresh = videos
    .filter((v) => now - v.published <= WINDOW_MS && v.published <= now + 3_600_000 && !seen.has(v.videoId))
    .sort((a, b) => b.published - a.published);
  const out: FeedVideo[] = [];
  const ids = new Set<string>();
  for (const v of fresh) {
    if (ids.has(v.videoId)) continue;
    ids.add(v.videoId);
    out.push(v);
    if (out.length >= limit) break;
  }
  return out;
}

export function etDayKey(ts: number): string {
  const p = etParts(ts);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

// ── store ───────────────────────────────────────────────────────────────────

const NS = "august:ingest:v1";
const K = {
  seen: `${NS}:seen`,
  log: `${NS}:log`,
  day: (d: string) => `${NS}:day:${d}`,
};
const LOG_MAX = 30;

let _redis: Redis | null | undefined;
function getRedis(): Redis | null {
  if (_redis !== undefined) return _redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    _redis = url && token && url.startsWith("https://") ? new Redis({ url, token }) : null;
  } catch {
    _redis = null;
  }
  return _redis;
}

export type IngestVideoResult = {
  videoId: string;
  title: string;
  outcome: "drafted" | "no_ideas" | "fetch_failed" | "extract_failed" | "store_failed";
  drafts: number;
  detail?: string;
};

export type IngestRun = {
  at: number;
  ran: boolean;
  reason?: string;
  channels: number;
  budget: number;
  usedToday: number;
  videos: IngestVideoResult[];
};

export async function readIngestLog(): Promise<{ configured: boolean; channels: string[]; budget: number; runs: IngestRun[] }> {
  const channels = ingestChannels(process.env.INGEST_CHANNELS);
  const budget = dailyBudget(process.env.INGEST_DAILY_BUDGET);
  const redis = getRedis();
  if (!redis) return { configured: false, channels, budget, runs: [] };
  try {
    const raw = (await redis.lrange(K.log, 0, LOG_MAX - 1)) as unknown[];
    const runs = raw
      .map((r) => {
        try {
          return (typeof r === "string" ? JSON.parse(r) : r) as IngestRun;
        } catch {
          return null;
        }
      })
      .filter((r): r is IngestRun => !!r && typeof r.at === "number");
    return { configured: true, channels, budget, runs };
  } catch {
    return { configured: false, channels, budget, runs: [] };
  }
}

async function logRun(redis: Redis, run: IngestRun): Promise<void> {
  try {
    await redis.lpush(K.log, JSON.stringify(run));
    await redis.ltrim(K.log, 0, LOG_MAX - 1);
  } catch {
    /* the log is best-effort; the drafts are the product */
  }
}

async function fetchFeed(channelId: string): Promise<FeedVideo[]> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
      signal: ctl.signal,
      headers: { "user-agent": "Mozilla/5.0 (compatible; AugustDesk/1.0)" },
    });
    if (!res.ok) return [];
    return parseYouTubeFeed(await res.text(), channelId);
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

async function processVideo(v: FeedVideo): Promise<IngestVideoResult> {
  const base = { videoId: v.videoId, title: v.title.slice(0, 140) };
  const got = await fetchTranscript(v.videoId);
  if (!got.ok) return { ...base, outcome: "fetch_failed", drafts: 0, detail: got.message.slice(0, 200) };
  const source = `YouTube · ${v.title}`.slice(0, 200);
  const rec = await storeTranscript(got.text, source, v.videoId);
  if (!rec) return { ...base, outcome: "store_failed", drafts: 0 };
  let candidates;
  try {
    candidates = await extractFromTranscript(got.text);
  } catch (e) {
    const failure = extractionFailure(e, rec.id);
    await updateTranscript(rec.id, { status: "failed", error: failure.error });
    return { ...base, outcome: "extract_failed", drafts: 0, detail: failure.error.slice(0, 200) };
  }
  const ideaIds: string[] = [];
  for (const c of candidates.ideas) {
    const idea = await createIdea(c);
    if (idea) ideaIds.push(idea.id);
  }
  const tapeIds: string[] = [];
  for (const t of candidates.tape) {
    const entry = await createTapeEntry(t);
    if (entry) tapeIds.push(entry.id);
  }
  await updateTranscript(rec.id, { status: "processed", ideaIds, tapeIds });
  const drafts = ideaIds.length + tapeIds.length;
  return { ...base, outcome: drafts ? "drafted" : "no_ideas", drafts };
}

/** One scheduled run. `deadline` is an epoch ms after which no new video starts. */
export async function runIngest(now: number = Date.now(), deadline: number = now + 35_000): Promise<IngestRun> {
  const channels = ingestChannels(process.env.INGEST_CHANNELS);
  const budget = dailyBudget(process.env.INGEST_DAILY_BUDGET);
  const run: IngestRun = { at: now, ran: false, channels: channels.length, budget, usedToday: 0, videos: [] };
  if (!channels.length) return { ...run, reason: "turned off (INGEST_CHANNELS is off or has no valid ids)" };
  if (!writesAllowed()) return { ...run, reason: writesOffReason() };
  if (!process.env.TRANSCRIPT_PROVIDER_API_KEY) return { ...run, reason: "transcript provider key is not set" };
  if (!aiConfigured()) return { ...run, reason: "Anthropic key is not set" };
  const redis = getRedis();
  if (!redis) return { ...run, reason: "database is not configured" };

  const dayKey = K.day(etDayKey(now));
  const used = Number((await redis.get(dayKey)) ?? 0) || 0;
  run.usedToday = used;
  const left = budget - used;
  if (left <= 0) {
    const out = { ...run, ran: true, reason: `daily budget of ${budget} used` };
    await logRun(redis, out);
    return out;
  }

  const feeds = await Promise.all(channels.map(fetchFeed));
  const seenIds = new Set<string>(((await redis.smembers(K.seen)) as string[]) ?? []);
  const picks = pickNewVideos(feeds.flat(), seenIds, now, left);

  let spent = 0;
  for (const v of picks) {
    if (Date.now() > deadline) break;
    // second dedupe against the transcript store: a video pasted by hand
    // already has drafts
    const prior = await findTranscriptsForVideo(v.videoId);
    await redis.sadd(K.seen, v.videoId);
    if (prior.state === "ok" && prior.rows.length) continue;
    spent += 1;
    await redis.incr(dayKey);
    await redis.expire(dayKey, 3 * 86_400);
    try {
      run.videos.push(await processVideo(v));
    } catch (e) {
      run.videos.push({
        videoId: v.videoId,
        title: v.title.slice(0, 140),
        outcome: "fetch_failed",
        drafts: 0,
        detail: e instanceof Error ? e.message.slice(0, 200) : "failed",
      });
    }
  }
  const out: IngestRun = {
    ...run,
    ran: true,
    usedToday: used + spent,
    ...(picks.length ? {} : { reason: "no new videos in the last 48 hours" }),
  };
  await logRun(redis, out);
  return out;
}

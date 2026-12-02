// Trade Ideas — the CORE V2 rail's data model, pure helpers, and store.
//
// Layout follows lib/threads.ts: pure, node:test-friendly helpers up top
// (no Redis/network), then the lazy best-effort Upstash store. The namespace
// `august:ideas:v1:*` is deliberately SHARED, not user-scoped (the lib/intel
// convention): the rail is the owner's published output shown to everyone —
// shared reads, admin-gated writes (see app/api/admin/ideas).
//
// Wire contract: GET /api/ideas serves ONLY status="live" ideas, newest first,
// in the redacted PublicIdea shape — draft/closed rows and provenance (source)
// never reach the public wire. A book that can't be read answers as a failure,
// not as an empty book (readIdeas, DESIGN_LAWS L11).

import type { IdeaOutcome } from "./outcomes";
import { Redis } from "@upstash/redis";
import {
  rowsUnread,
  storeDown,
  wireDown,
  wireOk,
  STORE_UNCONFIGURED,
  type SourceFailure,
  type WireRead,
} from "@/lib/wire";

/** ADMIN-1: "invalidated" joins the lifecycle — a call that broke its premise.
 *  Like closed it never reaches the public wire (only "live" is served); the
 *  book manager keeps the two apart so the desk's record stays honest.
 *  INTEGRITY-1: "review" — the stated side and the entry language disagree
 *  (or the entry is two-sided). A conflicted call never publishes as live;
 *  it waits in review until a human resolves the direction.
 *  DESK-INBOX: "denied" — a human rejected it from the inbox. TERMINAL, with
 *  a stated reason, never a deletion: the record of what was declined is part
 *  of the desk's honesty. Denied rows leave the book and the rail. */
export type IdeaStatus = "draft" | "review" | "live" | "closed" | "invalidated" | "denied";

/** DESK-INBOX — why a human denied it. Fixed vocabulary, shown as a chip. */
export type DenyReason = "no_level" | "not_a_call" | "duplicate" | "stale";
export const DENY_REASONS: readonly DenyReason[] = ["no_level", "not_a_call", "duplicate", "stale"];
export type IdeaSource = "manual" | "extracted" | "august";
export type IdeaRiskLevel = "low" | "medium" | "high";
/** UX4 — the desk's stated direction. OPTIONAL and absent-by-default: the
 *  extraction pipeline only sets it when the speaker's language makes the
 *  direction unambiguous, and /admin can set/clear it in one click. Absent
 *  side stays honest (the blotter falls back to its derived-from-levels
 *  rendering, clearly marked as derived). */
export type IdeaSide = "long" | "short" | "watch";

/** INTEGRITY-1 — what the daily close pass concluded about a LIVE idea.
 *  The entry string stays free-form and honest to the source; this is the
 *  machine's read of it, kept separate and recomputed by the pass:
 *  - ARMED        parseable crossing trigger, not yet crossed, freshly stated
 *  - TRIGGERED    the stated crossing was observed at a daily close (sticky —
 *                 a fired call is performance history, it never un-fires)
 *  - STALE        parseable but uncrossed past the stale horizon (3d default —
 *                 STALE narrows to the untriggered book, house law 2026-08-16)
 *  - NEEDS_LEVEL  no crossable trigger in the entry text — the pass cannot
 *                 evaluate it, and the tile must say so instead of "LIVE"
 *  - QUOTE_SUSPECT the resolved quote is more than 3× away from the stated
 *                 level (split, delisting, or symbol mismatch — the NOW bug:
 *                 a 5:1 split made $1,117.50 language grade against a ~$140
 *                 quote). NOT evaluated — grading either way would fabricate;
 *                 the inbox surfaces it for a human restatement */
export type IdeaEvalState = "ARMED" | "TRIGGERED" | "STALE" | "NEEDS_LEVEL" | "QUOTE_SUSPECT";

export type IdeaEvaluation = {
  state: IdeaEvalState;
  /** parsed crossing level (null for NEEDS_LEVEL) */
  level: number | null;
  /** crossing direction the entry language states (null for NEEDS_LEVEL) */
  dir: "above" | "below" | null;
  /** the daily close the conclusion used (null when no quote resolved) */
  price: number | null;
  /** when the pass concluded this (epoch ms) */
  at: number;
  /** honest, human-readable cause */
  reason: string;
};

export type Idea = {
  id: string;
  /** the traded thing — "NQ", "NVDA", "BTC" — free-form symbol or name */
  instrument: string;
  /** the one-paragraph why */
  thesis: string;
  /** free-form level ("21,450", "break of 600") — honest to the source, never coerced to a number */
  entry: string;
  target: string;
  /** stop / invalidation level — free-form like the others (ADMIN-1) */
  stop?: string;
  riskLevel: IdeaRiskLevel;
  /** stated direction — absent when never stated (see IdeaSide) */
  side?: IdeaSide;
  status: IdeaStatus;
  source: IdeaSource;
  /** prior theses, oldest first — populated when a dedupe-approve REFRESHES a
   *  live idea (ADMIN-1); admin-side only, never on the public wire */
  thesisHistory?: string[];
  /** INTEGRITY-1 — set only by the daily book pass (server), never by hand;
   *  absent until the first pass sees the idea */
  evaluation?: IdeaEvaluation;
  /** REVIVAL-P1 — how the call ended (TARGET_HIT / STOPPED / EXPIRED). Set
   *  once by the daily outcome pass, never by hand, never re-judged. */
  outcome?: IdeaOutcome;
  /** INTEGRITY-1 — why this row sits in review (side/trigger conflict detail) */
  reviewReason?: string;
  /** fix/ticker-validation — the extractor resolved this symbol but could NOT
   *  confirm it is the right one: the resolved company disagrees with the one
   *  the speaker named, or the source returns no name to compare against.
   *  Stated on the row so the OWNER decides — never a reason to delete, and
   *  never a claim the symbol is wrong, only that it is unconfirmed.
   *  Admin-side only; it does not ride the public wire. */
  symbolNote?: string;
  /** DESK-INBOX — the human's stated reason, present only on denied rows */
  denyReason?: DenyReason;
  createdAt: number; // epoch ms
  updatedAt: number; // epoch ms
};

/** What the public rail receives: live ideas, provenance stripped. The
 *  evaluation rides along (INTEGRITY-1) so tiles can say TRIGGERED / STALE /
 *  NEEDS LEVEL instead of a blanket LIVE. */
export type PublicIdea = Pick<
  Idea,
  | "id"
  | "instrument"
  | "thesis"
  | "entry"
  | "target"
  | "stop"
  | "riskLevel"
  | "side"
  | "evaluation"
  | "outcome"
  | "createdAt"
  | "updatedAt"
>;

// Field caps — enforced by the validators, mirrored nowhere else.
export const MAX_INSTRUMENT_CHARS = 40;
export const MAX_THESIS_CHARS = 2000;
export const MAX_LEVEL_CHARS = 120;
export const MAX_IDEAS = 500;

export const IDEA_STATUSES: readonly IdeaStatus[] = ["draft", "review", "live", "closed", "invalidated", "denied"];
export const MAX_THESIS_HISTORY = 10;
export const IDEA_SOURCES: readonly IdeaSource[] = ["manual", "extracted", "august"];
export const IDEA_RISKS: readonly IdeaRiskLevel[] = ["low", "medium", "high"];
export const IDEA_SIDES: readonly IdeaSide[] = ["long", "short", "watch"];

// --- pure helpers -----------------------------------------------------------

export function toPublicIdea(i: Idea): PublicIdea {
  return {
    id: i.id,
    instrument: i.instrument,
    thesis: i.thesis,
    entry: i.entry,
    target: i.target,
    // absent stop/side stay absent on the wire — no key, not null (house absents)
    ...(i.stop ? { stop: i.stop } : {}),
    riskLevel: i.riskLevel,
    ...(i.side ? { side: i.side } : {}),
    ...(i.evaluation ? { evaluation: i.evaluation } : {}),
    ...(i.outcome ? { outcome: i.outcome } : {}),
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  };
}

// "2h ago" — coarse, honest buckets for the rail's timestamps. Past a month
// the relative form stops meaning anything; fall back to the plain date.
export function relativeTime(ts: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  const w = Math.floor(d / 7);
  if (w < 5) return `${w}w ago`;
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export type IdeaCreateInput = {
  instrument: string;
  thesis: string;
  entry: string;
  target: string;
  stop?: string;
  riskLevel: IdeaRiskLevel;
  side?: IdeaSide;
  status: IdeaStatus;
  source: IdeaSource;
  /** see Idea.symbolNote */
  symbolNote?: string;
};

/** `side: undefined` with the key PRESENT is a deliberate clear (the spread
 *  in updateIdea overwrites, and JSON.stringify drops the undefined).
 *  `archiveThesis` (ADMIN-1) rides a patch that REPLACES the thesis: the old
 *  thesis is pushed onto thesisHistory before the new one lands. */
export type IdeaPatchInput = Partial<Omit<IdeaCreateInput, "source">> & {
  archiveThesis?: boolean;
  /** DESK-INBOX — required with (and only with) status "denied" */
  denyReason?: DenyReason;
  /** feature/density-pass — THE FLAG-CLEARING VERB. The symbol gate can only
   *  ever say "I could not confirm this"; only a human can say "it is right".
   *  `true` retires the row's symbolNote. There is deliberately no way to SET
   *  a note through a patch: the gate writes it at extraction, a person clears
   *  it, and nothing in between can forge one. */
  clearSymbolNote?: boolean;
};

type Ok<T> = { ok: true; value: T };
type Err = { ok: false; error: string };

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

function fieldError(name: string, max: number): string {
  return `${name}_invalid_or_over_${max}_chars`;
}

/**
 * PURE. Validate a create body (house style: manual shape checks, snake_case
 * error strings, never partial). Levels may be empty ("thesis-only" ideas);
 * instrument + thesis are required. Unknown status/source/risk are rejected,
 * not defaulted — a typo must not silently publish.
 */
export function validateIdeaCreate(body: unknown): Ok<IdeaCreateInput> | Err {
  if (typeof body !== "object" || body === null) return { ok: false, error: "body_not_object" };
  const b = body as Record<string, unknown>;

  const instrument = typeof b.instrument === "string" ? collapse(b.instrument) : "";
  if (!instrument || instrument.length > MAX_INSTRUMENT_CHARS)
    return { ok: false, error: fieldError("instrument", MAX_INSTRUMENT_CHARS) };

  const thesis = typeof b.thesis === "string" ? b.thesis.trim() : "";
  if (!thesis || thesis.length > MAX_THESIS_CHARS)
    return { ok: false, error: fieldError("thesis", MAX_THESIS_CHARS) };

  const entry = typeof b.entry === "string" ? collapse(b.entry) : b.entry == null ? "" : null;
  if (entry === null || entry.length > MAX_LEVEL_CHARS)
    return { ok: false, error: fieldError("entry", MAX_LEVEL_CHARS) };

  const target = typeof b.target === "string" ? collapse(b.target) : b.target == null ? "" : null;
  if (target === null || target.length > MAX_LEVEL_CHARS)
    return { ok: false, error: fieldError("target", MAX_LEVEL_CHARS) };

  // stop is optional like side — absent/null/"" all mean "not stated"
  const stopRaw = b.stop === undefined || b.stop === null ? "" : b.stop;
  const stop = typeof stopRaw === "string" ? collapse(stopRaw) : null;
  if (stop === null || stop.length > MAX_LEVEL_CHARS)
    return { ok: false, error: fieldError("stop", MAX_LEVEL_CHARS) };

  const riskLevel = b.riskLevel;
  if (!IDEA_RISKS.includes(riskLevel as IdeaRiskLevel))
    return { ok: false, error: "risk_level_invalid" };

  // side is optional — absent/null/"" all mean "not stated"; anything else
  // must be a known side (a typo must not silently publish a direction)
  const side = b.side === undefined || b.side === null || b.side === "" ? undefined : b.side;
  if (side !== undefined && !IDEA_SIDES.includes(side as IdeaSide))
    return { ok: false, error: "side_invalid" };

  const status = b.status === undefined ? "draft" : b.status;
  if (!IDEA_STATUSES.includes(status as IdeaStatus)) return { ok: false, error: "status_invalid" };
  // DESK-INBOX — a row cannot be BORN denied: denial is a human resolution of
  // an existing row (and the create shape carries no reason to state)
  if (status === "denied") return { ok: false, error: "status_denied_at_create" };

  const source = b.source === undefined ? "manual" : b.source;
  if (!IDEA_SOURCES.includes(source as IdeaSource)) return { ok: false, error: "source_invalid" };

  // fix/ticker-validation — set by the extractor's symbol gate, not by a form.
  // Collapsed and capped like every other free-form field; absent when empty.
  const symbolNote =
    typeof b.symbolNote === "string" ? collapse(b.symbolNote).slice(0, MAX_LEVEL_CHARS * 2) : "";

  return {
    ok: true,
    value: {
      instrument,
      thesis,
      entry,
      target,
      ...(stop ? { stop } : {}),
      riskLevel: riskLevel as IdeaRiskLevel,
      ...(side !== undefined ? { side: side as IdeaSide } : {}),
      status: status as IdeaStatus,
      source: source as IdeaSource,
      ...(symbolNote ? { symbolNote } : {}),
    },
  };
}

/**
 * PURE. Validate a PATCH body: only known fields, each individually validated;
 * an empty patch is rejected. `source` is immutable (provenance is a fact).
 */
export function validateIdeaPatch(body: unknown): Ok<IdeaPatchInput> | Err {
  if (typeof body !== "object" || body === null) return { ok: false, error: "body_not_object" };
  const b = body as Record<string, unknown>;
  const patch: IdeaPatchInput = {};

  if (b.instrument !== undefined) {
    const v = typeof b.instrument === "string" ? collapse(b.instrument) : "";
    if (!v || v.length > MAX_INSTRUMENT_CHARS)
      return { ok: false, error: fieldError("instrument", MAX_INSTRUMENT_CHARS) };
    patch.instrument = v;
  }
  if (b.thesis !== undefined) {
    const v = typeof b.thesis === "string" ? b.thesis.trim() : "";
    if (!v || v.length > MAX_THESIS_CHARS)
      return { ok: false, error: fieldError("thesis", MAX_THESIS_CHARS) };
    patch.thesis = v;
  }
  if (b.entry !== undefined) {
    const v = typeof b.entry === "string" ? collapse(b.entry) : null;
    if (v === null || v.length > MAX_LEVEL_CHARS)
      return { ok: false, error: fieldError("entry", MAX_LEVEL_CHARS) };
    patch.entry = v;
  }
  if (b.target !== undefined) {
    const v = typeof b.target === "string" ? collapse(b.target) : null;
    if (v === null || v.length > MAX_LEVEL_CHARS)
      return { ok: false, error: fieldError("target", MAX_LEVEL_CHARS) };
    patch.target = v;
  }
  if (b.riskLevel !== undefined) {
    if (!IDEA_RISKS.includes(b.riskLevel as IdeaRiskLevel))
      return { ok: false, error: "risk_level_invalid" };
    patch.riskLevel = b.riskLevel as IdeaRiskLevel;
  }
  if (b.stop !== undefined) {
    // null/"" clears (an emptied inline field is a clear — key present,
    // value undefined → the store spread overwrites, stringify drops it)
    const v = b.stop === null ? "" : typeof b.stop === "string" ? collapse(b.stop) : null;
    if (v === null || v.length > MAX_LEVEL_CHARS)
      return { ok: false, error: fieldError("stop", MAX_LEVEL_CHARS) };
    patch.stop = v === "" ? undefined : v;
  }
  if (b.side !== undefined) {
    // null/"" clears the side (the admin one-click setter's un-set path)
    if (b.side === null || b.side === "") patch.side = undefined;
    else if (!IDEA_SIDES.includes(b.side as IdeaSide))
      return { ok: false, error: "side_invalid" };
    else patch.side = b.side as IdeaSide;
  }
  if (b.archiveThesis !== undefined) {
    if (typeof b.archiveThesis !== "boolean")
      return { ok: false, error: "archive_thesis_invalid" };
    if (b.archiveThesis) patch.archiveThesis = true; // meaningful only WITH a thesis
  }
  if (b.status !== undefined) {
    if (!IDEA_STATUSES.includes(b.status as IdeaStatus))
      return { ok: false, error: "status_invalid" };
    patch.status = b.status as IdeaStatus;
  }
  // DESK-INBOX — a denial must state its reason, and the reason travels only
  // with a denial (never a free-floating field write)
  if (b.denyReason !== undefined) {
    if (!DENY_REASONS.includes(b.denyReason as DenyReason))
      return { ok: false, error: "deny_reason_invalid" };
    if (patch.status !== "denied") return { ok: false, error: "deny_reason_without_denied" };
    patch.denyReason = b.denyReason as DenyReason;
  }
  if (patch.status === "denied" && patch.denyReason === undefined)
    return { ok: false, error: "deny_reason_required" };

  // feature/density-pass — a human confirming the symbol is the right one.
  // Only `true` is accepted: this verb exists to RETIRE a flag, never to write
  // one, so there is no path for a caller to stamp a row as unconfirmed.
  if (b.clearSymbolNote !== undefined) {
    if (b.clearSymbolNote !== true) return { ok: false, error: "clear_symbol_note_invalid" };
    patch.clearSymbolNote = true;
  }

  if (Object.keys(patch).length === 0) return { ok: false, error: "empty_patch" };
  return { ok: true, value: patch };
}

// --- store ------------------------------------------------------------------
// `august:ideas:v1` zset (score = createdAt) indexes `august:ideas:v1:{id}`
// JSON blobs. Lazy client, best-effort on the WRITE side: unconfigured or
// erroring Redis degrades to null — the app never 500s over the rail.
// The READ side no longer degrades to [] (fix/route-failure-honesty): a book
// nobody can read is not an empty book. See readIdeas.

const NS = "august:ideas:v1";
const K = {
  index: NS,
  idea: (id: string) => `${NS}:${id}`,
};

let _redis: Redis | null | undefined;
function getRedis(): Redis | null {
  if (_redis !== undefined) return _redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  // Garbage-tolerant: a `vercel env pull` can write masked "[SENSITIVE]"
  // placeholders for sensitive-type vars, and the Redis constructor THROWS on
  // a non-https URL — best-effort means that degrades to unconfigured, not 500.
  try {
    _redis = url && token && url.startsWith("https://") ? new Redis({ url, token }) : null;
  } catch {
    _redis = null;
  }
  return _redis;
}

export function ideasConfigured(): boolean {
  return getRedis() !== null;
}

function newIdeaId(): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `idea_${rand}`;
}

function parseIdea(raw: unknown): Idea | null {
  try {
    // Upstash auto-deserializes JSON — handle object OR string (house gotcha).
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (typeof v !== "object" || v === null) return null;
    const i = v as Idea;
    if (typeof i.id !== "string" || typeof i.instrument !== "string") return null;
    return i;
  } catch {
    return null;
  }
}

export async function getIdea(id: string): Promise<Idea | null> {
  const redis = getRedis();
  if (!redis || !id) return null;
  try {
    const raw = await redis.get(K.idea(id));
    return raw ? parseIdea(raw) : null;
  } catch {
    return null;
  }
}

/** The minimal store surface the book's read needs — injectable so node:test
 *  drives every failure path without Redis (the lib/push pattern). The client
 *  is memoized at first use, so a suite can never swap env in mid-file. */
export type IdeasKv = {
  zrange(key: string, start: number, stop: number, opts: { rev: boolean }): Promise<unknown>;
  get(key: string): Promise<unknown>;
};

/** The source name a reader sees when the book is missing rows. */
const IDEAS_SOURCE = "Upstash";
/** One stored blob through the injected store. Distinct from getIdea: a throw
 *  PROPAGATES here, because readIdeas is the caller that must tell a row that
 *  isn't there from a row it couldn't read. */
async function fetchIdea(kv: IdeasKv, id: string): Promise<Idea | null> {
  const raw = await kv.get(K.idea(id));
  return raw ? parseIdea(raw) : null;
}

/**
 * The book as a wire read (fix/route-failure-honesty, DESIGN_LAWS L11).
 * Newest first by createdAt, optionally filtered by status.
 *
 * An unreachable or unconfigured store is `unavailable` with its cause — never
 * an empty book. An empty book is the desk STATING it has no open calls, and
 * that is a false statement about the desk's own record when the truth is that
 * it cannot see them.
 *
 * A row whose blob is gone is an absence (the index outlives a deleted blob);
 * a row whose read THREW is a failure, and it is named in `failed` rather than
 * dropped from a list that then looks complete. Every row failing is the same
 * fact as the index failing: nothing answered.
 */
export async function readIdeas(
  status?: IdeaStatus,
  opts?: { kv?: IdeasKv | null },
): Promise<WireRead<Idea>> {
  const kv = opts?.kv !== undefined ? opts.kv : getRedis();
  if (!kv) return wireDown(STORE_UNCONFIGURED);
  try {
    const ids = (await kv.zrange(K.index, 0, MAX_IDEAS - 1, { rev: true })) as string[] | null;
    if (!ids || ids.length === 0) return wireOk([]);
    const reads = await Promise.allSettled(ids.map((id) => fetchIdea(kv, id)));
    const ideas: Idea[] = [];
    let unread = 0;
    let firstCause: unknown = null;
    for (const r of reads) {
      if (r.status === "rejected") {
        unread += 1;
        if (!firstCause) firstCause = r.reason;
        continue;
      }
      if (r.value) ideas.push(r.value);
    }
    // every row failing is the same blindness as the index failing
    if (unread === ids.length) return storeDown("ideas", firstCause);
    // a PARTIAL read states how much is missing, in rows. The store's own
    // words stay in the log (storeDown) — this wire is public and republished.
    const failed: SourceFailure[] = [];
    if (unread > 0) {
      console.error("[ideas] partial read:", rowsUnread(unread, ids.length), "—", firstCause);
      failed.push({ source: IDEAS_SOURCE, reason: rowsUnread(unread, ids.length) });
    }
    return wireOk(status ? ideas.filter((i) => i.status === status) : ideas, failed);
  } catch (e) {
    return storeDown("ideas", e);
  }
}

/** The public wire: live only, redacted, newest first — as a wire read. The
 *  redaction is toPublicIdea's, unchanged: a failure never widens it. */
export async function readLiveIdeas(opts?: { kv?: IdeasKv | null }): Promise<WireRead<PublicIdea>> {
  const read = await readIdeas("live", opts);
  if (read.state === "unavailable") return read;
  return wireOk(read.rows.map(toPublicIdea), read.failed);
}

/** REVIVAL-P1 — the public RECORD: closed calls that carry an outcome, in
 *  the redacted public shape. A closed row without an outcome (retired by
 *  hand) is not a graded call and never appears here. */
export async function readRecordIdeas(opts?: { kv?: IdeasKv | null }): Promise<WireRead<PublicIdea>> {
  const read = await readIdeas("closed", opts);
  if (read.state === "unavailable") return read;
  return wireOk(read.rows.filter((i) => i.outcome).map(toPublicIdea), read.failed);
}

/** Newest first by createdAt. Optionally filter by status. Empty when the
 *  store is unconfigured or down — kept for the internal callers (the daily
 *  pass, lib/call.ts, lib/desk-snapshot.ts) that already render their own
 *  absence. Anything on the PUBLIC wire reads readIdeas instead. */
export async function listIdeas(status?: IdeaStatus): Promise<Idea[]> {
  const read = await readIdeas(status);
  return read.state === "ok" ? read.rows : [];
}

/** The public wire's rows, as a plain list. Same caveat as listIdeas. */
export async function listLiveIdeas(): Promise<PublicIdea[]> {
  const read = await readLiveIdeas();
  return read.state === "ok" ? read.rows : [];
}

export async function createIdea(input: IdeaCreateInput): Promise<Idea | null> {
  const redis = getRedis();
  if (!redis) return null;
  const now = Date.now();
  const idea: Idea = { id: newIdeaId(), ...input, createdAt: now, updatedAt: now };
  try {
    await redis.set(K.idea(idea.id), JSON.stringify(idea));
    await redis.zadd(K.index, { score: idea.createdAt, member: idea.id });
    // Housekeeping: cap the index; evicted ids keep their blobs (cheap, and a
    // future un-cap can resurrect them) but stop appearing anywhere.
    await redis.zremrangebyrank(K.index, 0, -(MAX_IDEAS + 1));
    return idea;
  } catch {
    return null;
  }
}

export async function updateIdea(id: string, patch: IdeaPatchInput): Promise<Idea | null> {
  const redis = getRedis();
  if (!redis) return null;
  const existing = await getIdea(id);
  if (!existing) return null;
  // ADMIN-1 — a dedupe-approve REFRESH: the replaced thesis is preserved,
  // oldest first, capped (archiveThesis is a directive, never stored)
  // clearSymbolNote is a DIRECTIVE like archiveThesis — never a stored field
  const { archiveThesis, clearSymbolNote, ...fields } = patch;
  const archives =
    archiveThesis && typeof fields.thesis === "string" && fields.thesis !== existing.thesis
      ? [...(existing.thesisHistory ?? []), existing.thesis].slice(-MAX_THESIS_HISTORY)
      : undefined;
  const updated: Idea = {
    ...existing,
    ...fields,
    ...(archives ? { thesisHistory: archives } : {}),
    id: existing.id,
    updatedAt: Date.now(),
  };
  // INTEGRITY-1 — a human RESTATEMENT of the call (entry or side changed)
  // re-arms the machine's read: the prior evaluation judged a statement that
  // no longer exists, so even a sticky TRIGGERED clears and the next pass
  // evaluates the NEW statement. Sticky-vs-price stays; sticky-vs-human doesn't.
  const restated =
    (fields.entry !== undefined && fields.entry !== existing.entry) ||
    ("side" in fields && fields.side !== existing.side);
  if (restated) delete updated.evaluation;
  // leaving review by human hand retires the conflict note with it
  if (fields.status !== undefined && fields.status !== "review" && existing.status === "review") {
    delete updated.reviewReason;
  }
  // symmetric for denials — the reason lives only on a denied row
  if (fields.status !== undefined && fields.status !== "denied" && existing.status === "denied") {
    delete updated.denyReason;
  }
  // feature/density-pass — a human has confirmed the symbol is the right one.
  // Retired the same way the conflict and denial notes are: the note asked a
  // question, a person answered it, the note goes.
  if (clearSymbolNote) delete updated.symbolNote;
  try {
    await redis.set(K.idea(id), JSON.stringify(updated));
    return updated;
  } catch {
    return null;
  }
}

/** INTEGRITY-1 — the daily book pass records its conclusion WITHOUT bumping
 *  updatedAt: staleness measures the last human statement, and a nightly
 *  evaluation write must never reset that clock. */
export async function setIdeaEvaluation(id: string, evaluation: IdeaEvaluation): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  const existing = await getIdea(id);
  if (!existing) return false;
  try {
    await redis.set(K.idea(id), JSON.stringify({ ...existing, evaluation }));
    return true;
  } catch {
    return false;
  }
}

/** REVIVAL-P1 — record how a call ended and close it. Sticky: an idea that
 *  already carries an outcome is never re-judged. updatedAt is preserved — a
 *  machine conclusion is not a human statement. */
export async function closeIdeaWithOutcome(id: string, outcome: IdeaOutcome): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  const existing = await getIdea(id);
  if (!existing || existing.outcome) return false;
  try {
    await redis.set(K.idea(id), JSON.stringify({ ...existing, status: "closed", outcome }));
    return true;
  } catch {
    return false;
  }
}

/** INTEGRITY-1 — a live row whose side and entry language disagree leaves the
 *  public wire for REVIEW until a human resolves the direction. updatedAt is
 *  PRESERVED: it measures the last HUMAN statement (the staleness law), and a
 *  machine demotion is not one — a re-armed-unresolved row that ping-pongs
 *  back must not have its stale clock reset by the machine. */
export async function demoteIdeaToReview(id: string, reason: string): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  const existing = await getIdea(id);
  if (!existing) return false;
  const updated: Idea = { ...existing, status: "review", reviewReason: reason };
  try {
    await redis.set(K.idea(id), JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}

/** ADMIN-1 — hard delete (confirmed in the UI): the blob and its index entry. */
export async function deleteIdea(id: string): Promise<boolean> {
  const redis = getRedis();
  if (!redis || !id) return false;
  try {
    await redis.del(K.idea(id));
    await redis.zrem(K.index, id);
    return true;
  } catch {
    return false;
  }
}

// ADMIN-1 delta — MERGE: two ideas on the same ticker fold into one.

/** PURE. Merge semantics: the KEEPER keeps its levels/side/status/thesis; the
 *  absorbed idea's thesis (and history) folds into the keeper's history,
 *  oldest first, capped. Different tickers refuse ("mismatch"); merging an
 *  idea into itself refuses too. */
export function mergeIdeaRecords(keep: Idea, absorb: Idea, now: number = Date.now()): Idea | "mismatch" {
  if (keep.id === absorb.id) return "mismatch";
  if (keep.instrument.trim().toUpperCase() !== absorb.instrument.trim().toUpperCase()) return "mismatch";
  const history = [
    ...(keep.thesisHistory ?? []),
    ...(absorb.thesisHistory ?? []),
    absorb.thesis,
  ].filter((t) => t && t !== keep.thesis).slice(-MAX_THESIS_HISTORY);
  return { ...keep, thesisHistory: history, updatedAt: now };
}

/** MERGE store op: keeper updated, absorbed idea deleted (blob + index).
 *  Returns the merged keeper, "mismatch" on a ticker clash, null on a store
 *  failure or a missing id. */
export async function mergeIdeas(keepId: string, absorbId: string): Promise<Idea | "mismatch" | null> {
  const redis = getRedis();
  if (!redis) return null;
  const [keep, absorb] = await Promise.all([getIdea(keepId), getIdea(absorbId)]);
  if (!keep || !absorb) return null;
  const merged = mergeIdeaRecords(keep, absorb);
  if (merged === "mismatch") return "mismatch";
  try {
    await redis.set(K.idea(merged.id), JSON.stringify(merged));
    await redis.del(K.idea(absorb.id));
    await redis.zrem(K.index, absorb.id);
    return merged;
  } catch {
    return null;
  }
}

// ADMIN-1 — the F6 entry-language rule as a SUGGESTION (pure, editable in the
// UI): upward entry language → long, downward → short, nothing certain → null.
const LONG_ENTRY_RE =
  /\b(break(s|ing)? above|clears?|reclaims?|retest(s)? higher|above|breakout|hold(s)? support|bounce|calls?\b|long\b|buy(s|ing)?\b)/i;
const SHORT_ENTRY_RE =
  /\b(break(s|ing)? below|breakdown|loses?|below|rejection( at)?|fails? at|resistance holds?|puts?\b|short\b|sell(s|ing)?\b|fade(s)?\b)/i;

/** PURE. Suggest a side from stated entry language; null when ambiguous
 *  (both patterns, neither pattern, or no entry at all — never guess). Stop
 *  clauses are not entry language (feat/v4-1b-integrity): "reclaims 190; cut
 *  it below 182" suggests long, not "ambiguous". */
export function suggestSide(entry: string): IdeaSide | null {
  const e = entryLanguage(entry ?? "");
  if (!e) return null;
  const long = LONG_ENTRY_RE.test(e);
  const short = SHORT_ENTRY_RE.test(e);
  if (long === short) return null;
  return long ? "long" : "short";
}

// --- INTEGRITY-1 — reading a crossable trigger out of the entry text --------
// The entry string stays verbatim and free-form (the house law); these helpers
// are the machine's read of it. Only crossing language directly attached to a
// number is evaluable — "holds support", "watch for continuation", "break
// below the trendline" have no crossable level and honestly parse to null.

// "$1,117.50" · "9.45" · "772" — commas tolerated, $ optional.
const LEVEL_NUM = String.raw`\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)`;
// direction keyword immediately followed by a number (optionally a range like
// "772–772.50"); distance matters — "below the short-term uptrend; … $57.70"
// must NOT read 57.70 as the trigger.
const DIR_NUM_RE = new RegExp(
  String.raw`\b(above|over|under|below|loses?|clears?|reclaims?)\s+(?:the\s+)?${LEVEL_NUM}(?:\s*(?:[–—-]|to)\s*${LEVEL_NUM})?`,
  "gi",
);
const ABOVE_WORDS = new Set(["above", "over", "clear", "clears", "reclaim", "reclaims"]);
// A number wearing a UNIT is not a price level: "$100M revenue", "50-day
// moving average", "200dma", "21-day EMA", "30% off highs", "5% yield", "2x".
// Checked against the text immediately after the matched number.
const UNIT_AFTER_RE = /^\s*(?:%|x\b|(?:mm?|bn?|t)\b(?![\w.])|[-‑\s]?(?:day|week|month|year|yr)s?\b|d?ma\b|ema\b|sma\b)/i;
// …but a trailing k is the desk's thousands shorthand ("above 21.5k") — a
// price, multiplied through, not a unit rejection.
const K_AFTER_RE = /^\s*k\b(?![\w.])/i;
// Risk language immediately before a dir keyword marks a STOP, not an entry:
// "long above 9,450; stop below 9,400" is one-directional with its risk
// inline. ("out" is deliberately absent — "break out above X" is an entry.)
const STOP_BEFORE_RE = /\b(?:stop(?:s|ped)?|cut(?:\s+it)?|risk(?:ing)?|invalid\w*|exit\w*)\s*(?:it\s+|is\s+|at\s+)?$/i;
// feat/v4-1b-integrity — STOP / INVALIDATION LANGUAGE NEVER YIELDS AN ENTRY
// TRIGGER. The adjacency rule above missed words in between: AGI's "current
// levels; stop consideration under $34.80" read as a BELOW 34.80 entry on a
// long, and the stop-out marked it TRIGGERED. A stop word now claims the
// FIRST price-like number after it in its own clause, however many words sit
// between ("stop consideration under X", "invalidated if it closes below X",
// "cut it at X", "stop-loss $X"). "no stop" / "without a stop" claim nothing,
// and "non-stop" / "unstoppable" are not the word.
const STOP_LEAD_RE =
  /(?<![\w-])(?:stop(?:s|ped|ping)?(?:[-\s]?loss(?:es)?)?|invalidat\w*|invalid|cut(?:s|ting)?\s+(?:it|losses?|the\s+(?:trade|position)))\b/gi;
const STOP_NEGATED_RE = /\b(?:no|not|without(?:\s+a)?)\s+$/i;
// A clause ends at ';' ')' a newline, a comma or spaced dash followed by
// space, or a SENTENCE period — never the '.' inside "$34.80" or the ',' in
// "$1,117.50" (the extractor's own clause rule, lib/transcripts.ts).
const CLAUSE_END_RE = /[;)\n|]|,\s|\s[–—-]\s|\.(?:\s|$)/;
// …and the trailing shape: a crossing + number that is itself NAMED the stop
// ("under 34.80 is the stop", "below $30 invalidates the setup"). The stop
// word must not carry a level of its own — in "above 50 stop below 45" the
// stop belongs to 45, and 50 stays the entry.
const STOP_AFTER_RE =
  /^\s*(?:[:=]\s*)?(?:(?:is|would\s+be|will\s+be|as)\s+)?(?:(?:the|my|our|a|an)\s+)?(?:stop(?:s|ped)?(?:[-\s]?loss)?|invalidat\w*|invalid)\b(?!\s*(?:loss\s*)?(?:[:=]\s*)?(?:at\b|@|above\b|over\b|under\b|below\b|loses?\b|clears?\b|reclaims?\b|\$|\d))/i;
// Bare 19xx/20xx integers (no $, no comma, no decimals) read as YEARS, not
// prices — "loses 2024 support". A real four-digit price is written $2,024 /
// 2,024 / 2024.50 in this book's idiom.
const YEAR_LIKE = (raw: string, value: number) =>
  Number.isInteger(value) && value >= 1990 && value <= 2039 && !/[$,.]/.test(raw);
// two-sided phrasing check by keywords alone (covers "break above X OR break
// below $Y" where only one side carries a number)
const BREAK_ABOVE_RE = /\bbreak\w*(?:\s+out)?\s+above\b/i;
const BREAK_BELOW_RE = /\bbreak\w*(?:\s+out)?\s+below\b/i;

export type ParsedTrigger =
  | { kind: "level"; dir: "above" | "below"; level: number }
  | { kind: "two_sided" };

/** feat/v4-1b-integrity — a level the entry states as its STOP. `dir` is null
 *  when the stop names no crossing ("cut it at 182", "stop-loss $30"). */
export type StopRead = { dir: "above" | "below" | null; level: number };

/** feat/v4-1b-integrity — a crossing the entry states that the parser REFUSED
 *  as a trigger: it points against the row's stated side ("below 34.80" on a
 *  long). A parse failure, never an evaluable level. */
export type RejectedTrigger = { dir: "above" | "below"; level: number; side: "long" | "short" };

/** The pass's whole read of one entry string. `trigger` is the only thing
 *  that can ever be evaluated; `stop` and `rejected` exist so the pass can
 *  record WHY a row has no trigger. */
export type EntryRead = {
  trigger: ParsedTrigger | null;
  stop: StopRead | null;
  rejected: RejectedTrigger | null;
};

const toNum = (s: string): number => Number(s.replace(/,/g, ""));

// Every number in a string, under the SAME grammar parseEntryTrigger uses —
// the direction-keyword requirement is what's dropped, nothing else.
const BARE_NUM_RE = new RegExp(LEVEL_NUM, "gi");

type Span = { start: number; end: number };
type DirHit = Span & { dir: "above" | "below"; level: number; stop: boolean };

/** every direction + number the text states, unit/year guards applied (the
 *  grammar INTEGRITY-1 established — unchanged) */
function dirHits(e: string): DirHit[] {
  const hits: DirHit[] = [];
  for (const m of e.matchAll(DIR_NUM_RE)) {
    const word = m[1].toLowerCase();
    const dir: "above" | "below" = ABOVE_WORDS.has(word) ? "above" : "below";
    const start = m.index ?? 0;
    const end = start + m[0].length;
    // the text right after the LAST number of this match decides the unit test
    const after = e.slice(end);
    const kMult = K_AFTER_RE.test(after) ? 1000 : 1;
    if (kMult === 1 && UNIT_AFTER_RE.test(after)) continue; // "$100M", "50-day", "30%" — not a price
    const a = toNum(m[2]);
    const b = m[3] != null ? toNum(m[3]) : null;
    if (!Number.isFinite(a) || a <= 0) continue;
    if (b == null && kMult === 1 && YEAR_LIKE(m[2], a)) continue; // "loses 2024 support" — a year
    const level =
      (b != null && Number.isFinite(b) && b > 0 ? (dir === "above" ? Math.max(a, b) : Math.min(a, b)) : a) * kMult;
    // inline stop (adjacent risk word) or a crossing NAMED the stop after it
    const stop = STOP_BEFORE_RE.test(e.slice(0, start)) || STOP_AFTER_RE.test(after);
    hits.push({ start, end, dir, level, stop });
  }
  return hits;
}

/** the first price-like number in [from, to) — the same unit / year guards
 *  as statedPriceNumbers, with the $ exception for the year band */
function firstPriceIn(e: string, from: number, to: number): (Span & { value: number }) | null {
  const slice = e.slice(from, to);
  for (const m of slice.matchAll(BARE_NUM_RE)) {
    const start = from + (m.index ?? 0);
    const end = start + m[0].length;
    const after = e.slice(end);
    const kMult = K_AFTER_RE.test(after) ? 1000 : 1;
    if (kMult === 1 && UNIT_AFTER_RE.test(after)) continue;
    const v = toNum(m[1]);
    if (!Number.isFinite(v) || v <= 0) continue;
    if (kMult === 1 && YEAR_LIKE(m[1], v) && !/\$/.test(m[0])) continue;
    return { start, end, value: v * kMult };
  }
  return null;
}

/** stop spans claimed by a leading stop word: the word through the first
 *  price-like number after it, inside the word's own clause */
function leadStopSpans(e: string): Array<Span & { value: number }> {
  const spans: Array<Span & { value: number }> = [];
  for (const m of e.matchAll(STOP_LEAD_RE)) {
    const start = m.index ?? 0;
    if (STOP_NEGATED_RE.test(e.slice(Math.max(0, start - 12), start))) continue; // "no stop", "without a stop"
    const from = start + m[0].length;
    const rest = e.slice(from);
    const cut = rest.search(CLAUSE_END_RE);
    const to = cut === -1 ? e.length : from + cut;
    const num = firstPriceIn(e, from, to);
    if (num) spans.push({ start, end: num.end, value: num.value });
  }
  return spans;
}

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

/** PURE (feat/v4-1b-integrity). The pass parser's whole read of an entry.
 *
 *  STOP / INVALIDATION LANGUAGE NEVER YIELDS AN ENTRY TRIGGER: a crossing a
 *  stop word claims ("stop consideration under $34.80", "stop below X",
 *  "invalidated below X", "cut it at X"), one an adjacent risk word marks
 *  ("risk below X", "exit under X"), and one named the stop after it ("under
 *  34.80 is the stop") all populate `stop`, never `trigger`.
 *
 *  A candidate trigger that POINTS AGAINST THE STATED SIDE (a long whose only
 *  crossing is below, a short whose only crossing is above) is a PARSE
 *  FAILURE: `trigger` is null and `rejected` says what was refused. A watch
 *  row, or a row with no stated side, has nothing to contradict.
 *
 *  Everything else is INTEGRITY-1 unchanged: ranges take the far edge,
 *  unit-qualified numbers and bare years are not prices, both entry
 *  directions → two_sided, nothing crossable → null. */
export function readEntry(entry: string, side?: IdeaSide): EntryRead {
  const e = (entry ?? "").trim();
  if (!e) return { trigger: null, stop: null, rejected: null };
  const lead = leadStopSpans(e);
  const hits = dirHits(e).map((h) => (h.stop || lead.some((s) => overlaps(s, h)) ? { ...h, stop: true } : h));

  // the stop, in text order: a claimed crossing carries its direction; a bare
  // claimed number ("cut it at 182") carries none
  const stops: Array<{ at: number; read: StopRead }> = [
    ...hits.filter((h) => h.stop).map((h) => ({ at: h.start, read: { dir: h.dir, level: h.level } })),
    ...lead
      .filter((s) => !hits.some((h) => h.stop && overlaps(s, h)))
      .map((s) => ({ at: s.start, read: { dir: null, level: s.value } })),
  ].sort((a, b) => a.at - b.at);
  const stop = stops[0]?.read ?? null;

  const entryHits = hits.filter((h) => !h.stop);
  // the keyword-only two-sided check reads the ENTRY language — the text with
  // its stop clauses removed ("break above 50; stop on a break below 45" is
  // one direction with its risk stated)
  const language = entryLanguage(e);
  const dirs = new Set(entryHits.map((h) => h.dir));
  if (dirs.size > 1 || (BREAK_ABOVE_RE.test(language) && BREAK_BELOW_RE.test(language))) {
    return { trigger: { kind: "two_sided" }, stop, rejected: null };
  }
  if (entryHits.length === 0) return { trigger: null, stop, rejected: null };
  const { dir, level } = entryHits[0];
  if ((side === "long" && dir === "below") || (side === "short" && dir === "above")) {
    return { trigger: null, stop, rejected: { dir, level, side } };
  }
  return { trigger: { kind: "level", dir, level }, stop, rejected: null };
}

/** PURE. The entry text with every stop clause cut out — what the entry-
 *  language rules (side suggestion, two-sided keywords) are allowed to read.
 *  A direction word inside a stop clause is the stop's, never the entry's. */
export function entryLanguage(entry: string): string {
  const e = (entry ?? "").trim();
  if (!e) return "";
  const lead = leadStopSpans(e);
  // a claimed crossing extends the cut to its whole match ("under $33–$34")
  const spans: Span[] = [...lead, ...dirHits(e).filter((h) => h.stop || lead.some((s) => overlaps(s, h)))];
  if (spans.length === 0) return e;
  spans.sort((a, b) => a.start - b.start);
  let out = "";
  let at = 0;
  for (const s of spans) {
    // an adjacent risk word sits just before its crossing — take it too
    let start = s.start;
    const before = e.slice(at, start).match(/\b(?:stop(?:s|ped)?|cut(?:\s+it)?|risk(?:ing)?|invalid\w*|exit\w*)\s*(?:it\s+|is\s+|at\s+)?$/i);
    if (before) start -= before[0].length;
    if (start < at) start = at;
    out += `${e.slice(at, start)} ; `;
    at = Math.max(at, s.end);
  }
  return `${out}${e.slice(at)}`.replace(/\s+/g, " ").trim();
}

/** PURE. Read the crossable trigger the entry language states — readEntry's
 *  `trigger`. Pass the row's stated side wherever one exists: without it, a
 *  crossing against the side cannot be refused. */
export function parseEntryTrigger(entry: string, side?: IdeaSide): ParsedTrigger | null {
  return readEntry(entry, side).trigger;
}

/** PURE. Every number in `text` that could be a price level, as numbers.
 *  Unit-wearing and year-like numbers are rejected exactly as the trigger
 *  parser rejects them ("$100M", "50-day", "30%", "2024"), and the desk's
 *  thousands shorthand is multiplied through ("21.5k" → 21500). */
export function statedPriceNumbers(text: string): Set<number> {
  const out = new Set<number>();
  const t = (text ?? "").trim();
  if (!t) return out;
  for (const m of t.matchAll(BARE_NUM_RE)) {
    const after = t.slice((m.index ?? 0) + m[0].length);
    const kMult = K_AFTER_RE.test(after) ? 1000 : 1;
    if (kMult === 1 && UNIT_AFTER_RE.test(after)) continue;
    const v = toNum(m[1]);
    if (!Number.isFinite(v) || v <= 0) continue;
    // The year guard asks a HARDER question than this function does. The
    // grader must refuse to arm "loses 2024 support"; this is only asking
    // whether the speaker named a price at all, and a $ says they did —
    // gold at $1,995 and ETH at $2,010 live inside the year band. A bare
    // 2024 with no $ stays a year, per the book's idiom.
    const dollared = /\$\s*$/.test(m[0].slice(0, m[0].length - m[1].length)) || /^\s*\$/.test(m[0]);
    if (kMult === 1 && YEAR_LIKE(m[1], v) && !dollared) continue;
    out.add(v * kMult);
  }
  return out;
}

/** PURE. Does this entry state a price at all? "double bottom off $35
 *  support" does (the parser just can't attach a direction to it); "watch for
 *  continued breakout" does not. The extractor's floor uses this to tell a
 *  level-bearing idea from bare commentary. */
export function statesPriceLevel(text: string): boolean {
  return statedPriceNumbers(text).size > 0;
}

export type EntryConflict = "two_sided" | "side_mismatch";

/** PURE. Side and trigger direction must agree (INTEGRITY-1): a two-sided
 *  entry, or a stated side that contradicts the entry language, is a conflict
 *  — such a row belongs in REVIEW, never LIVE. Stop clauses are cut out
 *  before the language is read (feat/v4-1b-integrity): "long above 9,450;
 *  stop below 9,400" is one direction with its risk stated, not two-sided.
 *
 *  The read here is side-BLIND on purpose, so the extractor still sends a
 *  draft whose crossing contradicts its side to REVIEW. The daily pass asks
 *  the side-aware question instead (bookPassConflict): on a LIVE row that
 *  crossing is a parse failure recorded as NEEDS_LEVEL. */
export function entryConflict(side: IdeaSide | undefined, entry: string): EntryConflict | null {
  const parsed = parseEntryTrigger(entry);
  if (parsed?.kind === "two_sided") return "two_sided";
  const language = entryLanguage(entry);
  if (LONG_ENTRY_RE.test(language) && SHORT_ENTRY_RE.test(language)) return "two_sided";
  if (side === "long" || side === "short") {
    const impliedSide: IdeaSide | null =
      parsed?.kind === "level" ? (parsed.dir === "above" ? "long" : "short") : suggestSide(entry);
    if (impliedSide && impliedSide !== side) return "side_mismatch";
  }
  return null;
}

/** PURE (feat/v4-1b-integrity). The daily pass's conflict question for a LIVE
 *  row. A two-sided entry, or entry LANGUAGE that contradicts the side, still
 *  demotes to REVIEW. A crossing that points against the stated side does not:
 *  it is a parse failure, and the row stays live as NEEDS_LEVEL with the
 *  refusal recorded in its evaluation. */
export function bookPassConflict(side: IdeaSide | undefined, entry: string): EntryConflict | null {
  const conflict = entryConflict(side, entry);
  if (conflict === "side_mismatch" && readEntry(entry, side).rejected) return null;
  return conflict;
}

// --- DESK-INBOX — the one queue of everything a human must resolve ----------

/** PURE. The machine-crossable entry string SET LEVEL writes: direction +
 *  $-and-comma formatted number, so the parser can never misread it (bare
 *  four-digit integers read as YEARS by design — the $ is required, not
 *  decoration). Precision is EXACT: as many fraction digits as the human
 *  typed (capped at 8), never quantized — writing "above $0.09" for a stated
 *  0.0945 would grade a level nobody stated. Callers must still round-trip
 *  the result through parseEntryTrigger and refuse on mismatch. */
export function buildLevelEntry(dir: "above" | "below", level: number): string {
  const decimals = Math.min((String(level).split(".")[1] ?? "").length, 8);
  const formatted = level.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${dir} $${formatted}`;
}

export type InboxBuckets = {
  /** drafts from ingest (or the manual form) awaiting APPROVE / DENY */
  pending: Idea[];
  /** live rows the pass can't evaluate: no crossable level, or a suspect quote */
  needsLevel: Idea[];
  /** side/entry-language conflicts awaiting KEEP SIDE / FLIP SIDE */
  review: Idea[];
};

/** PURE. Membership in the inbox — the ONLY path into the lifecycle for
 *  anything the extractor can't fully parse. Newest first inside each group.
 *  NEEDS LEVEL includes fresh rows the pass hasn't seen yet (parse decides,
 *  not the stored evaluation) and QUOTE_SUSPECT rows (a level exists but the
 *  quote can't be trusted against it). */
export function inboxBuckets(ideas: Idea[]): InboxBuckets {
  const newest = (a: Idea, b: Idea) => b.createdAt - a.createdAt;
  const pending = ideas.filter((i) => i.status === "draft").sort(newest);
  const review = ideas.filter((i) => i.status === "review").sort(newest);
  const needsLevel = ideas
    .filter((i) => {
      if (i.status !== "live") return false;
      const ev = i.evaluation;
      if (ev?.state === "NEEDS_LEVEL" || ev?.state === "QUOTE_SUSPECT") return true;
      if (ev) return false; // the pass has a real read (ARMED/TRIGGERED/STALE)
      // side-aware, like the pass: a crossing against the stated side is not
      // a level, so the row needs one
      const parsed = parseEntryTrigger(i.entry, i.side);
      return parsed === null || parsed.kind === "two_sided";
    })
    .sort(newest);
  return { pending, needsLevel, review };
}

/** PURE. The console header count: everything awaiting a human tap. */
export function inboxCount(ideas: Idea[]): number {
  const b = inboxBuckets(ideas);
  return b.pending.length + b.needsLevel.length + b.review.length;
}

/** Stale horizon for the untriggered book — same dial as the tracker
 *  (TRACKER_STALE_DAYS overrides; finalized at 3, owner order 2026-08-16). */
export const BOOK_STALE_DAYS = 3;
const DAY_MS = 86_400_000;

/** The plain NEEDS_LEVEL cause — nothing crossable, nothing refused. */
export const NO_TRIGGER_REASON = "no crossable trigger stated in the entry";
/** Marks the part of a reason recording a TRIGGERED the pass withdrew. It is
 *  carried forward while the row stays NEEDS_LEVEL, so the public record of a
 *  published-then-withdrawn call does not vanish on the next night's rewrite. */
export const WITHDRAWN_MARK = " · withdrawn: ";

/** PURE. Why a row has no evaluable trigger, in words the Verdict card shows. */
export function needsLevelReason(read: EntryRead): string {
  const stopWords = read.stop
    ? `${read.stop.dir ? `${read.stop.dir} ` : ""}${read.stop.level} is stop language, and a stop never arms an entry trigger`
    : null;
  if (read.rejected) {
    const r = read.rejected;
    return `trigger ${r.dir} ${r.level} points against the stated ${r.side} — a parse failure, not evaluated (restate the level in the inbox)${stopWords ? `; ${stopWords}` : ""}`;
  }
  if (read.trigger?.kind === "two_sided") return "two-sided entry — no single crossable trigger";
  if (stopWords) return `no crossable entry trigger: ${stopWords}`;
  return NO_TRIGGER_REASON;
}

/** PURE. One live idea vs one daily close (INTEGRITY-1). Precedence:
 *  TRIGGERED is sticky (a fired call is performance history and never
 *  un-fires) → NEEDS_LEVEL (nothing crossable — the tile must say so, not
 *  "LIVE") → STALE (crossable but uncrossed past the horizon; STALE narrows
 *  to the untriggered book) → ARMED.
 *
 *  feat/v4-1b-integrity — the entry is read SIDE-AWARE (readEntry), and the
 *  stickiness holds only while the entry still STATES the trigger that fired.
 *  A TRIGGERED concluded from a level the parser no longer reads as the entry
 *  (AGI: its STOP, read as a below-34.80 entry, fired on the stop-out) was
 *  never an entry crossing, so it is withdrawn and the row re-evaluates — the
 *  reason names what was withdrawn. The entry text is unchanged in that case
 *  (a human restatement already clears the evaluation in updateIdea), so only
 *  a parser correction can release a sticky verdict. */
export function evaluateLiveIdea(
  idea: Pick<Idea, "entry" | "updatedAt" | "evaluation"> & Partial<Pick<Idea, "side">>,
  price: number | null,
  now: number,
  staleDays: number = BOOK_STALE_DAYS,
): IdeaEvaluation {
  const prior = idea.evaluation;
  const read = readEntry(idea.entry, idea.side);
  const parsed = read.trigger;
  let withdrawn = "";
  if (prior?.state === "TRIGGERED") {
    const stillStated = parsed?.kind === "level" && parsed.dir === prior.dir && parsed.level === prior.level;
    if (stillStated) return prior; // sticky — performance history
    const day = new Date(prior.at).toISOString().slice(0, 10);
    withdrawn = `${WITHDRAWN_MARK}the TRIGGERED ${prior.dir ?? ""} ${prior.level ?? ""} of ${day} judged a trigger the entry does not state`.replace(/\s{2,}/g, " ");
  }

  if (!parsed || parsed.kind !== "level") {
    // a withdrawal recorded on an earlier night stays on the record while the
    // row remains without a trigger
    const carried =
      !withdrawn && prior?.state === "NEEDS_LEVEL" && prior.reason.includes(WITHDRAWN_MARK)
        ? prior.reason.slice(prior.reason.indexOf(WITHDRAWN_MARK))
        : withdrawn;
    return {
      state: "NEEDS_LEVEL",
      level: null,
      dir: null,
      price,
      at: now,
      reason: `${needsLevelReason(read)}${carried}`,
    };
  }
  const { dir, level } = parsed;
  // QUOTE SUSPECT (DESK-INBOX, the NOW bug): a quote more than 3× away from
  // the stated level means the two aren't measuring the same thing — a split
  // (NOW 5:1, 2025-12-18: "$1,117.50" language vs a ~$140 quote), a delisting,
  // or a symbol mismatch. Grading either way would fabricate (a "below" level
  // would spuriously fire sticky TRIGGERED). Refuse to evaluate; the inbox
  // surfaces it for a human restatement.
  if (price != null && price > 0 && (price > level * 3 || price * 3 < level)) {
    return {
      state: "QUOTE_SUSPECT",
      level,
      dir,
      price,
      at: now,
      reason: `quote ${price} is more than 3× away from the stated level ${level} — split, delisting, or symbol mismatch; not evaluated (restate the level in the inbox)${withdrawn}`,
    };
  }
  if (price != null) {
    const crossed = dir === "above" ? price >= level : price <= level;
    if (crossed) {
      return {
        state: "TRIGGERED",
        level,
        dir,
        price,
        at: now,
        // "close-pass price", not "daily close" — for 24/7 instruments (BTC)
        // the 22:10 UTC snapshot is a pass price, not an exchange close
        reason: `close-pass price ${price} ${dir === "above" ? "≥" : "≤"} stated trigger ${level} (crossing between passes not directly observed)${withdrawn}`,
      };
    }
  }
  const stale = now - idea.updatedAt > staleDays * DAY_MS;
  return {
    state: stale ? "STALE" : "ARMED",
    level,
    dir,
    price,
    at: now,
    reason: `${
      price == null
        ? stale
          ? `no quote resolved — crossing unconfirmed; no re-statement in ${staleDays}d`
          : "no quote resolved — crossing unevaluated this pass"
        : stale
          ? `trigger uncrossed and no re-statement in ${staleDays}d`
          : "stated trigger not yet crossed"
    }${withdrawn}`,
  };
}

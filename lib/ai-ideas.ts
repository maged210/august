// REVIVAL-P8 — August's own ideas. Once a day, after the close, the desk asks
// Claude for a few trade ideas grounded ONLY in the free market data it hands
// over (movers, sectors, recent daily bars for a fixed universe). Every answer
// lands as a DRAFT with source "august": nothing publishes until the owner
// approves it in the desk inbox.
//
// Degrades quietly (L11: the reason is recorded, never a blank):
//   - writes off (preview)            → skipped, reason logged by the caller
//   - no ANTHROPIC_API_KEY            → skipped, "Anthropic key is not set"
//   - no database                     → skipped
//   - daily budget used               → skipped
//   - model refused / unusable answer → run logged with the cause, no drafts
//
// The pure parts (universe, prompt, schema, validation) are exported for tests.
import Anthropic from "@anthropic-ai/sdk";
import { Redis } from "@upstash/redis";
import { createIdea, parseEntryTrigger, readLiveIdeas, listIdeas, type IdeaCreateInput } from "./ideas";
import { getDailyBars, getMovers, getSectors, type DailyBar, type Mover, type Sector } from "./markets";
import { etDayKey } from "./ingest";
import { aiConfigured } from "./transcripts";
import { writesAllowed, writesOffReason } from "./write-guard";

export const AI_IDEAS_MODEL = "claude-opus-5-5";
export const DEFAULT_AI_BUDGET = 3;
const MAX_AI_BUDGET = 10;

/** Liquid names the desk always looks at, so a quiet day still has a universe. */
export const CORE_UNIVERSE = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD", "JPM"] as const;

export function aiBudget(raw: string | undefined): number {
  const n = Number.parseInt((raw ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_AI_BUDGET;
  return Math.min(n, MAX_AI_BUDGET);
}

export type SymbolContext = {
  sym: string;
  last: number;
  chg1d: number; // %
  chg20d: number; // %
  high20: number;
  low20: number;
};

/** PURE. A compact read of one symbol's last ~20 sessions. Null when there
 *  aren't enough bars to say anything honest. */
export function summarizeBars(sym: string, bars: DailyBar[]): SymbolContext | null {
  const b = bars.filter((x) => Number.isFinite(x.c) && x.c > 0);
  if (b.length < 21) return null;
  const last = b[b.length - 1].c;
  const prev = b[b.length - 2].c;
  const base = b[b.length - 21].c;
  const win = b.slice(-20);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    sym,
    last: r2(last),
    chg1d: r2(((last - prev) / prev) * 100),
    chg20d: r2(((last - base) / base) * 100),
    high20: r2(Math.max(...win.map((x) => x.h))),
    low20: r2(Math.min(...win.map((x) => x.l))),
  };
}

/** PURE. The symbols the model may choose from: today's movers plus the core
 *  list, de-duplicated, plain US tickers only. */
export function buildUniverse(movers: { gainers: Mover[]; losers: Mover[] } | null): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    const u = (s ?? "").trim().toUpperCase();
    if (/^[A-Z]{1,5}$/.test(u) && !out.includes(u)) out.push(u);
  };
  for (const m of movers?.gainers ?? []) add(m.sym);
  for (const m of movers?.losers ?? []) add(m.sym);
  for (const s of CORE_UNIVERSE) add(s);
  return out.slice(0, 20);
}

export const AI_IDEAS_SYSTEM =
  "You are AUGUST, a disciplined trading desk. From the market data given, propose swing-trade ideas for the next 1 to 10 sessions. " +
  "Use ONLY symbols listed in the data and ONLY prices consistent with it. Each idea needs one direction and three numeric levels: " +
  "for a long, stop < entry < target; for a short, target < entry < stop. Entry is a trigger level within 5% of the last price " +
  "(a long triggers on a move ABOVE entry, a short on a move BELOW it). Aim for at least 1.5 to 1 reward to risk. " +
  "The thesis is one plain sentence of at most 25 words a beginner can follow, naming the data point it rests on. " +
  "Skip any symbol in the 'already covered' list. Fewer, better ideas beat filler; an empty list is a valid answer.";

/** PURE. The user turn: the data, as compact lines. */
export function buildAiIdeasPrompt(args: {
  symbols: SymbolContext[];
  sectors: Sector[];
  covered: string[];
  max: number;
}): string {
  const lines = args.symbols.map(
    (s) => `${s.sym}: last ${s.last}, 1d ${s.chg1d}%, 20d ${s.chg20d}%, 20d range ${s.low20}–${s.high20}`,
  );
  const sect = args.sectors
    .slice(0, 11)
    .map((s) => `${s.name} (${s.etf}) ${Math.round(s.chgPct * 100) / 100}%`)
    .join("; ");
  return [
    `Propose at most ${args.max} ideas.`,
    `Symbols (daily data, after today's close):`,
    ...lines,
    sect ? `Sectors today: ${sect}` : "Sectors today: unavailable",
    `Already covered (skip): ${args.covered.length ? args.covered.join(", ") : "none"}`,
  ].join("\n");
}

export const AI_IDEAS_SCHEMA = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          symbol: { type: "string" },
          side: { type: "string", enum: ["long", "short"] },
          entry: { type: "number" },
          target: { type: "number" },
          stop: { type: "number" },
          risk: { type: "string", enum: ["low", "medium", "high"] },
          thesis: { type: "string" },
        },
        required: ["symbol", "side", "entry", "target", "stop", "risk", "thesis"],
        additionalProperties: false,
      },
    },
  },
  required: ["ideas"],
  additionalProperties: false,
} as const;

export type AiIdeaReject = { symbol: string; why: string };

function fmt(n: number): string {
  return n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(2) : n.toFixed(4);
}

/** PURE. Turn the model's JSON into create inputs, rejecting anything the
 *  desk can't stand behind: unknown symbol, bad geometry, an entry far from
 *  the last price, thin reward to risk, duplicates, already-covered names. */
export function validateAiIdeas(
  text: string,
  ctx: { symbols: SymbolContext[]; covered: string[]; max: number },
): { drafts: IdeaCreateInput[]; rejected: AiIdeaReject[] } {
  const drafts: IdeaCreateInput[] = [];
  const rejected: AiIdeaReject[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { drafts, rejected: [{ symbol: "-", why: "answer was not JSON" }] };
  }
  const list = (parsed as { ideas?: unknown })?.ideas;
  if (!Array.isArray(list)) return { drafts, rejected: [{ symbol: "-", why: "answer had no ideas list" }] };
  const bySym = new Map(ctx.symbols.map((s) => [s.sym, s]));
  const covered = new Set(ctx.covered.map((s) => s.toUpperCase()));
  const used = new Set<string>();
  for (const raw of list) {
    if (drafts.length >= ctx.max) break;
    const o = raw as Record<string, unknown>;
    const sym = typeof o.symbol === "string" ? o.symbol.trim().toUpperCase() : "";
    const reject = (why: string) => rejected.push({ symbol: sym || "-", why });
    const s = bySym.get(sym);
    if (!s) { reject("symbol not in the data"); continue; }
    if (covered.has(sym)) { reject("already covered"); continue; }
    if (used.has(sym)) { reject("duplicate"); continue; }
    const side = o.side === "long" || o.side === "short" ? o.side : null;
    const entry = Number(o.entry), target = Number(o.target), stop = Number(o.stop);
    if (!side || ![entry, target, stop].every((n) => Number.isFinite(n) && n > 0)) { reject("missing side or levels"); continue; }
    const ok = side === "long" ? stop < entry && entry < target : target < entry && entry < stop;
    if (!ok) { reject("levels in the wrong order"); continue; }
    if (Math.abs(entry - s.last) / s.last > 0.06) { reject("entry too far from the last price"); continue; }
    const rr = Math.abs(target - entry) / Math.abs(entry - stop);
    if (!(rr >= 1.2)) { reject("reward to risk under 1.2"); continue; }
    const risk = o.risk === "low" || o.risk === "medium" || o.risk === "high" ? o.risk : "medium";
    const thesis = typeof o.thesis === "string" ? o.thesis.replace(/\s+/g, " ").trim().slice(0, 280) : "";
    if (thesis.length < 12) { reject("no thesis"); continue; }
    const entryText = `${side === "long" ? "Above" : "Below"} ${fmt(entry)}`;
    // the same parser the daily pass uses must read the trigger back
    const trig = parseEntryTrigger(entryText, side);
    if (!trig || trig.kind !== "level") { reject("entry not readable"); continue; }
    used.add(sym);
    drafts.push({
      instrument: sym,
      thesis,
      entry: entryText,
      target: fmt(target),
      stop: fmt(stop),
      riskLevel: risk,
      side,
      status: "draft",
      source: "august",
    });
  }
  return { drafts, rejected };
}

// --- runner -----------------------------------------------------------------

const NS = "august:ai-ideas:v1";
const K = { log: `${NS}:log`, day: (d: string) => `${NS}:day:${d}` };
const LOG_MAX = 30;

export type AiIdeasRun = {
  at: number;
  ran: boolean;
  reason?: string;
  budget: number;
  usedToday: number;
  drafts: { id: string; symbol: string }[];
  rejected: AiIdeaReject[];
};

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

export async function readAiIdeasLog(): Promise<{ configured: boolean; keySet: boolean; budget: number; runs: AiIdeasRun[] }> {
  const budget = aiBudget(process.env.AI_IDEAS_DAILY_BUDGET);
  const keySet = aiConfigured();
  const redis = getRedis();
  if (!redis) return { configured: false, keySet, budget, runs: [] };
  try {
    const raw = (await redis.lrange(K.log, 0, LOG_MAX - 1)) as unknown[];
    const runs = raw
      .map((r) => {
        try {
          return (typeof r === "string" ? JSON.parse(r) : r) as AiIdeasRun;
        } catch {
          return null;
        }
      })
      .filter((r): r is AiIdeasRun => !!r && typeof r.at === "number");
    return { configured: true, keySet, budget, runs };
  } catch {
    return { configured: false, keySet, budget, runs: [] };
  }
}

async function logRun(redis: Redis, run: AiIdeasRun): Promise<void> {
  try {
    await redis.lpush(K.log, JSON.stringify(run));
    await redis.ltrim(K.log, 0, LOG_MAX - 1);
  } catch {
    /* best-effort */
  }
}

async function gatherContext(): Promise<{ symbols: SymbolContext[]; sectors: Sector[] }> {
  const [movers, sectors] = await Promise.all([
    getMovers().catch(() => null),
    getSectors().catch(() => [] as Sector[]),
  ]);
  const universe = buildUniverse(movers);
  const reads = await Promise.all(universe.map(async (sym) => summarizeBars(sym, await getDailyBars(sym))));
  return { symbols: reads.filter((r): r is SymbolContext => !!r), sectors };
}

/** The symbols the book already speaks to: live ideas and open drafts. */
async function coveredSymbols(): Promise<string[]> {
  const out = new Set<string>();
  try {
    const live = await readLiveIdeas();
    for (const i of live.state === "ok" ? live.rows : []) out.add(i.instrument.toUpperCase());
  } catch {
    /* best-effort */
  }
  try {
    for (const i of await listIdeas("draft")) out.add(i.instrument.toUpperCase());
  } catch {
    /* best-effort */
  }
  return [...out];
}

export async function runAiIdeas(now: number = Date.now(), deadline: number = now + 50_000): Promise<AiIdeasRun> {
  const budget = aiBudget(process.env.AI_IDEAS_DAILY_BUDGET);
  const run: AiIdeasRun = { at: now, ran: false, budget, usedToday: 0, drafts: [], rejected: [] };
  if (budget === 0) return { ...run, reason: "turned off (AI_IDEAS_DAILY_BUDGET is 0)" };
  if (!writesAllowed()) return { ...run, reason: writesOffReason() };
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

  const [{ symbols, sectors }, covered] = await Promise.all([gatherContext(), coveredSymbols()]);
  if (symbols.length < 3) {
    const out = { ...run, ran: true, reason: "market data unavailable" };
    await logRun(redis, out);
    return out;
  }

  const timeout = Math.max(5_000, deadline - Date.now());
  let text = "";
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0, timeout });
    const msg = await client.messages.create({
      model: AI_IDEAS_MODEL,
      max_tokens: 8000,
      system: AI_IDEAS_SYSTEM,
      output_config: { effort: "medium", format: { type: "json_schema", schema: AI_IDEAS_SCHEMA as unknown as Record<string, unknown> } },
      messages: [{ role: "user", content: buildAiIdeasPrompt({ symbols, sectors, covered, max: left }) }],
    });
    if (msg.stop_reason === "refusal") throw new Error("the model declined this request");
    if (msg.stop_reason === "max_tokens") throw new Error("the answer was cut off");
    text = msg.content
      .filter((c): c is Anthropic.TextBlock => c.type === "text")
      .map((c) => c.text)
      .join("")
      .trim();
  } catch (e) {
    const out = { ...run, ran: true, reason: `model call failed: ${e instanceof Error ? e.message.slice(0, 160) : "error"}` };
    await logRun(redis, out);
    return out;
  }

  const { drafts, rejected } = validateAiIdeas(text, { symbols, covered, max: left });
  run.rejected = rejected.slice(0, 10);
  for (const d of drafts) {
    const created = await createIdea(d).catch(() => null);
    if (!created) continue;
    run.drafts.push({ id: created.id, symbol: created.instrument });
    await redis.incr(dayKey);
    await redis.expire(dayKey, 3 * 86_400);
  }
  const out: AiIdeasRun = {
    ...run,
    ran: true,
    usedToday: used + run.drafts.length,
    ...(run.drafts.length ? {} : { reason: drafts.length ? "drafts could not be saved" : "no idea passed the desk's checks" }),
  };
  await logRun(redis, out);
  return out;
}

// REVIVAL P1 — write guard, outcomes, record, tiers, watch rule, ingest parsing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockPreviewWrite, writesAllowed } from "../lib/write-guard";
import { geometry, judgeOutcome, singleLevel, trackRecord, type IdeaOutcome } from "../lib/outcomes";
import { emptyTodayLine, groupByTier, presentAs, tierOf } from "../lib/tiers";
import { dailyBudget, etDayKey, parseChannelList, parseYouTubeFeed, pickNewVideos } from "../lib/ingest";
import type { DailyBar } from "../lib/markets";
import type { IdeaEvaluation } from "../lib/ideas";

const DAY = 86_400_000;

test("write guard: production writes, previews and local don't unless switched on", () => {
  assert.equal(writesAllowed({ VERCEL_ENV: "production" }), true);
  assert.equal(writesAllowed({ VERCEL_ENV: "preview" }), false);
  assert.equal(writesAllowed({ VERCEL_ENV: "preview", PREVIEW_WRITES: "1" }), true);
  assert.equal(writesAllowed({}), false);
  assert.equal(writesAllowed({ AUGUST_LOCAL_WRITES: "1" }), true);
});

test("write guard: preview blocks mutating API calls, not reads or sign-in", () => {
  const env = { VERCEL_ENV: "preview" };
  assert.equal(blockPreviewWrite("POST", "/api/admin/ideas", env), true);
  assert.equal(blockPreviewWrite("PATCH", "/api/admin/ideas/x", env), true);
  assert.equal(blockPreviewWrite("GET", "/api/ideas", env), false);
  assert.equal(blockPreviewWrite("POST", "/api/auth/signin/resend", env), false);
  assert.equal(blockPreviewWrite("POST", "/api/admin/ideas", { VERCEL_ENV: "production" }), false);
  assert.equal(blockPreviewWrite("POST", "/api/admin/ideas", {}), false);
});

test("outcomes: levels must be single and on the right sides", () => {
  assert.equal(singleLevel("$120"), 120);
  assert.equal(singleLevel("120 then 130"), null);
  assert.equal(singleLevel("trail it"), null);
  assert.deepEqual(geometry(100, 110, 95)?.dir, "long");
  assert.deepEqual(geometry(100, 90, 105)?.dir, "short");
  assert.equal(geometry(100, 110, 105), null);
});

const trig = (level: number, at: number): IdeaEvaluation => ({ state: "TRIGGERED", level, dir: "above", price: level, at, reason: "" });
const bar = (ts: number, o: number, h: number, l: number, c: number): DailyBar => ({ t: Math.floor(ts / 1000), o, h, l, c });

test("outcomes: long hits target after the trigger bar, R computed", () => {
  const t0 = Date.UTC(2026, 10, 2, 22);
  const idea = { target: "110", stop: "95", createdAt: t0 - DAY, evaluation: trig(100, t0) };
  const bars = [bar(t0 - 8 * 3_600_000, 99, 111, 98, 101), bar(t0 + 16 * 3_600_000, 101, 111, 100, 109)];
  const o = judgeOutcome(idea, bars, t0 + 2 * DAY);
  assert.equal(o?.result, "TARGET_HIT");
  assert.equal(o?.r, 2);
});

test("outcomes: a bar that spans both levels is graded stopped", () => {
  const t0 = Date.UTC(2026, 10, 2, 22);
  const idea = { target: "110", stop: "95", createdAt: t0, evaluation: trig(100, t0) };
  const o = judgeOutcome(idea, [bar(t0 + 16 * 3_600_000, 100, 112, 94, 100)], t0 + DAY);
  assert.equal(o?.result, "STOPPED");
  assert.equal(o?.r, -1);
});

test("outcomes: untriggered calls expire without R; young ones wait", () => {
  const now = Date.UTC(2026, 11, 2);
  const armed: IdeaEvaluation = { state: "ARMED", level: 100, dir: "above", price: 98, at: now, reason: "" };
  assert.equal(judgeOutcome({ target: "110", stop: "95", createdAt: now - 31 * DAY, evaluation: armed }, [], now)?.r, null);
  assert.equal(judgeOutcome({ target: "110", stop: "95", createdAt: now - 3 * DAY, evaluation: armed }, [], now), null);
  // ungradable trigger: no stop stated
  assert.equal(judgeOutcome({ target: "110", stop: undefined, createdAt: now, evaluation: trig(100, now - DAY) }, [], now), null);
});

test("record: win rate counts decided calls only, avg R over positions", () => {
  const o = (result: IdeaOutcome["result"], r: number | null): IdeaOutcome => ({ result, at: 0, price: null, r, reason: "" });
  const rec = trackRecord([o("TARGET_HIT", 2), o("STOPPED", -1), o("TARGET_HIT", 1), o("EXPIRED", null)]);
  assert.equal(rec.winRate, 0.667);
  assert.equal(rec.avgR, 0.67);
  assert.equal(rec.expired, 1);
  assert.equal(rec.label, "CALCULATED");
  assert.equal(trackRecord([]).winRate, null);
});

test("tiers: a Friday approval is THIS WEEK on Saturday and EARLIER on Monday", () => {
  const fri = Date.UTC(2026, 10, 27, 15); // Fri Nov 27 2026, 10am ET
  const sat = Date.UTC(2026, 10, 28, 15);
  const mon = Date.UTC(2026, 10, 30, 14);
  assert.equal(tierOf(fri, fri + 3_600_000), "TODAY");
  assert.equal(tierOf(fri, sat), "THIS_WEEK");
  assert.equal(tierOf(fri, mon), "EARLIER");
  // late evening ET is still the same New York day
  const tueLate = Date.UTC(2026, 11, 2, 3); // Tue Dec 1, 10pm ET
  assert.equal(tierOf(tueLate, Date.UTC(2026, 11, 1, 15)), "TODAY");
});

test("tiers: grouping and the honest empty line", () => {
  const now = Date.UTC(2026, 11, 2, 17); // Wed
  const g = groupByTier([{ updatedAt: now - DAY }, { updatedAt: now - 10 * DAY }], now);
  assert.equal(g.TODAY.length, 0);
  assert.equal(emptyTodayLine(g), "no new calls today · 1 live this week");
});

test("watch rule: NEEDS_LEVEL and watch side never read as a trade", () => {
  assert.equal(presentAs({ side: "long", evaluation: { state: "NEEDS_LEVEL" } }), "WATCH");
  assert.equal(presentAs({ side: "watch" }), "WATCH");
  assert.equal(presentAs({ side: "long", evaluation: { state: "ARMED" } }), "TRADE");
});

test("ingest: channels, budget, feed parsing and picking", () => {
  const id = "UC" + "a".repeat(22);
  assert.deepEqual(parseChannelList(`${id}, junk, ${id}`), [id]);
  assert.deepEqual(parseChannelList(""), []);
  assert.equal(dailyBudget(undefined), 3);
  assert.equal(dailyBudget("50"), 10);
  assert.equal(dailyBudget("0"), 0);
  const now = Date.UTC(2026, 11, 2, 22);
  const xml = `<feed><entry><yt:videoId>abcdefghijk</yt:videoId><title>Market &amp; more</title><published>2026-12-02T14:00:00+00:00</published></entry>
<entry><yt:videoId>old_video_1</yt:videoId><title>old</title><published>2026-11-20T14:00:00+00:00</published></entry>
<entry><yt:videoId>bad</yt:videoId><title>x</title><published>2026-12-02T14:00:00+00:00</published></entry></feed>`;
  const vids = parseYouTubeFeed(xml, id);
  assert.equal(vids.length, 2);
  assert.equal(vids[0].title, "Market & more");
  assert.deepEqual(pickNewVideos(vids, new Set(), now, 3).map((v) => v.videoId), ["abcdefghijk"]);
  assert.deepEqual(pickNewVideos(vids, new Set(["abcdefghijk"]), now, 3), []);
  assert.equal(etDayKey(Date.UTC(2026, 11, 2, 3)), "2026-12-01");
});

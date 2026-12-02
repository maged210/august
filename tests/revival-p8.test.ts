// REVIVAL P8 — August's own idea drafts: the pure parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aiBudget, buildUniverse, summarizeBars, validateAiIdeas, buildAiIdeasPrompt, runAiIdeas } from "../lib/ai-ideas";

const sym = (s: string, last: number) => ({ sym: s, last, chg1d: 1, chg20d: 4, high20: last * 1.05, low20: last * 0.92 });
const ctx = { symbols: [sym("NVDA", 180), sym("AAPL", 230)], covered: ["TSLA"], max: 3 };
const idea = (o: Record<string, unknown>) => JSON.stringify({ ideas: [o] });

test("ai ideas: budget defaults to 3, caps at 10, 0 turns it off", () => {
  assert.equal(aiBudget(undefined), 3);
  assert.equal(aiBudget("junk"), 3);
  assert.equal(aiBudget("50"), 10);
  assert.equal(aiBudget("0"), 0);
});

test("ai ideas: a sound long becomes a draft with source august", () => {
  const { drafts, rejected } = validateAiIdeas(
    idea({ symbol: "nvda", side: "long", entry: 182, target: 196, stop: 175, risk: "medium", thesis: "Held its 20-day low and closed near the high." }),
    ctx,
  );
  assert.equal(rejected.length, 0);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].instrument, "NVDA");
  assert.equal(drafts[0].entry, "Above 182.00");
  assert.equal(drafts[0].status, "draft");
  assert.equal(drafts[0].source, "august");
});

test("ai ideas: turns down invented symbols, bad geometry, far entries, thin reward and covered names", () => {
  const t = "A plain sentence about the data given.";
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ symbol: "ZZZZ", side: "long", entry: 10, target: 12, stop: 9, risk: "low", thesis: t }, /not in the data/],
    [{ symbol: "AAPL", side: "short", entry: 228, target: 240, stop: 220, risk: "low", thesis: t }, /wrong order/],
    [{ symbol: "AAPL", side: "long", entry: 260, target: 280, stop: 250, risk: "low", thesis: t }, /too far/],
    [{ symbol: "AAPL", side: "long", entry: 231, target: 232, stop: 226, risk: "low", thesis: t }, /reward to risk/],
  ];
  for (const [o, why] of cases) {
    const { drafts, rejected } = validateAiIdeas(idea(o), ctx);
    assert.equal(drafts.length, 0);
    assert.match(rejected[0].why, why);
  }
  const covered = validateAiIdeas(idea({ symbol: "AAPL", side: "long", entry: 231, target: 245, stop: 226, risk: "low", thesis: t }), { ...ctx, covered: ["AAPL"] });
  assert.match(covered.rejected[0].why, /already covered/);
  assert.equal(validateAiIdeas("not json", ctx).drafts.length, 0);
});

test("ai ideas: universe is movers then core, plain tickers only; bars need 21 sessions", () => {
  const u = buildUniverse({ gainers: [{ sym: "abcd", price: 1, chgPct: 9 }, { sym: "BRK.B", price: 1, chgPct: 1 }], losers: [{ sym: "SPY", price: 1, chgPct: -1 }] });
  assert.equal(u[0], "ABCD");
  assert.ok(!u.includes("BRK.B"));
  assert.equal(u.filter((s) => s === "SPY").length, 1);
  const bars = Array.from({ length: 25 }, (_, i) => ({ t: i, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i }));
  const s = summarizeBars("X", bars)!;
  assert.equal(s.last, 124);
  assert.equal(summarizeBars("X", bars.slice(0, 10)), null);
  assert.match(buildAiIdeasPrompt({ symbols: [s], sectors: [], covered: [], max: 2 }), /at most 2 ideas/);
});

test("ai ideas: with no key or writes off it skips with a reason and calls nothing", async () => {
  const run = await runAiIdeas(Date.now());
  assert.equal(run.ran, false);
  assert.ok(run.reason && run.reason.length > 0);
  assert.equal(run.drafts.length, 0);
});

import { ingestChannels, STOCKED_UP_CHANNEL } from "../lib/ingest";
test("ingest: unset reads Stocked Up, 'off' reads nothing, a list wins", () => {
  assert.deepEqual(ingestChannels(undefined), [STOCKED_UP_CHANNEL]);
  assert.deepEqual(ingestChannels("  "), [STOCKED_UP_CHANNEL]);
  assert.deepEqual(ingestChannels("off"), []);
  const other = "UCaaaaaaaaaaaaaaaaaaaaaa";
  assert.deepEqual(ingestChannels(other), [other]);
});

import { chanceBeyond, normCdf } from "../lib/options-ideas";
test("options slips: chance of profit is a sane lognormal estimate, null without IV", () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 1e-3);
  const atMoney = chanceBeyond(100, 100, 0.3, 30, "C")!;
  assert.ok(atMoney > 0.45 && atMoney < 0.5);
  const farCall = chanceBeyond(100, 120, 0.3, 30, "C")!;
  assert.ok(farCall < 0.1);
  const putBelow = chanceBeyond(100, 95, 0.3, 30, "P")!;
  assert.ok(putBelow > 0.2 && putBelow < 0.4);
  assert.equal(chanceBeyond(100, 100, undefined, 30, "C"), null);
  assert.equal(chanceBeyond(null, 100, 0.3, 30, "C"), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import type { PublicIdea } from "../lib/ideas";
import { addSaved, cleanTicker, deckOf, FRESH_DAYS, isFresh, parseSaved, removeSaved, rewardRisk, ringShare, rrLabel, SAVED_MAX, setupCard } from "../lib/deck";
import type { Setup } from "../lib/setups";

const NOW = 10_000_000_000;
const DAY = 86_400_000;

function idea(over: Partial<PublicIdea> & { id: string }): PublicIdea {
  return {
    instrument: "NVDA",
    thesis: "t",
    entry: "above 178",
    target: "196",
    stop: "171",
    riskLevel: "medium",
    side: "long",
    createdAt: NOW - DAY,
    updatedAt: NOW - DAY,
    ...over,
  } as PublicIdea;
}

const near = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test("deck: long reward ÷ risk from stated levels", () => {
  near(rewardRisk({ side: "LONG", entry: { level: 100, dir: "above" }, target: 120, stop: 90 }), 2);
});

test("deck: short mirrors it", () => {
  near(rewardRisk({ side: "SHORT", entry: { level: 100, dir: "below" }, target: 85, stop: 105 }), 3);
});

test("deck: no figure when a level is missing or backwards, never a guess", () => {
  assert.equal(rewardRisk({ side: "LONG", entry: null, target: 120, stop: 90 }), null);
  assert.equal(rewardRisk({ side: "LONG", entry: { level: 100, dir: "above" }, target: 95, stop: 90 }), null);
  assert.equal(rewardRisk({ side: "LONG", entry: { level: 100, dir: "above" }, target: 120, stop: 101 }), null);
  assert.equal(rewardRisk({ side: "WATCH", entry: { level: 100, dir: "above" }, target: 120, stop: 90 }), null);
});

test("deck: ring share and label", () => {
  near(ringShare(1), 0.5);
  near(ringShare(3), 0.75);
  assert.equal(ringShare(null), 0);
  assert.equal(rrLabel(2.44), "2.4×");
  assert.equal(rrLabel(12.6), "13×");
});

test("deck: drops closed ideas and duplicates, full plans first, newest first", () => {
  const rows = [
    idea({ id: "a", createdAt: NOW - 9 }),
    idea({ id: "b", createdAt: NOW - 5, stop: undefined }),
    idea({ id: "c", createdAt: NOW - 7 }),
    idea({ id: "c", createdAt: NOW - 7 }),
    idea({ id: "d", createdAt: NOW - 1, outcome: { result: "TARGET_HIT" } as PublicIdea["outcome"] }),
  ];
  assert.deepEqual(
    deckOf(rows, [], NOW).map((c) => c.id),
    ["c", "a", "b"],
  );
});

test("deck: capped", () => {
  const rows = Array.from({ length: 30 }, (_, i) => idea({ id: `x${i}`, createdAt: NOW - i }));
  assert.equal(deckOf(rows, [], NOW, 5).length, 5);
});

test("deck: saved list parses only clean entries", () => {
  assert.deepEqual(parseSaved(null), []);
  assert.deepEqual(parseSaved("not json"), []);
  assert.equal(parseSaved(JSON.stringify([{ id: "a", sym: "NVDA", side: "LONG", at: 1 }, { id: 2 }])).length, 1);
});

test("deck: saved list adds newest first, no duplicates, capped, and removes", () => {
  let list = addSaved([], { id: "a", sym: "A", side: "LONG", at: 1 });
  list = addSaved(list, { id: "b", sym: "B", side: "SHORT", at: 2 });
  list = addSaved(list, { id: "a", sym: "A", side: "LONG", at: 3 });
  assert.deepEqual(
    list.map((s) => s.id),
    ["a", "b"],
  );
  assert.deepEqual(
    removeSaved(list, "a").map((s) => s.id),
    ["b"],
  );
  let big = list;
  for (let i = 0; i < 80; i++) big = addSaved(big, { id: `z${i}`, sym: "Z", side: "WATCH", at: i });
  assert.equal(big.length, SAVED_MAX);
});

test("deck: ticker search accepts tickers and rejects junk", () => {
  assert.equal(cleanTicker(" nvda "), "NVDA");
  assert.equal(cleanTicker("$brk.b"), "BRK.B");
  assert.equal(cleanTicker("not a ticker"), null);
  assert.equal(cleanTicker(""), null);
});

const setup = (over: Partial<Setup> = {}): Setup => ({
  id: "setup_AAPL_20261202",
  sym: "AAPL",
  side: "long",
  entry: 200,
  target: 215,
  stop: 192,
  last: 197,
  distPct: 1.52,
  asOf: NOW / 1000,
  ...over,
});

test("deck: old, stale and quote-suspect calls are not today's trades", () => {
  assert.equal(isFresh(idea({ id: "a" }), NOW), true);
  assert.equal(isFresh(idea({ id: "a", createdAt: NOW - (FRESH_DAYS + 1) * DAY }), NOW), false);
  assert.equal(isFresh(idea({ id: "a", evaluation: { state: "STALE" } as PublicIdea["evaluation"] }), NOW), false);
  assert.equal(isFresh(idea({ id: "a", evaluation: { state: "QUOTE_SUSPECT" } as PublicIdea["evaluation"] }), NOW), false);
  assert.equal(isFresh(idea({ id: "a", createdAt: 0 }), NOW), false);
});

test("deck: a screen setup becomes a full-plan card that links to the ticker", () => {
  const c = setupCard(setup());
  assert.equal(c.kind, "screen");
  assert.equal(c.glance.side, "LONG");
  assert.deepEqual(c.glance.entry, { level: 200, dir: "above" });
  near(c.rr, 15 / 8);
  assert.equal(c.href, "/t/AAPL");
  assert.match(c.glance.line, /1\.5% under its 20-day high/);
});

test("deck: stated full plans first, then screens, then partial calls; no ticker twice", () => {
  const rows = [idea({ id: "full", instrument: "NVDA" }), idea({ id: "part", instrument: "MSFT", stop: undefined })];
  const cards = deckOf(rows, [setup(), setup({ id: "setup_NVDA_x", sym: "NVDA" })], NOW);
  assert.deepEqual(
    cards.map((c) => c.id),
    ["full", "setup_AAPL_20261202", "part"],
  );
});

test("deck: an empty book still deals today's screen", () => {
  const old = idea({ id: "old", createdAt: NOW - 90 * DAY });
  assert.deepEqual(
    deckOf([old], [setup()], NOW).map((c) => c.id),
    ["setup_AAPL_20261202"],
  );
});

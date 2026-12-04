import { test } from "node:test";
import assert from "node:assert/strict";
import { chartGeo, fmtPct, fmtSigned, headlineFor, pctTo, planState, rangeOf } from "../lib/deck-live";

test("pctTo is signed from price to level", () => {
  assert.equal(pctTo(100, 110), 10);
  assert.equal(pctTo(100, 95), -5);
  assert.equal(pctTo(100, null), null);
  assert.equal(pctTo(0, 10), null);
});

test("planState for a long", () => {
  const g = { side: "LONG" as const, entry: { level: 100, dir: "above" as const }, target: 110, stop: 95 };
  assert.equal(planState(g, 111)?.kind, "target");
  assert.equal(planState(g, 94)?.kind, "stop");
  assert.equal(planState(g, 102)?.kind, "live");
  const w = planState(g, 98);
  assert.equal(w?.kind, "waiting");
  assert.match(w!.text, /2\.0% move up/);
});

test("planState for a short flips the sides", () => {
  const g = { side: "SHORT" as const, entry: { level: 50, dir: "below" as const }, target: 45, stop: 53 };
  assert.equal(planState(g, 44)?.kind, "target");
  assert.equal(planState(g, 54)?.kind, "stop");
  assert.equal(planState(g, 49)?.kind, "live");
  assert.match(planState(g, 51)!.text, /move down/);
});

test("planState: watch, no entry, bad price", () => {
  assert.equal(planState({ side: "WATCH", entry: null, target: null, stop: null }, 10)?.kind, "watch");
  assert.equal(planState({ side: "LONG", entry: null, target: 110, stop: 90 }, 100)?.kind, "live");
  assert.equal(planState({ side: "LONG", entry: null, target: 110, stop: 90 }, NaN), null);
});

test("rangeOf places price inside the month", () => {
  const r = rangeOf([10, 12, 14], 13)!;
  assert.equal(r.lo, 10);
  assert.equal(r.hi, 14);
  assert.equal(r.at, 0.75);
  assert.equal(rangeOf([10], 10), null);
});

test("chartGeo keeps near levels, drops far ones, ends on price", () => {
  const g = chartGeo([100, 101, 102, 101], 103, { entry: 102, target: 106, stop: 400 }, 200, 80)!;
  assert.deepEqual(g.levels.map((l) => l.key), ["entry", "target"]);
  const last = g.line.split(" ").at(-1)!;
  assert.equal(last.split(",")[0], "200");
  for (const l of g.levels) assert.ok(l.y >= 0 && l.y <= 80);
  assert.equal(chartGeo([], NaN, { entry: null, target: null, stop: null }, 10, 10), null);
});

test("formatting", () => {
  assert.equal(fmtPct(4.234), "4.2%");
  assert.equal(fmtPct(0.345), "0.34%");
  assert.equal(fmtPct(12.4), "12%");
  assert.equal(fmtSigned(-2.1), "−2.1%");
  assert.equal(fmtSigned(3), "+3.0%");
});

test("headlineFor picks the newest row naming the ticker", () => {
  const rows = [
    { tickers: ["BAC"], publishedAt: 1, title: "a" },
    { tickers: ["NVDA"], publishedAt: 5, title: "b" },
    { tickers: ["BAC", "JPM"], publishedAt: 3, title: "c" },
  ];
  assert.equal(headlineFor(rows, "BAC")?.title, "c");
  assert.equal(headlineFor(rows, "TSLA"), null);
});

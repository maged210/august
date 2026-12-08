import { test } from "node:test";
import assert from "node:assert/strict";
import type { DailyBar } from "../lib/markets";
import { pullbackOf, screenSetups, setupOf, SETUPS_MAX, SETUP_UNIVERSE } from "../lib/setups";
import { deckOf, DECK_MAX, setupCard } from "../lib/deck";
import { needsRefresh, refreshGapMs, refreshLine } from "../lib/auto-refresh";
import { etToMs } from "../lib/brief";

const T0 = Date.UTC(2026, 8, 1, 20) / 1000;
const MIN = 60_000;

/** rises 1 a day for `up` bars, then falls `drop` a day for `down` bars */
function upThenDip(up: number, down: number, drop: number): DailyBar[] {
  const out: DailyBar[] = [];
  let c = 100;
  for (let i = 0; i < up + down; i++) {
    c += i < up ? 1 : -drop;
    out.push({ t: T0 + i * 86400, o: c, h: c + 0.5, l: c - 0.5, c });
  }
  return out;
}
const mirror = (b: DailyBar[]): DailyBar[] => b.map((x) => ({ t: x.t, o: 400 - x.o, h: 400 - x.l, l: 400 - x.h, c: 400 - x.c }));

test("P23 refresh: every 5 minutes while the market is open, 15 in the run-up, hourly otherwise", () => {
  // Tue Dec 8 2026
  assert.equal(refreshGapMs(etToMs(2026, 12, 8, 10 * 60)), 5 * MIN);
  assert.equal(refreshGapMs(etToMs(2026, 12, 8, 9 * 60 + 26)), 5 * MIN);
  assert.equal(refreshGapMs(etToMs(2026, 12, 8, 7 * 60 + 30)), 15 * MIN);
  assert.equal(refreshGapMs(etToMs(2026, 12, 8, 21 * 60)), 60 * MIN);
  // Sat Dec 12 and Christmas
  assert.equal(refreshGapMs(etToMs(2026, 12, 12, 11 * 60)), 60 * MIN);
  assert.equal(refreshGapMs(etToMs(2026, 12, 25, 11 * 60)), 60 * MIN);
});

test("P23 refresh: re-reads after the gap, on a new New York day and across the opening bell", () => {
  const ten = etToMs(2026, 12, 8, 10 * 60);
  assert.equal(needsRefresh(null, ten), true);
  assert.equal(needsRefresh(ten - 2 * MIN, ten), false);
  assert.equal(needsRefresh(ten - 6 * MIN, ten), true);
  // last night 11:50 pm → 12:05 am is a new day even inside an hour
  assert.equal(needsRefresh(etToMs(2026, 12, 7, 23 * 60 + 50), etToMs(2026, 12, 8, 5)), true);
  // 9:20 read, 9:31 now: the bell rang
  assert.equal(needsRefresh(etToMs(2026, 12, 8, 9 * 60 + 20), etToMs(2026, 12, 8, 9 * 60 + 31)), true);
  // Saturday afternoon, read 20 minutes ago: still fine
  assert.equal(needsRefresh(etToMs(2026, 12, 12, 14 * 60), etToMs(2026, 12, 12, 14 * 60 + 20)), false);
});

test("P23 refresh: the line says when and how often", () => {
  const ten = etToMs(2026, 12, 8, 10 * 60);
  assert.equal(refreshLine(ten, ten), "Updated 10:00 AM New York time. Refreshes by itself every 5 minutes while the market is open.");
  assert.match(refreshLine(ten, etToMs(2026, 12, 8, 20 * 60)), /every hour\.$/);
});

test("P23 setups: a dip back to a rising 20-day average is a pullback long", () => {
  const b = upThenDip(56, 4, 2);
  assert.equal(setupOf("AAPL", b), null);
  const p = pullbackOf("aapl", b);
  assert.ok(p, "expected a pullback");
  assert.equal(p.kind, "pullback");
  assert.equal(p.side, "long");
  assert.equal(p.sym, "AAPL");
  assert.equal(p.entry, b[b.length - 1].h);
  assert.equal(p.target, Math.max(...b.slice(-21, -1).map((x) => x.h)));
  assert.ok(p.stop < p.entry && p.target > p.entry);
  assert.ok((p.target - p.entry) / (p.entry - p.stop) >= 1.5);
});

test("P23 setups: the mirror in a downtrend is a pullback short; flat or far away is nothing", () => {
  const p = pullbackOf("X", mirror(upThenDip(56, 4, 2)));
  assert.ok(p);
  assert.equal(p.side, "short");
  assert.ok(p.stop > p.entry && p.target < p.entry);
  // still riding the high (no dip) is the edge rule's, not a pullback
  assert.equal(pullbackOf("X", upThenDip(62, 0, 0)), null);
  // too few bars
  assert.equal(pullbackOf("X", upThenDip(30, 4, 2.2)), null);
});

test("P23 setups: edge setups come first, then pullbacks, one card per symbol, at most 15", () => {
  const edge = upThenDip(62, 0, 0);
  const last = edge[edge.length - 1];
  edge[edge.length - 1] = { ...last, c: last.c - 1.2, h: last.c - 1, l: last.c - 1.6 };
  assert.ok(setupOf("E", edge), "fixture should be an edge setup");
  const rows = screenSetups([
    { sym: "P1", bars: upThenDip(56, 4, 2) },
    { sym: "E", bars: edge },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.sym, r.kind ?? "edge"]),
    [
      ["E", "edge"],
      ["P1", "pullback"],
    ],
  );
  const many = Array.from({ length: 30 }, (_, i) => ({ sym: `S${i}`, bars: upThenDip(56, 4, 2) }));
  assert.equal(screenSetups(many).length, SETUPS_MAX);
  assert.equal(SETUPS_MAX, 15);
  assert.ok(SETUP_UNIVERSE.length >= 100, "a wide enough universe to fill the deck");
  assert.equal(new Set(SETUP_UNIVERSE).size, SETUP_UNIVERSE.length, "no duplicate symbols");
  assert.ok(SETUP_UNIVERSE.every((s) => /^[A-Z]{1,5}$/.test(s)), "plain tickers only");
});

test("P23 deck: up to 15 cards, and a pullback card says so in plain words", () => {
  assert.equal(DECK_MAX, 15);
  const setups = Array.from({ length: 20 }, (_, i) => pullbackOf(`S${i}`, upThenDip(56, 4, 2))!);
  assert.equal(deckOf([], setups).length, 15);
  assert.match(setupCard(setups[0]).glance.line, /^Uptrend, pulled back to its 20-day average\. Acts on a move above /);
});

// REVIVAL P19 — the three hooks: Watchlist Radar, Call It, Time Machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { composeRadarPush, normalDay, radarSignals, sessionOf, whenLabel, type RadarInput } from "../lib/radar";
import { crowdSplit, gradeCall, isSettled, nextScore, parseCardId, parseLocal, reactionMove, resultLine, EMPTY_SCORE } from "../lib/callit";
import { firstCloseOnOrAfter, fmtMoney, growthOf, normalizeTmSymbol, presetDates, validTmDate } from "../lib/timemachine";

// Friday Dec 4 2026, 10:00 New York (EST, UTC-5)
const NOW = Date.parse("2026-12-04T15:00:00Z");
const flat = (n: number, v = 100) => Array.from({ length: n }, (_, i) => v + (i % 2 ? 0.5 : -0.5));

const base = (over: Partial<RadarInput> = {}): RadarInput => ({
  symbol: "NVDA",
  now: NOW,
  price: 100,
  chgPct: 0.2,
  closes: flat(22),
  earningsAt: null,
  earningsEstimated: false,
  move: null,
  unusual: [],
  ...over,
});

test("radar: quiet ticker has no signals", () => {
  assert.deepEqual(radarSignals(base()), []);
});

test("radar: earnings within 4 days, with session and priced-in move", () => {
  const at = Date.parse("2026-12-07T21:05:00Z"); // Mon 4:05pm ET
  const s = radarSignals(base({ earningsAt: at, move: { expiry: "2026-12-11", strike: 100, straddle: 6, movePct: 6.1, low: 94, high: 106 } }));
  assert.equal(s.length, 1);
  assert.equal(s[0].kind, "earnings");
  assert.match(s[0].body, /reports Monday after the close/);
  assert.match(s[0].body, /about 6\.1% either way/);
  // too far out: nothing
  assert.deepEqual(radarSignals(base({ earningsAt: Date.parse("2026-12-15T21:05:00Z") })), []);
});

test("radar: whenLabel and sessionOf read New York time", () => {
  assert.equal(whenLabel(Date.parse("2026-12-04T21:00:00Z"), NOW), "today");
  assert.equal(whenLabel(Date.parse("2026-12-05T13:00:00Z"), NOW), "tomorrow");
  assert.equal(sessionOf(Date.parse("2026-12-07T12:30:00Z")), "before the open");
  assert.equal(sessionOf(Date.parse("2026-12-07T21:05:00Z")), "after the close");
  assert.equal(sessionOf(Date.parse("2026-12-07T05:00:00Z")), null); // midnight ET = date only
});

test("radar: a big move needs 2.5x a normal day and at least 3%", () => {
  const s = radarSignals(base({ chgPct: -4.2 }));
  assert.equal(s[0].kind, "move");
  assert.match(s[0].body, /down 4\.2% today/);
  assert.deepEqual(radarSignals(base({ chgPct: 2.5 })), []);
});

test("radar: one wild day doesn't make every move look normal", () => {
  // quiet 1% days with one 30% spike: the typical day is still about 1%
  const c = [100, 101, 100, 101, 100, 130, 131.3, 130, 131.3, 130, 131.3];
  assert.ok(normalDay(c)! < 1.1);
  const s = radarSignals(base({ chgPct: -7.8, price: 120, closes: [...c, 120] }));
  assert.ok(s.some((x) => x.kind === "move"));
});

test("radar: new 1-month high and low", () => {
  assert.equal(radarSignals(base({ price: 103 }))[0].kind, "high");
  assert.equal(radarSignals(base({ price: 97 }))[0].kind, "low");
  // too few closes: no range signal
  assert.deepEqual(radarSignals(base({ price: 103, closes: flat(10) })), []);
});

test("radar: unusual options and one push per ticker, most important first", () => {
  const unusual = [
    { symbol: "NVDA", right: "C" as const, strike: 150, expiry: "2026-12-18", dte: 14, volume: 12000, oi: 3000, volOi: 4, price: 2.1, premium: 2_520_000, moneyness: "OTM", why: "" },
  ];
  const s = radarSignals(base({ unusual: unusual as never, chgPct: 5 }));
  assert.deepEqual(s.map((x) => x.kind), ["options", "move"]);
  assert.match(s[0].body, /\$150 calls for 2026-12-18: 12,000 contracts traded, about \$2\.5M\. That's 4\.0× the open interest\./);
  // 0DTE and low-ratio contracts don't count
  const noisy = [{ ...unusual[0], dte: 0 }, { ...unusual[0], volOi: 1.2 }];
  assert.deepEqual(radarSignals(base({ unusual: noisy as never })), []);
  const p = composeRadarPush("NVDA", s)!;
  assert.equal(p.title, "NVDA: unusual calls");
  assert.match(p.body, /Also: up 5\.0% today\. Delayed data\.$/);
  assert.equal(p.url, "/t/NVDA");
  assert.equal(composeRadarPush("NVDA", []), null);
});

// ── Call It ──────────────────────────────────────────────────────────────────
const bar = (day: string, c: number) => ({ t: Date.parse(`${day}T14:30:00Z`) / 1000, o: c, h: c, l: c, c });
const BARS = [bar("2026-12-02", 100), bar("2026-12-03", 102), bar("2026-12-04", 110), bar("2026-12-07", 99)];

test("call it: reaction move by session, only once final", () => {
  const after = Date.parse("2026-12-08T15:00:00Z");
  assert.deepEqual(reactionMove(BARS, "2026-12-03", "after the close", after), { fromDay: "2026-12-03", toDay: "2026-12-04", pct: 7.84 });
  assert.deepEqual(reactionMove(BARS, "2026-12-04", "before the open", after), { fromDay: "2026-12-03", toDay: "2026-12-04", pct: 7.84 });
  assert.deepEqual(reactionMove(BARS, "2026-12-04", null, after), { fromDay: "2026-12-03", toDay: "2026-12-07", pct: -2.94 });
  // Dec 4 close isn't final at 10am Dec 4
  assert.equal(reactionMove(BARS, "2026-12-03", "after the close", NOW), null);
  assert.equal(isSettled("2026-12-04", Date.parse("2026-12-04T21:30:00Z")), true);
});

test("call it: grading, streaks and words", () => {
  assert.equal(gradeCall("bigger", 6, 7.84), true);
  assert.equal(gradeCall("smaller", 6, -7.84), false);
  assert.equal(gradeCall("smaller", 6, 6), true);
  let s = nextScore(EMPTY_SCORE, true);
  s = nextScore(s, true);
  assert.deepEqual(s, { streak: 2, best: 2, right: 2, total: 2 });
  assert.deepEqual(nextScore(s, false), { streak: 0, best: 2, right: 2, total: 3 });
  assert.equal(
    resultLine("NVDA", "bigger", 6.1, -7.8, true),
    "NVDA closed down 7.8% after its report, more than the 6.1% priced in. You said bigger: you called it.",
  );
  assert.deepEqual(crowdSplit({ bigger: 2, smaller: 1 }), { bigger: 67, smaller: 33 });
  assert.equal(crowdSplit({ bigger: 0, smaller: 0 }), null);
  assert.deepEqual(parseCardId("AVGO:2026-12-10"), { symbol: "AVGO", reportDay: "2026-12-10" });
  assert.equal(parseCardId("avgo:12-10"), null);
});

test("call it: device store survives junk", () => {
  assert.deepEqual(parseLocal("not json"), { picks: {}, score: EMPTY_SCORE });
  const ok = parseLocal(
    JSON.stringify({
      score: { streak: 1, best: 1, right: 1, total: 1 },
      picks: { "AVGO:2026-12-10": { pick: "bigger", symbol: "AVGO", reportDay: "2026-12-10", session: null, movePct: 7, at: 1 }, bad: { pick: "x" } },
    }),
  );
  assert.deepEqual(Object.keys(ok.picks), ["AVGO:2026-12-10"]);
  assert.equal(ok.score.streak, 1);
});

// ── Time Machine ────────────────────────────────────────────────────────────
test("time machine: symbols, dates and presets", () => {
  assert.deepEqual(normalizeTmSymbol("nvda"), { display: "NVDA", yahoo: "NVDA" });
  assert.deepEqual(normalizeTmSymbol("btc"), { display: "BTC", yahoo: "BTC-USD" });
  assert.deepEqual(normalizeTmSymbol("BRK.B"), { display: "BRK.B", yahoo: "BRK-B" });
  assert.equal(normalizeTmSymbol("http://x"), null);
  assert.equal(validTmDate("2020-03-23", NOW), "2020-03-23");
  assert.equal(validTmDate("2020-02-30", NOW), null);
  assert.equal(validTmDate("2026-12-04", NOW), null); // today: no "then" yet
  assert.equal(validTmDate("1970-01-01", NOW), null);
  const p = presetDates(NOW);
  assert.equal(p.find((x) => x.id === "1y")?.date, "2025-12-04");
  assert.equal(p.find((x) => x.id === "covid")?.date, "2020-03-23");
});

test("time machine: growth and the first close on or after a day", () => {
  assert.deepEqual(growthOf(10, 25), { value: 2500, pct: 150, multiple: 2.5 });
  assert.equal(growthOf(0, 25), null);
  const pts = [{ t: Date.parse("2020-03-20T14:30:00Z") / 1000, c: 5 }, { t: Date.parse("2020-03-23T14:30:00Z") / 1000, c: 4 }];
  assert.equal(firstCloseOnOrAfter(pts, "2020-03-21")?.c, 4);
  assert.equal(firstCloseOnOrAfter(pts, "2020-03-24"), null);
  assert.equal(fmtMoney(1234.5), "$1,235");
  assert.equal(fmtMoney(2_345_678), "$2.35M");
});

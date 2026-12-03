import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addWatch,
  briefHeadline,
  etParts,
  etToMs,
  marketClock,
  moodLabel,
  moodScore,
  parseVisits,
  parseWatch,
  parseWeekEcon,
  removeWatch,
  rollVisits,
  sinceVisit,
  sma,
  span,
  VISIT_GAP_MS,
  WATCH_MAX,
} from "../lib/brief";

// Thu 3 Dec 2026, EST (UTC-5)
const et = (d: string, hm: string) => Date.parse(`${d}T${hm}:00-05:00`);

test("brief: ET wall clock round-trips, winter and summer", () => {
  const w = etToMs(2026, 12, 3, 9 * 60 + 30);
  assert.equal(w, et("2026-12-03", "09:30"));
  assert.equal(etParts(w).h, 9);
  const s = etToMs(2027, 7, 1, 9 * 60 + 30);
  assert.equal(s, Date.parse("2027-07-01T09:30:00-04:00"));
});

test("brief: clock open mid-session counts down to the close", () => {
  const c = marketClock(et("2026-12-03", "13:55"));
  assert.equal(c.open, true);
  assert.equal(c.label, "Market open");
  assert.equal(c.next, "Closes in 2h 5m");
});

test("brief: clock before the open counts down to 9:30 the same day", () => {
  const c = marketClock(et("2026-12-03", "07:00"));
  assert.equal(c.open, false);
  assert.equal(c.next, "Opens in 2h 30m");
});

test("brief: clock after Friday's close names Monday", () => {
  const c = marketClock(et("2026-12-04", "17:00"));
  assert.equal(c.open, false);
  assert.equal(c.next, "Opens Mon 9:30 am");
  assert.equal(c.nextAt, et("2026-12-07", "09:30"));
});

test("brief: clock knows Christmas and the Christmas Eve early close", () => {
  const eve = marketClock(et("2026-12-24", "12:00"));
  assert.equal(eve.open, true);
  assert.equal(eve.next, "Closes in 1h 0m");
  assert.equal(eve.note, "Early close at 1 pm today");
  const xmas = marketClock(et("2026-12-25", "11:00"));
  assert.equal(xmas.open, false);
  assert.equal(xmas.label, "Closed for the holiday");
  assert.equal(xmas.nextAt, et("2026-12-28", "09:30"));
  assert.equal(marketClock(et("2026-12-24", "13:30")).open, false);
});

test("brief: span reads in plain units", () => {
  assert.equal(span(30_000), "under a minute");
  assert.equal(span(45 * 60_000), "45m");
  assert.equal(span(26 * 3_600_000), "1d 2h");
});

test("brief: mood bands", () => {
  assert.equal(moodLabel(10).label, "Extreme fear");
  assert.equal(moodLabel(30).label, "Fear");
  assert.equal(moodLabel(50).label, "Neutral");
  assert.equal(moodLabel(70).label, "Greed");
  assert.equal(moodLabel(90).label, "Extreme greed");
});

test("brief: mood is the average of the documented sub-scores", () => {
  const m = moodScore({ vix: 12, stocksUp: 18, stocksTotal: 36, sectorsUp: 11, sectorsTotal: 11, spy: 100, spy50: 100 })!;
  assert.deepEqual(
    m.parts.map((p) => p.score),
    [100, 50, 100, 50],
  );
  assert.equal(m.score, 75);
  assert.equal(m.label, "Greed");
  const fear = moodScore({ vix: 40, stocksUp: 0, stocksTotal: 36, sectorsUp: 0, sectorsTotal: 11, spy: 90, spy50: 100 })!;
  assert.equal(fear.score, 0);
  assert.equal(fear.label, "Extreme fear");
});

test("brief: mood needs two inputs, skips missing ones", () => {
  assert.equal(moodScore({ vix: 20, stocksUp: 0, stocksTotal: 0, sectorsUp: 0, sectorsTotal: 0, spy: null, spy50: null }), null);
  const m = moodScore({ vix: null, stocksUp: 9, stocksTotal: 36, sectorsUp: 0, sectorsTotal: 0, spy: 105, spy50: 100 })!;
  assert.equal(m.parts.length, 2);
  assert.equal(m.score, Math.round((25 + 100) / 2));
});

test("brief: 50-day average", () => {
  assert.equal(sma([1, 2, 3], 50), null);
  assert.equal(sma(Array.from({ length: 60 }, (_, i) => i + 1), 50), 35.5);
});

test("brief: the day in one sentence", () => {
  const s = briefHeadline(
    { symbol: "SPY", name: "S&P 500", chgPct: 0.62 },
    [
      { symbol: "NVDA", name: "NVIDIA", chgPct: 3.1 },
      { symbol: "XOM", name: "Exxon", chgPct: -1.2 },
      { symbol: "AAPL", name: "Apple", chgPct: 0.4 },
    ],
    [
      { symbol: "XLK", name: "Tech", chgPct: 1.8 },
      { symbol: "XLE", name: "Energy", chgPct: -0.9 },
    ],
    true,
  );
  assert.equal(
    s,
    "Stocks are higher: the S&P 500 is +0.6% and 2 of 3 big names are up. Tech leads (+1.8%), Energy lags (−0.9%). Biggest big-name moves: NVDA +3.1%, XOM −1.2%.",
  );
  assert.equal(briefHeadline({ symbol: "SPY", name: "S&P 500", chgPct: 0.04 }, [], [], false), "Stocks closed about flat: the S&P 500 barely moved (+0.04%).");
  assert.equal(briefHeadline(null, [], [], true), "Market data is loading.");
});

test("brief: weekly calendar keeps US high and medium events, in order", () => {
  const w = parseWeekEcon([
    { title: "Non-Farm Employment Change", country: "USD", date: "2026-12-04T08:30:00-05:00", impact: "High", forecast: "150K", previous: "119K" },
    { title: "ISM Services PMI", country: "USD", date: "2026-12-03T10:00:00-05:00", impact: "Medium", forecast: "", previous: "52.4" },
    { title: "Bank Holiday", country: "USD", date: "2026-12-03T00:00:00-05:00", impact: "Holiday" },
    { title: "ECB Rate", country: "EUR", date: "2026-12-03T08:15:00-05:00", impact: "High" },
    { title: "", country: "USD", date: "2026-12-03T08:15:00-05:00", impact: "High" },
    null,
  ]);
  assert.deepEqual(
    w.map((e) => [e.title, e.impact, e.forecast]),
    [
      ["ISM Services PMI", "medium", null],
      ["Non-Farm Employment Change", "high", "150K"],
    ],
  );
  assert.equal(parseWeekEcon({ nope: 1 }).length, 0);
  assert.equal(parseWeekEcon([{ title: "x", country: "USD", date: "2026-12-04T08:30:00-05:00", impact: "Medium" }], false).length, 0);
});

test("brief: watchlist parse, add, remove", () => {
  assert.deepEqual(parseWatch('["nvda","NVDA","btc-usd","^VIX","bad ticker",3]'), ["NVDA", "BTC-USD", "^VIX"]);
  assert.deepEqual(parseWatch("not json"), []);
  assert.deepEqual(addWatch(["SPY"], "aapl"), ["AAPL", "SPY"]);
  assert.deepEqual(addWatch(["SPY"], "SPY"), ["SPY"]);
  assert.equal(addWatch(Array.from({ length: WATCH_MAX }, (_, i) => `T${i}`), "NEW").length, WATCH_MAX);
  assert.deepEqual(removeWatch(["A", "B"], "A"), ["B"]);
});

test("brief: since your last visit compares against the previous visit", () => {
  const t0 = 1_000_000_000_000;
  let v = parseVisits(null);
  v = rollVisits(v, t0, { NVDA: 100 });
  assert.equal(sinceVisit(v, "NVDA", 105), null, "first visit has nothing to compare");
  v = rollVisits(v, t0 + 10 * 60_000, { NVDA: 101 });
  assert.equal(sinceVisit(v, "NVDA", 101), null, "a reload is the same visit");
  v = rollVisits(v, t0 + 10 * 60_000 + VISIT_GAP_MS, { NVDA: 110 });
  assert.equal(sinceVisit(v, "NVDA", 110), 8.91, "compared with the last price of the previous visit (101)");
  v = rollVisits(v, t0 + 15 * 60_000 + VISIT_GAP_MS, { NVDA: 112 });
  assert.equal(sinceVisit(v, "NVDA", 112), 10.89, "base holds within the visit");
  assert.deepEqual(parseVisits(JSON.stringify(v)), v);
  assert.deepEqual(parseVisits('{"base":{"at":"x"}}'), { base: null, last: null });
});

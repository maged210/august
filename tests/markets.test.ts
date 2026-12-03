import { test } from "node:test";
import assert from "node:assert/strict";
import { squarify } from "../lib/treemap";
import { magnetsFor, thinRows, chainExpiries } from "../lib/magnets";
import { expectedMove, normalDayPct, etDay } from "../lib/earnings";
import { markPaper, readPaper, type PaperTrade } from "../lib/paper";
import { parseBoardQuotes, nextEarnings } from "../lib/market-board";
import type { OptionChain, OptionQuote } from "../lib/options-ideas";

const q = (right: "C" | "P", strike: number, bid: number | null, ask: number | null, oi = 0, expiry = "2026-12-18"): OptionQuote => ({
  right,
  strike,
  expiry,
  bid,
  ask,
  oi,
});
const chainOf = (quotes: OptionQuote[], underlying = 100): OptionChain => ({ symbol: "TST", underlying, quotes, stamp: null, fetchedAt: 0 });

test("treemap: areas match the weights and every box sits inside the frame", () => {
  const items = [6, 6, 4, 3, 2, 2, 1].map((w, i) => ({ weight: w, item: i }));
  const out = squarify(items, { x: 0, y: 0, w: 600, h: 400 });
  assert.equal(out.length, 7);
  const total = out.reduce((s, r) => s + r.w * r.h, 0);
  assert.ok(Math.abs(total - 240000) < 1e-6);
  for (const r of out) {
    assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 600 + 1e-6 && r.y + r.h <= 400 + 1e-6);
    assert.ok(Math.abs(r.w * r.h - (240000 * [6, 6, 4, 3, 2, 2, 1][r.item]) / 24) < 1e-6);
  }
  assert.deepEqual(squarify([{ weight: 0, item: 1 }], { x: 0, y: 0, w: 10, h: 10 }), []);
});

test("magnets: walls on the right side of the price, max pain minimises payout, put/call ratio", () => {
  const c = chainOf([
    q("C", 95, 6, 6.2, 100),
    q("C", 100, 2, 2.2, 500),
    q("C", 105, 0.5, 0.6, 2000),
    q("C", 110, 0.1, 0.2, 800),
    q("P", 90, 0.1, 0.2, 1500),
    q("P", 95, 0.5, 0.6, 900),
    q("P", 100, 2, 2.2, 400),
    q("P", 105, 6, 6.2, 50),
  ]);
  const m = magnetsFor(c, "2026-12-18", 0.5);
  assert.equal(m.callWall, 105);
  assert.equal(m.putWall, 90);
  assert.equal(m.totalCallOI, 3400);
  assert.equal(m.totalPutOI, 2850);
  assert.equal(m.putCall, 0.84);
  // brute force the payout at each strike
  const pay = (s: number) => m.rows.reduce((a, r) => a + r.callOI * Math.max(0, s - r.strike) + r.putOI * Math.max(0, r.strike - s), 0);
  const best = Math.min(...m.rows.map((r) => pay(r.strike)));
  assert.equal(pay(m.maxPain as number), best);
  assert.deepEqual(chainExpiries(c), ["2026-12-18"]);
  // a far-off strike outside the shown window can't be a wall
  const far = magnetsFor(c, "2026-12-18", 0.08);
  assert.equal(far.putWall, 95);
  const many = { ...m, rows: Array.from({ length: 60 }, (_, i) => ({ strike: 70 + i, callOI: i, putOI: 60 - i })) };
  const thin = thinRows({ ...many, maxPain: 70, callWall: 129, putWall: 100 }, 20);
  assert.equal(thin.length, 20);
  assert.ok(thin.some((r) => r.strike === 70) && thin.some((r) => r.strike === 129) && thin.some((r) => r.strike === 100));
});

test("earnings: expected move is the at-the-money straddle at mid in the first expiry on or after the report", () => {
  const c = chainOf([
    q("C", 100, 1, 1.2, 0, "2026-12-11"),
    q("P", 100, 1, 1.2, 0, "2026-12-11"),
    q("C", 100, 4, 4.4, 0, "2026-12-18"),
    q("P", 100, 3.6, 4, 0, "2026-12-18"),
    q("C", 105, 2, 2.2, 0, "2026-12-18"),
  ]);
  const m = expectedMove(c, "2026-12-15");
  assert.ok(m);
  assert.equal(m!.expiry, "2026-12-18");
  assert.equal(m!.strike, 100);
  assert.equal(m!.straddle, 8);
  assert.equal(m!.movePct, 8);
  assert.equal(m!.low, 92);
  assert.equal(m!.high, 108);
  assert.equal(expectedMove(c, "2027-01-30"), null);
  assert.equal(normalDayPct([100, 102, 100, 102, 100]), 1.98);
  assert.equal(normalDayPct([1, 2]), null);
  assert.equal(etDay(Date.UTC(2026, 11, 3, 3, 0)), "2026-12-02");
});

test("paper trades: marked at mid, settled at intrinsic after expiry, bad storage dropped", () => {
  const t: PaperTrade = {
    id: "x",
    symbol: "TST",
    name: "Call debit spread",
    legsText: "Buy 100 C · Sell 105 C",
    expiry: "2026-12-18",
    legs: [
      { right: "C", strike: 100, qty: 1 },
      { right: "C", strike: 105, qty: -1 },
    ],
    net: 2,
    savedAt: 0,
    priceThen: 100,
  };
  const c = chainOf([q("C", 100, 4, 4.2), q("C", 105, 1, 1.2)], 103);
  const m = markPaper(t, c, "2026-12-03");
  assert.ok(m.ok);
  if (m.ok) {
    assert.equal(m.value, 3);
    assert.equal(m.pnl, 100);
    assert.equal(m.pnlPct, 50);
    assert.equal(m.expired, false);
  }
  const done = markPaper(t, chainOf([], 107), "2026-12-19");
  assert.ok(done.ok && done.value === 5 && done.pnl === 300 && done.expired);
  const gone = markPaper(t, chainOf([q("C", 100, 4, 4.2)], 103), "2026-12-03");
  assert.equal(gone.ok, false);
  assert.deepEqual(readPaper("not json"), []);
  assert.equal(readPaper(JSON.stringify([t, { id: 1 }, { ...t, symbol: "bad sym" }])).length, 1);
});

test("board: Yahoo's quote answer parsed in the order asked; earnings date is the next one, not a past one", () => {
  const now = Date.UTC(2026, 11, 3);
  const body = {
    quoteResponse: {
      result: [
        { symbol: "MSFT", shortName: "Microsoft", regularMarketPrice: 480, regularMarketChangePercent: -1.234, marketCap: 3.6e12, earningsTimestamp: now / 1000 - 40 * 86400, earningsTimestampStart: now / 1000 + 50 * 86400, isEarningsDateEstimate: true },
        { symbol: "AAPL", shortName: "Apple", regularMarketPrice: 230, regularMarketChangePercent: 0.5, marketCap: 3.5e12, earningsTimestamp: now / 1000 + 5 * 86400 },
        { symbol: "BAD", regularMarketPrice: 0, regularMarketChangePercent: 1 },
      ],
    },
  };
  const rows = parseBoardQuotes(body, ["AAPL", "MSFT", "BAD", "NONE"], now);
  assert.ok(rows);
  assert.deepEqual(rows!.map((r) => r.symbol), ["AAPL", "MSFT"]);
  assert.equal(rows![1].chgPct, -1.23);
  assert.equal(rows![0].earningsAt, now + 5 * 86400_000);
  assert.equal(rows![1].earningsAt, now + 50 * 86400_000);
  assert.equal(rows![1].earningsEstimated, true);
  assert.equal(parseBoardQuotes({}, ["AAPL"], now), null);
  assert.equal(nextEarnings({}, now), null);
});

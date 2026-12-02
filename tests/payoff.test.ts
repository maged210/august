import { test } from "node:test";
import assert from "node:assert/strict";
import { chanceOfProfit, chartRange, payoffPath, payoffStats, valueAt, verticalPosition, type Position } from "../lib/payoff";
import { findStrategies, bigMoveTarget, defaultTarget, expiriesOf, defaultExpiry, slimChain } from "../lib/strategy-finder";
import { chainTotals, flowSummary, type SymbolActivity } from "../lib/unusual-options";
import { buildVertical, type OptionChain, type OptionQuote } from "../lib/options-ideas";

test("payoff: a call debit spread loses the debit below, wins width − debit above", () => {
  const pos = verticalPosition({ long: { right: "C", strike: 100 }, short: { right: "C", strike: 110 }, debit: 4 });
  assert.equal(valueAt(pos, 90), -400);
  assert.equal(valueAt(pos, 104), 0);
  assert.equal(valueAt(pos, 120), 600);
  const st = payoffStats(pos);
  assert.deepEqual(st, { maxGain: 600, maxLoss: 400, breakevens: [104] });
});

test("payoff: a long call has no ceiling; a long put's breakeven is under the strike", () => {
  const call: Position = { legs: [{ right: "C", strike: 50, qty: 1 }], net: 2 };
  assert.deepEqual(payoffStats(call), { maxGain: null, maxLoss: 200, breakevens: [52] });
  const put: Position = { legs: [{ right: "P", strike: 50, qty: 1 }], net: 3 };
  const st = payoffStats(put);
  assert.equal(st.maxGain, 4700);
  assert.deepEqual(st.breakevens, [47]);
});

test("payoff: an iron condor has two breakevens and a credit as its best case", () => {
  const ic: Position = {
    legs: [
      { right: "P", strike: 90, qty: 1 },
      { right: "P", strike: 95, qty: -1 },
      { right: "C", strike: 105, qty: -1 },
      { right: "C", strike: 110, qty: 1 },
    ],
    net: -1.5,
  };
  assert.deepEqual(payoffStats(ic), { maxGain: 150, maxLoss: 350, breakevens: [93.5, 106.5] });
});

test("payoff: the path bends only at strikes and crosses zero at the breakeven", () => {
  const pos = verticalPosition({ long: { right: "C", strike: 100 }, short: { right: "C", strike: 110 }, debit: 4 });
  const pts = payoffPath(pos, 80, 130);
  assert.deepEqual(pts.map((p) => p.x), [80, 100, 104, 110, 130]);
  assert.equal(pts.find((p) => p.x === 104)!.y, 0);
  const [lo, hi] = chartRange([100, 110, 104, 120]);
  assert.ok(lo < 100 && hi > 120 && lo >= 0);
});

test("payoff: chance of profit falls as the breakeven moves away", () => {
  const near = verticalPosition({ long: { right: "C", strike: 100 }, short: { right: "C", strike: 110 }, debit: 4 });
  const far = verticalPosition({ long: { right: "C", strike: 115 }, short: { right: "C", strike: 125 }, debit: 1 });
  const a = chanceOfProfit(near, 100, 0.3, 30)!;
  const b = chanceOfProfit(far, 100, 0.3, 30)!;
  assert.ok(a > b && a > 0 && b > 0 && a < 1);
  assert.equal(chanceOfProfit(near, 100, null, 30), null);
});

// ── a small synthetic chain: price 100, strikes 80..120 by 5, one expiry ──
const EXP = "2026-12-31";
function chain(): OptionChain {
  const quotes: OptionQuote[] = [];
  for (let k = 80; k <= 120; k += 5) {
    const c = Math.max(0.3, 100 - k) + 2.5 * Math.exp(-Math.abs(k - 100) / 12);
    const p = Math.max(0.3, k - 100) + 2.5 * Math.exp(-Math.abs(k - 100) / 12);
    quotes.push({ right: "C", strike: k, expiry: EXP, bid: +(c - 0.05).toFixed(2), ask: +(c + 0.05).toFixed(2), iv: 0.3, volume: 1000, oi: 100 });
    quotes.push({ right: "P", strike: k, expiry: EXP, bid: +(p - 0.05).toFixed(2), ask: +(p + 0.05).toFixed(2), iv: 0.3, volume: 400, oi: 5000 });
  }
  return { symbol: "TEST", underlying: 100, quotes, stamp: null, fetchedAt: 0 };
}

test("finder: a rise outlook gives bullish shapes that make money at the target, one per shape", () => {
  const ideas = findStrategies({ chain: chain(), outlook: "bullish", target: 108, expiry: EXP, dte: 29, tilt: 0.5 });
  assert.ok(ideas.length >= 2);
  assert.equal(new Set(ideas.map((i) => i.shape)).size, ideas.length);
  for (const i of ideas) {
    assert.ok(["long-call", "call-debit", "bull-put-credit"].includes(i.shape), i.shape);
    assert.ok(i.profitAtTarget > 0 && i.maxLoss > 0);
    assert.equal(i.returnOnRisk, Math.round((i.profitAtTarget / i.maxLoss) * 100) / 100);
  }
});

test("finder: a drop outlook gives only bearish shapes; stays-put gives butterflies or condors", () => {
  const bear = findStrategies({ chain: chain(), outlook: "very-bearish", target: 90, expiry: EXP, dte: 29, tilt: 0 });
  assert.ok(bear.length > 0 && bear.every((i) => ["long-put", "put-debit"].includes(i.shape)));
  const flat = findStrategies({ chain: chain(), outlook: "neutral", target: 100, expiry: EXP, dte: 29, tilt: 1 });
  assert.ok(flat.length > 0 && flat.every((i) => ["iron-condor", "call-butterfly", "put-butterfly"].includes(i.shape)));
});

test("finder: the slider moves the top pick toward better odds", () => {
  const ret = findStrategies({ chain: chain(), outlook: "bullish", target: 110, expiry: EXP, dte: 29, tilt: 0, max: 1 })[0];
  const odds = findStrategies({ chain: chain(), outlook: "bullish", target: 110, expiry: EXP, dte: 29, tilt: 1, max: 1 })[0];
  assert.ok(odds.chance! >= ret.chance!);
  assert.ok(ret.returnOnRisk >= odds.returnOnRisk);
});

test("finder: defaults and expiries", () => {
  assert.equal(defaultTarget(200, "very-bullish"), 220);
  assert.equal(defaultTarget(200, "neutral"), 200);
  const ex = expiriesOf(chain(), "2026-12-02");
  assert.deepEqual(ex, [{ expiry: EXP, dte: 29 }]);
  assert.deepEqual(defaultExpiry(ex), { expiry: EXP, dte: 29 });
  assert.ok(slimChain(chain()).quotes.every((q) => q.strike > 60 && q.strike < 140));
  assert.deepEqual(findStrategies({ chain: { ...chain(), underlying: null }, outlook: "bullish", target: 110, expiry: EXP, dte: 29, tilt: 0.5 }), []);
});

test("flow summary: call-heavy names go left, put-heavy right, an even split is mixed", () => {
  const now = Date.UTC(2026, 11, 2, 15);
  const t = chainTotals(chain(), now);
  assert.ok(t.callPremium > 0 && t.putPremium > 0 && t.callVolume === 9000 && t.putVolume === 3600);
  const mk = (symbol: string, c: number, p: number): SymbolActivity => ({
    symbol, ok: true, rows: [], stamp: null, underlying: 1,
    totals: { callPremium: c, putPremium: p, callVolume: 10, putVolume: 10, flagged: 0 },
  });
  const s = flowSummary([mk("A", 900, 100), mk("B", 100, 900), mk("C", 500, 500), mk("D", 3000, 1000), { symbol: "E", ok: false, reason: "x" }]);
  assert.deepEqual(s.bullish.map((r) => r.symbol), ["D", "A"]);
  assert.deepEqual(s.bearish.map((r) => r.symbol), ["B"]);
  assert.deepEqual(s.mixed, ["C"]);
  assert.equal(s.bullish[1].share, 0.9);
});

test("slips: a sold leg quoted 0 by 0 has no market and is refused", () => {
  const c = chain();
  const q = c.quotes.find((x) => x.right === "C" && x.strike === 110)!;
  q.bid = 0;
  q.ask = 0;
  const r = buildVertical({ ...c, quotes: c.quotes.map((x) => ({ ...x, expiry: "2026-12-24" })) }, { side: "long", entry: 100, target: 110, stop: 95 }, Date.UTC(2026, 11, 2, 15));
  assert.equal(r.ok, false);
  assert.match((r as { reason: string }).reason, /no market/);
});

test("finder: a big-move target sits past the straddle's price, so a straddle can profit", () => {
  const t = bigMoveTarget(chain(), EXP)!;
  assert.ok(t > 106);
  const ideas = findStrategies({ chain: chain(), outlook: "either", target: t, expiry: EXP, dte: 29, tilt: 0.5 });
  assert.ok(ideas.length > 0 && ideas.every((i) => ["straddle", "strangle"].includes(i.shape)));
});

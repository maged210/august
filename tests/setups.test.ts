import { test } from "node:test";
import assert from "node:assert/strict";
import type { DailyBar } from "../lib/markets";
import { atrOf, isSetupId, screenSetups, setupAsIdea, setupOf, STOP_ATR } from "../lib/setups";
import { ideaLevels } from "../lib/options-ideas";

const T0 = Date.UTC(2026, 9, 1, 20) / 1000;

/** a steady trend of n bars (1-point daily range), then a chosen last close */
function trend(n: number, slope: number, lastClose?: number): DailyBar[] {
  const out: DailyBar[] = [];
  for (let i = 0; i < n; i++) {
    const c = 100 + slope * i;
    out.push({ t: T0 + i * 86400, o: c - slope / 2, h: c + 0.5, l: c - 0.5, c });
  }
  if (lastClose != null) out[n - 1] = { ...out[n - 1], o: lastClose, h: lastClose + 0.2, l: lastClose - 0.6, c: lastClose };
  return out;
}

/** a flat range of n bars between 95 and 105, then a chosen last close */
function range(n: number, lastClose: number): DailyBar[] {
  const out: DailyBar[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? 96 : 104;
    out.push({ t: T0 + i * 86400, o: 100, h: 105, l: 95, c });
  }
  out[n - 1] = { ...out[n - 1], c: lastClose, h: lastClose + 0.5, l: lastClose - 0.5 };
  return out;
}

const priorHi = (b: DailyBar[]) => Math.max(...b.slice(-21, -1).map((x) => x.h));
const priorLo = (b: DailyBar[]) => Math.min(...b.slice(-21, -1).map((x) => x.l));

test("setups: ATR is the average true range, null without enough bars", () => {
  const b: DailyBar[] = [
    { t: 1, o: 10, h: 11, l: 9, c: 10 },
    { t: 2, o: 10, h: 12, l: 10, c: 11 },
    { t: 3, o: 11, h: 11, l: 8, c: 9 },
  ];
  assert.equal(atrOf(b, 2), (2 + 3) / 2);
  assert.equal(atrOf(b, 3), null);
});

test("setups: a close just under a rising 20-day high is a long with a full plan", () => {
  const hi = priorHi(trend(40, 1));
  const b = trend(40, 1, hi - 1);
  const s = setupOf("aapl", b);
  assert.ok(s, "expected a setup");
  assert.equal(s!.sym, "AAPL");
  assert.equal(s!.side, "long");
  assert.equal(s!.entry, Math.round(hi * 100) / 100);
  assert.ok(s!.stop < s!.entry && s!.entry < s!.target);
  assert.ok((s!.target - s!.entry) / (s!.entry - s!.stop) >= 1.5);
  const atr = atrOf(b)!;
  assert.ok(atr > 0);
  assert.ok(Math.abs(s!.entry - s!.stop - STOP_ATR * atr) < 0.02);
  assert.ok(isSetupId(s!.id));
});

test("setups: a close just over a falling 20-day low is a short", () => {
  const lo = priorLo(trend(40, -1));
  const b = trend(40, -1, lo + 1);
  const s = setupOf("XLE", b);
  assert.ok(s, "expected a setup");
  assert.equal(s!.side, "short");
  assert.ok(s!.target < s!.entry && s!.entry < s!.stop);
});

test("setups: mid-range, already broken out, or too few bars gives nothing", () => {
  assert.equal(setupOf("X", range(40, 100)), null);
  const hi = priorHi(trend(40, 1));
  assert.equal(setupOf("X", trend(40, 1, hi + 3)), null);
  assert.equal(setupOf("X", trend(20, 1, 118)), null);
});

test("setups: closest to the trigger first, capped", () => {
  const hi = priorHi(trend(40, 1));
  const mk = (sym: string, gap: number) => ({ sym, bars: trend(40, 1, hi - gap) });
  const out = screenSetups([mk("FAR", 2.5), mk("NEAR", 0.3), mk("MID", 1.2)], 2);
  assert.deepEqual(
    out.map((s) => s.sym),
    ["NEAR", "MID"],
  );
});

test("setups: a screen setup reads as a full plan to the options slips", () => {
  const lv = ideaLevels(setupAsIdea({ id: "setup_A_1", sym: "A", side: "long", entry: 200, target: 215, stop: 192, last: 197, distPct: 1.5, asOf: 0 }));
  assert.deepEqual(lv, { ok: true, levels: { side: "long", entry: 200, target: 215, stop: 192 } });
  const sh = ideaLevels(setupAsIdea({ id: "setup_B_1", sym: "B", side: "short", entry: 50, target: 44, stop: 53, last: 51, distPct: 2, asOf: 0 }));
  assert.deepEqual(sh, { ok: true, levels: { side: "short", entry: 50, target: 44, stop: 53 } });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import type { DailyBar } from "../lib/markets";
import { sampleOf, samplesFor, samplesOn } from "../lib/samples";
import { isSampleId, isSetupId, setupAsIdea } from "../lib/setups";
import { deckOf, setupCard } from "../lib/deck";
import { ideaLevels } from "../lib/options-ideas";

const T0 = Date.UTC(2026, 10, 1, 21) / 1000;
const trend = (n: number, slope: number): DailyBar[] =>
  Array.from({ length: n }, (_, i) => {
    const c = 100 + slope * i;
    return { t: T0 + i * 86400, o: c, h: c + 1, l: c - 1, c };
  });

test("samples: never on production, on for preview and dev, and one switch turns them off", () => {
  assert.equal(samplesOn({ VERCEL_ENV: "production" }), false);
  assert.equal(samplesOn({ VERCEL_ENV: "production", NODE_ENV: "development" }), false);
  assert.equal(samplesOn({ VERCEL_ENV: "preview" }), true);
  assert.equal(samplesOn({ NODE_ENV: "development" }), true);
  assert.equal(samplesOn({ NODE_ENV: "production" }), false);
  assert.equal(samplesOn({}), false);
  assert.equal(samplesOn({ VERCEL_ENV: "preview", SAMPLE_IDEAS: "off" }), false);
});

test("samples: every sample is flagged, has a sample id and a sane full plan", () => {
  const up = sampleOf("nvda", trend(40, 1))!;
  assert.equal(up.sample, true);
  assert.equal(up.sym, "NVDA");
  assert.ok(isSampleId(up.id) && isSetupId(up.id));
  assert.equal(up.side, "long");
  assert.ok(up.stop < up.entry && up.entry < up.target);
  const down = sampleOf("TSLA", trend(40, -1))!;
  assert.equal(down.side, "short");
  assert.ok(down.target < down.entry && down.entry < down.stop);
  assert.equal(sampleOf("X", trend(10, 1)), null);
});

test("samples: skip symbols the real screen covers, capped", () => {
  const pool = ["A", "B", "C", "D"].map((sym) => ({ sym, bars: trend(40, 1) }));
  assert.deepEqual(
    samplesFor(pool, new Set(["B"]), 2).map((s) => s.sym),
    ["A", "C"],
  );
});

test("samples: a sample card says Sample on its face and sorts after real screens", () => {
  const sample = sampleOf("AAPL", trend(40, 1))!;
  const card = setupCard(sample);
  assert.equal(card.kind, "sample");
  assert.match(card.glance.line, /sample/i);
  assert.match(card.glance.line, /Not a real call/);
  const real = { ...sample, id: "setup_MSFT_1", sym: "MSFT", sample: undefined };
  assert.deepEqual(
    deckOf([], [sample, real], Date.now()).map((c) => c.kind),
    ["screen", "sample"],
  );
  assert.equal(ideaLevels(setupAsIdea(sample)).ok, true);
});

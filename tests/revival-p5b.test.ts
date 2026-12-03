// REVIVAL P5b — the glance card and August's own idea drafts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cell, glanceOf } from "../lib/idea-glance";

const base = { instrument: "tsla", side: "short" as const, entry: "breaks down under 360.80", target: "", stop: null as unknown as string };

test("glance: lifts the numbers out of the stated levels", () => {
  const g = glanceOf({ ...base, target: "330", stop: "372" } as never);
  assert.equal(g.sym, "TSLA");
  assert.equal(g.side, "SHORT");
  assert.deepEqual(g.entry, { level: 360.8, dir: "below" });
  assert.equal(g.target, 330);
  assert.equal(g.stop, 372);
  assert.match(g.line, /Waiting for a move below 360\.80/);
});

test("glance: missing levels show a dash, never a zero", () => {
  const g = glanceOf(base as never);
  assert.equal(cell(g.target), "—");
  assert.equal(cell(g.stop), "—");
});

test("glance: a triggered call says when the crossing was seen, never 'in play now'; a graded one says how it ended", () => {
  const live = glanceOf({ ...base, evaluation: { state: "TRIGGERED", level: 360.8, dir: "below", price: 357, at: Date.UTC(2026, 8, 9, 20), reason: "" } } as never);
  assert.equal(live.line, "Entry level crossed, last checked Sep 9. No result recorded yet.");
  assert.doesNotMatch(live.line, /in play/i);
  const done = glanceOf({ ...base, outcome: { result: "TARGET_HIT", at: 1, price: 330, r: 2.5, reason: "" } } as never);
  assert.equal(done.line, "Hit its target (+2.5R).");
});

test("glance: a watch says so in one line", () => {
  const g = glanceOf({ instrument: "NVDA", side: "watch", entry: "", target: "", stop: "" } as never);
  assert.equal(g.side, "WATCH");
  assert.match(g.line, /Watch only/);
});

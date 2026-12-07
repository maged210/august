// REVIVAL P22 — tester feedback: the validator and the tally.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTE_MAX, cleanAnswer, tallyAnswers, type FeedbackAnswer } from "../lib/feedback";

test("feedback: a price is required", () => {
  assert.equal(cleanAnswer({ features: ["radar"] }), null);
  assert.equal(cleanAnswer({ features: ["radar"], price: "99" }), null);
  assert.equal(cleanAnswer(null), null);
  assert.equal(cleanAnswer("x"), null);
});

test("feedback: unknown and repeated features drop, note is cleaned and capped", () => {
  const a = cleanAnswer({ features: ["radar", "radar", "hack", 3, "widget"], price: "10", note: "  more\n\nalerts\u0000 " + "x".repeat(400) }, 5);
  assert.ok(a);
  assert.deepEqual(a.features, ["radar", "widget"]);
  assert.equal(a.price, "10");
  assert.equal(a.at, 5);
  assert.ok(a.note.startsWith("more alerts"));
  assert.ok(a.note.length <= NOTE_MAX);
});

test("feedback: no features is a valid answer", () => {
  const a = cleanAnswer({ price: "free" });
  assert.ok(a);
  assert.deepEqual(a.features, []);
  assert.equal(a.note, "");
});

test("feedback: tally counts features, prices and would-pay; newest notes first", () => {
  const all: FeedbackAnswer[] = [
    { features: ["radar", "slips"], price: "10", note: "old", at: 1 },
    { features: ["radar"], price: "free", note: "", at: 2 },
    { features: ["widget"], price: "5", note: "new", at: 3 },
  ];
  const t = tallyAnswers(all);
  assert.equal(t.answers, 3);
  assert.equal(t.features.radar, 2);
  assert.equal(t.features.slips, 1);
  assert.equal(t.features.ask, 0);
  assert.equal(t.prices.free, 1);
  assert.equal(t.prices["10"], 1);
  assert.equal(t.wouldPay, 2);
  assert.deepEqual(t.notes.map((n) => n.note), ["new", "old"]);
});

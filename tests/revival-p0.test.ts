// REVIVAL P0 — health check helpers, ticker audit regressions, stale book.
import { test } from "node:test";
import assert from "node:assert/strict";
import { causeForError, causeForStatus, summarize, type HealthRow } from "../lib/health";
import { judgeTicker, thesisNamesResolved } from "../lib/ticker-audit";
import { proposeRetirement } from "../lib/stale-book";
import type { Idea } from "../lib/ideas";

test("health: statuses read as plain causes, never a URL or key", () => {
  assert.equal(causeForStatus(401), "key rejected (HTTP 401)");
  assert.equal(causeForStatus(429), "rate limited (HTTP 429)");
  assert.equal(causeForStatus(503), "service error (HTTP 503)");
  const t = new Error("x");
  t.name = "TimeoutError";
  assert.equal(causeForError(t), "no answer in 6s");
  assert.equal(causeForError(new Error("https://secret?key=abc")), "network error");
});

test("health: summary counts down and unconfigured, not unprobed", () => {
  const row = (state: HealthRow["state"]): HealthRow => ({ name: "x", state, cause: "", ms: 1 });
  assert.equal(summarize([row("OK"), row("NOT_PROBED")]).down, 0);
  const s = summarize([row("OK"), row("UNAVAILABLE"), row("NOT_CONFIGURED")]);
  assert.equal(s.down, 2);
  assert.equal(s.line, "2 of 3 need attention.");
});

test("ticker audit REGRESSION: SPCE for a SpaceX thesis is refused", () => {
  const j = judgeTicker({
    instrument: "SPCE",
    thesis: "SpaceX is the space play of the decade; Starship cadence is the catalyst.",
    resolved: true,
    resolvedName: "Virgin Galactic Holdings, Inc.",
  });
  assert.equal(j.verdict, "private_company");
});

test("ticker audit REGRESSION: CAR for a Carrier thesis is a mismatch, CARR is fine", () => {
  const thesis = "Carrier is breaking out on heat-pump demand; buy the retest.";
  const wrong = judgeTicker({ instrument: "CAR", thesis, resolved: true, resolvedName: "Avis Budget Group, Inc." });
  assert.equal(wrong.verdict, "name_mismatch");
  const right = judgeTicker({ instrument: "CARR", thesis, resolved: true, resolvedName: "Carrier Global Corporation" });
  assert.equal(right.verdict, "ok");
});

test("ticker audit: a thesis naming only the ticker still passes", () => {
  assert.equal(thesisNamesResolved("NVDA holds 180 into earnings", "NVDA", "NVIDIA Corporation"), true);
});

test("ticker audit: outages and missing symbols are their own verdicts", () => {
  const base = { instrument: "ZZZZ", thesis: "something", resolvedName: "" };
  assert.equal(judgeTicker({ ...base, resolved: "unavailable" }).verdict, "unavailable");
  assert.equal(judgeTicker({ ...base, resolved: false }).verdict, "unresolved");
});

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
function idea(p: Partial<Idea>): Idea {
  return {
    id: "i1", instrument: "NVDA", thesis: "t", entry: "", target: "", riskLevel: "medium",
    status: "live", source: "extracted", createdAt: NOW - DAY, updatedAt: NOW - DAY, ...p,
  } as Idea;
}

test("stale book: proposes, never writes, and keeps triggered ideas", () => {
  const rows = proposeRetirement(
    [
      idea({ id: "fresh" }),
      idea({ id: "old", updatedAt: NOW - 40 * DAY }),
      idea({ id: "hit", updatedAt: NOW - 40 * DAY, evaluation: { state: "TRIGGERED", level: 1, dir: "above", price: 2, at: NOW, reason: "" } }),
      idea({ id: "marked", evaluation: { state: "STALE", level: 1, dir: "above", price: 2, at: NOW, reason: "" } }),
      idea({ id: "queue", status: "review", updatedAt: NOW - 20 * DAY }),
      idea({ id: "gone", status: "closed", updatedAt: NOW - 90 * DAY }),
    ],
    NOW,
  );
  assert.deepEqual(rows.map((r) => r.id), ["old", "queue", "marked"]);
  assert.deepEqual(rows.find((r) => r.id === "queue")?.patch, { status: "denied", denyReason: "stale" });
  assert.deepEqual(rows.find((r) => r.id === "old")?.patch, { status: "closed" });
});

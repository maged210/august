// REVIVAL P6/P7 — terminal curation, ticker chips, idea sharing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { curate, matchesTicker } from "../lib/tiers";
import { isPublicIdea, shareDescription, shareTitle } from "../lib/idea-share";

const DAY = 86_400_000;

test("curate: this week up front, old armed calls stay, old quiet ones fold", () => {
  const now = Date.UTC(2026, 11, 2, 17); // Wed
  const rows = [
    { id: "a", updatedAt: now - DAY },
    { id: "b", updatedAt: now - 20 * DAY, evaluation: { state: "ARMED" } },
    { id: "c", updatedAt: now - 20 * DAY, evaluation: { state: "STALE" } },
    { id: "d", updatedAt: now - 20 * DAY, evaluation: { state: "TRIGGERED" } },
  ];
  const c = curate(rows, now);
  assert.deepEqual(c.primary.map((r) => r.id), ["a", "b", "d"]);
  assert.deepEqual(c.earlier.map((r) => r.id), ["c"]);
});

test("ticker chips find rows across suffixes and spacing", () => {
  assert.equal(matchesTicker("NVDA", "nvda"), true);
  assert.equal(matchesTicker("NQ", "NQ=F"), true);
  assert.equal(matchesTicker("BTC", "BTC-USD"), true);
  assert.equal(matchesTicker("NQ futures", "NQ"), true);
  assert.equal(matchesTicker("NVDL", "NVDA"), false);
});

test("share: only live calls and graded closed calls are public", () => {
  assert.equal(isPublicIdea({ status: "live" }), true);
  assert.equal(isPublicIdea({ status: "draft" }), false);
  assert.equal(isPublicIdea({ status: "closed" }), false);
  assert.equal(isPublicIdea({ status: "closed", outcome: { result: "STOPPED", at: 1, price: 1, r: -1, reason: "" } }), true);
  assert.equal(isPublicIdea(null), false);
});

test("share: title names side, watch and outcome; description carries the levels and the line", () => {
  assert.equal(shareTitle({ instrument: "nvda", side: "long" }), "NVDA long · AUGUST");
  assert.equal(shareTitle({ instrument: "TSLA", side: "long", evaluation: { state: "NEEDS_LEVEL", level: null, dir: null, price: null, at: 0, reason: "" } }), "TSLA watch · AUGUST");
  assert.match(
    shareTitle({ instrument: "AMD", side: "short", outcome: { result: "TARGET_HIT", at: 1, price: 1, r: 2, reason: "" } }),
    /Target hit/,
  );
  const d = shareDescription({ thesis: "x".repeat(300), entry: "above 100", target: "110", stop: "95" });
  assert.ok(d.length < 260);
  assert.match(d, /entry above 100 · target 110 · stop 95/);
  assert.match(d, /not investment advice/);
});

import { indexable, siteUrl } from "../lib/site";

test("site: explicit URL wins, then Vercel's production domain, then localhost", () => {
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "https://august.example/" }), "https://august.example");
  assert.equal(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "august.vercel.app" }), "https://august.vercel.app");
  assert.equal(siteUrl({}), "http://localhost:3000");
});

test("site: only production is indexable", () => {
  assert.equal(indexable({ VERCEL_ENV: "production" }), true);
  assert.equal(indexable({ VERCEL_ENV: "preview" }), false);
  assert.equal(indexable({}), false);
});

test("share: a blank target or stop is left out, never printed empty", () => {
  const d = shareDescription({ thesis: "t", entry: "under 360.80", target: "", stop: null as unknown as string });
  assert.match(d, /\(entry under 360\.80\)/);
  assert.doesNotMatch(d, /target/);
});

// REVIVAL P3 — options ideas (debit verticals from live ideas), the Cboe chain
// parser, and the flow proxy's derivation. Pure: no network, no Redis.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOptionsIdeas,
  buildVertical,
  daysBetween,
  fmtDollars,
  ideaLevels,
  legsLine,
  nearestStrike,
  optionRootOf,
  pickExpiry,
  type ChainResult,
  type IdeaInput,
  type OptionChain,
  type OptionQuote,
} from "../lib/options-ideas";
import { chainStatusCause, parseCboeChain, parseOcc } from "../lib/options-chain";
import { buildFlow } from "../lib/markets";
import { wireDown, wireOk } from "../lib/wire";

// 2026-12-02 15:00 UTC = 10:00 ET
const NOW = Date.UTC(2026, 11, 2, 15, 0, 0);

const q = (right: "C" | "P", strike: number, expiry: string, bid: number | null, ask: number | null): OptionQuote => ({
  right,
  strike,
  expiry,
  bid,
  ask,
});

/** a chain with strikes 90..120 step 5, three expiries: 9, 23, 51 days out */
function chain(over: Partial<OptionChain> = {}): OptionChain {
  const quotes: OptionQuote[] = [];
  for (const exp of ["2026-12-11", "2026-12-25", "2027-01-22"]) {
    for (let k = 90; k <= 120; k += 5) {
      // a plausible, monotone price surface: calls fall with strike, puts rise
      const c = Math.max(0.1, 100 - k + 6);
      const p = Math.max(0.1, k - 100 + 6);
      quotes.push(q("C", k, exp, c, +(c + 0.2).toFixed(2)));
      quotes.push(q("P", k, exp, p, +(p + 0.2).toFixed(2)));
    }
  }
  return { symbol: "TEST", underlying: 100, quotes, stamp: "2026-12-02 09:45:00", fetchedAt: NOW, ...over };
}

const longIdea: IdeaInput = {
  id: "idea_1",
  instrument: "NVDA",
  entry: "long above 101",
  target: "110",
  stop: "96",
  side: "long",
};

test("options: option root — plain equity tickers only", () => {
  assert.equal(optionRootOf("NVDA"), "NVDA");
  assert.equal(optionRootOf(" $aapl "), "AAPL");
  assert.equal(optionRootOf("NQ"), null);
  assert.equal(optionRootOf("BTC"), null);
  assert.equal(optionRootOf("BTC-USD"), null);
  assert.equal(optionRootOf("^VIX"), null);
  assert.equal(optionRootOf("Nvidia Corp"), null);
});

test("options: levels need a STATED long/short — watch and derived sides are refused", () => {
  assert.deepEqual(ideaLevels(longIdea), {
    ok: true,
    levels: { side: "long", entry: 101, target: 110, stop: 96 },
  });
  const watch = ideaLevels({ ...longIdea, side: "watch" });
  assert.equal(watch.ok, false);
  const none = ideaLevels({ ...longIdea, side: undefined });
  assert.equal(none.ok, false);
  if (!none.ok) assert.equal(none.reason, "no stated side");
});

test("options: levels — the pass's parsed trigger wins over the text", () => {
  const r = ideaLevels({
    ...longIdea,
    entry: "buy the breakout",
    evaluation: { state: "ARMED", level: 102.5, dir: "above", price: 100, at: NOW, reason: "" },
  });
  assert.equal(r.ok && r.levels.entry, 102.5);
});

test("options: levels — QUOTE_SUSPECT is never priced", () => {
  const r = ideaLevels({
    ...longIdea,
    evaluation: { state: "QUOTE_SUSPECT", level: 101, dir: "above", price: 20, at: NOW, reason: "" },
  });
  assert.equal(r.ok, false);
});

test("options: levels — target must be beyond the entry, stop behind it", () => {
  const badT = ideaLevels({ ...longIdea, target: "95" });
  assert.equal(badT.ok, false);
  if (!badT.ok) assert.match(badT.reason, /no numeric target above/);
  const ladder = ideaLevels({ ...longIdea, target: "98 then 110, then 115" });
  assert.equal(ladder.ok && ladder.levels.target, 110);
  const noStop = ideaLevels({ ...longIdea, stop: undefined });
  assert.equal(noStop.ok, false);
  if (!noStop.ok) assert.match(noStop.reason, /no numeric stop below/);
  // the stop the entry text names is used when the stop field is empty
  const inline = ideaLevels({ ...longIdea, entry: "above 101; stop below 97", stop: undefined });
  assert.equal(inline.ok && inline.levels.stop, 97);
  const short = ideaLevels({ ...longIdea, side: "short", entry: "below 99", target: "90", stop: "104" });
  assert.deepEqual(short, { ok: true, levels: { side: "short", entry: 99, target: 90, stop: 104 } });
});

test("options: levels — a bare single price is an entry; two bare prices are ambiguous", () => {
  assert.equal(ideaLevels({ ...longIdea, entry: "$101" }).ok, true);
  const two = ideaLevels({ ...longIdea, entry: "101 or 103" });
  assert.equal(two.ok, false);
});

test("options: dates — days on New York's calendar, nearest expiry 14–42 days out", () => {
  assert.equal(daysBetween("2026-12-02", "2026-12-16"), 14);
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.deepEqual(pickExpiry(["2026-12-11", "2027-01-22", "2026-12-25", "2026-12-25"], "2026-12-02"), {
    expiry: "2026-12-25",
    dte: 23,
  });
  assert.deepEqual(pickExpiry(["2026-12-16"], "2026-12-02"), { expiry: "2026-12-16", dte: 14 });
  assert.deepEqual(pickExpiry(["2027-01-13"], "2026-12-02"), { expiry: "2027-01-13", dte: 42 });
  assert.equal(pickExpiry(["2026-12-15", "2027-01-14"], "2026-12-02"), null);
});

test("options: nearest strike — a tie takes the lower", () => {
  assert.equal(nearestStrike([90, 95, 100, 105], 101), 100);
  assert.equal(nearestStrike([90, 95, 100, 105], 102.5), 100);
  assert.equal(nearestStrike([], 100), null);
});

test("options: CALL debit spread — every figure calculated from the quotes", () => {
  const r = buildVertical(chain(), { side: "long", entry: 101, target: 110, stop: 96 }, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const s = r.spread;
  assert.equal(s.strategy, "call debit spread");
  assert.equal(s.expiry, "2026-12-25");
  assert.equal(s.dte, 23);
  assert.deepEqual(s.long, { right: "C", strike: 100, bid: 6, ask: 6.2 });
  assert.deepEqual(s.short, { right: "C", strike: 110, bid: 0.1, ask: 0.3 });
  assert.equal(s.width, 10);
  assert.equal(s.debit, 6.1); // natural: 6.20 ask − 0.10 bid
  assert.equal(s.debitMid, 5.9); // 6.10 − 0.20
  assert.equal(s.maxLoss, 610);
  assert.equal(s.maxGain, 390);
  assert.equal(s.breakeven, 106.1);
  assert.equal(s.rewardRisk, 0.64);
});

test("options: PUT debit spread for a short", () => {
  const r = buildVertical(chain(), { side: "short", entry: 99, target: 90, stop: 104 }, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.spread.strategy, "put debit spread");
  assert.equal(r.spread.long.strike, 100);
  assert.equal(r.spread.short.strike, 90);
  assert.equal(r.spread.debit, 6.1);
  assert.equal(r.spread.breakeven, 93.9);
  assert.equal(r.spread.maxGain, 390);
});

test("options: refusals name their cause — never a fabricated spread", () => {
  const lv = { side: "long" as const, entry: 101, target: 110, stop: 96 };
  const why = (c: OptionChain, l = lv) => {
    const r = buildVertical(c, l, NOW);
    return r.ok ? "ok" : r.reason;
  };
  // no expiry in the 2–6 week window
  assert.match(why(chain({ quotes: chain().quotes.filter((x) => x.expiry !== "2026-12-25") })), /no expiry 14–42/);
  // entry and target on the same strike
  assert.match(why(chain(), { ...lv, entry: 101, target: 102 }), /same strike/);
  // outside the listed strikes
  assert.match(why(chain(), { ...lv, target: 140 }), /target is outside/);
  // 3× from the underlying (the NOW split lesson)
  assert.match(why(chain({ underlying: 30 })), /more than 3×/);
  // no ask on the bought leg
  const noAsk = chain();
  noAsk.quotes = noAsk.quotes.map((x) => (x.right === "C" && x.strike === 100 ? { ...x, ask: null } : x));
  assert.match(why(noAsk), /no ask on the bought leg/);
  // a debit at or above the width
  const wide = chain();
  wide.quotes = wide.quotes.map((x) => (x.right === "C" && x.strike === 100 ? { ...x, bid: 10, ask: 10.5 } : x));
  assert.match(why(wide), /at or above the strike width/);
  // no debit at all (stale/crossed)
  const free = chain();
  free.quotes = free.quotes.map((x) => (x.right === "C" && x.strike === 110 ? { ...x, bid: 7, ask: 7.2 } : x));
  assert.match(why(free), /price no debit/);
  // no calls listed
  assert.match(why(chain({ quotes: chain().quotes.filter((x) => x.right === "P") })), /no calls/);
});

test("options: OCC symbols parse; adjusted roots are not the symbol", () => {
  assert.deepEqual(parseOcc("AAPL261218C00190000"), { root: "AAPL", expiry: "2026-12-18", right: "C", strike: 190 });
  assert.deepEqual(parseOcc("F270115P00012500"), { root: "F", expiry: "2027-01-15", right: "P", strike: 12.5 });
  assert.equal(parseOcc("AAPL261318C00190000"), null); // month 13
  assert.equal(parseOcc("garbage"), null);
});

test("options: Cboe body parses; unknown shapes and empty chains are named failures", () => {
  const body = {
    timestamp: "2026-12-02 09:45:12",
    data: {
      current_price: 101.5,
      options: [
        { option: "TEST261225C00100000", bid: 6, ask: 6.2 },
        { option: "TEST261225C00110000", bid: "0.10", ask: 0.3 },
        { option: "TEST1261225C00100000", bid: 1, ask: 2 }, // adjusted root — dropped
        { option: "TEST261225P00100000", bid: null, ask: 6.2 }, // absent bid stays absent
        { nope: true },
      ],
    },
  };
  const r = parseCboeChain(body, "test", NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.chain.symbol, "TEST");
  assert.equal(r.chain.underlying, 101.5);
  assert.equal(r.chain.stamp, "2026-12-02 09:45:12");
  assert.equal(r.chain.fetchedAt, NOW);
  assert.equal(r.chain.quotes.length, 3);
  assert.equal(r.chain.quotes[1].bid, 0.1);
  assert.equal(r.chain.quotes[2].bid, null);

  for (const bad of [null, "x", {}, { data: {} }, { data: { options: "no" } }]) {
    const f = parseCboeChain(bad, "TEST", NOW);
    assert.equal(f.ok, false);
    if (!f.ok) assert.match(f.reason, /shape AUGUST doesn't read/);
  }
  const empty = parseCboeChain({ data: { options: [] } }, "TEST", NOW);
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.reason, /no standard TEST contracts/);
});

test("options: HTTP causes carry no URL", () => {
  assert.equal(chainStatusCause(403, "NQ"), "Cboe has no options for NQ or refused the read (HTTP 403)");
  assert.equal(chainStatusCause(500, "X"), "Cboe answered HTTP 500");
  assert.doesNotMatch(chainStatusCause(429, "X"), /https?:/);
});

// ── the book → rows: L11 states ───────────────────────────────────────────────

const okFetch = (c: OptionChain = chain()) => async (sym: string): Promise<ChainResult> => ({
  ok: true,
  chain: { ...c, symbol: sym },
});

test("options book: an unreadable book is unavailable, never an empty list", async () => {
  const r = await buildOptionsIdeas(wireDown("the desk's store didn't answer"), okFetch(), NOW);
  assert.deepEqual(r.read, { state: "unavailable", reason: "the desk's store didn't answer" });
});

test("options book: rows for qualifying ideas, every skip named", async () => {
  const book = wireOk<IdeaInput>([
    longIdea,
    { id: "idea_2", instrument: "NQ", entry: "above 21000", target: "21500", stop: "20800", side: "long" },
    { id: "idea_3", instrument: "AMD", entry: "watch 150", target: "160", side: "watch" },
  ]);
  const r = await buildOptionsIdeas(book, okFetch(), NOW);
  assert.equal(r.read.state, "ok");
  if (r.read.state !== "ok") return;
  assert.equal(r.read.rows.length, 1);
  assert.equal(r.read.rows[0].instrument, "NVDA");
  assert.equal(r.read.rows[0].ideaId, "idea_1");
  assert.equal(r.read.rows[0].chainStamp, "2026-12-02 09:45:00");
  assert.equal(r.read.failed.length, 0);
  assert.deepEqual(
    r.skipped.map((s) => [s.ideaId, s.reason]),
    [
      ["idea_2", "not a listed-equity option symbol"],
      ["idea_3", "watch row — no stated direction"],
    ],
  );
});

test("options book: every chain failing is UNAVAILABLE with the cause", async () => {
  const book = wireOk<IdeaInput>([longIdea]);
  const r = await buildOptionsIdeas(book, async () => ({ ok: false, reason: "Cboe couldn't be reached" }), NOW);
  assert.equal(r.read.state, "unavailable");
  if (r.read.state === "unavailable") assert.match(r.read.reason, /Cboe couldn't be reached/);
});

test("options book: a fetcher that THROWS is a named failure too", async () => {
  const r = await buildOptionsIdeas(wireOk<IdeaInput>([longIdea]), async () => {
    throw new Error("boom");
  }, NOW);
  assert.equal(r.read.state, "unavailable");
});

test("options book: a partial chain failure serves rows AND names the dead chain", async () => {
  const book = wireOk<IdeaInput>([longIdea, { ...longIdea, id: "idea_9", instrument: "AMD" }]);
  const r = await buildOptionsIdeas(
    book,
    async (sym) => (sym === "AMD" ? { ok: false, reason: "Cboe answered HTTP 500" } : okFetch()(sym)),
    NOW,
  );
  assert.equal(r.read.state, "ok");
  if (r.read.state !== "ok") return;
  assert.equal(r.read.rows.length, 1);
  assert.deepEqual(r.read.failed, [{ source: "Options · AMD", reason: "Cboe answered HTTP 500" }]);
});

test("options book: no qualifying idea is a TRUE empty, with the reasons", async () => {
  let calls = 0;
  const r = await buildOptionsIdeas(
    wireOk<IdeaInput>([{ ...longIdea, stop: undefined }]),
    async (s) => {
      calls += 1;
      return okFetch()(s);
    },
    NOW,
  );
  assert.equal(calls, 0); // nothing eligible → no upstream fetch at all
  assert.equal(r.read.state, "ok");
  if (r.read.state === "ok") assert.equal(r.read.rows.length, 0);
  assert.equal(r.skipped.length, 1);
});

test("options book: one fetch per symbol, capped at 8", async () => {
  const syms = ["AA", "BB", "CC", "DD", "EE", "FF", "GG", "HH", "II", "II"];
  const book = wireOk<IdeaInput>(syms.map((s, i) => ({ ...longIdea, id: `i${i}`, instrument: s })));
  const seen: string[] = [];
  const r = await buildOptionsIdeas(book, async (s) => {
    seen.push(s);
    return okFetch()(s);
  }, NOW);
  assert.equal(seen.length, 8);
  assert.equal(new Set(seen).size, 8);
  assert.equal(r.skipped.filter((s) => /chain limit/.test(s.reason)).length, 2);
});

test("options: display helpers", () => {
  assert.equal(fmtDollars(390), "$390");
  assert.equal(fmtDollars(1234.4), "$1,234");
  assert.equal(fmtDollars(-88), "−$88");
  assert.equal(
    legsLine({
      long: { right: "C", strike: 100, bid: 6, ask: 6.2 },
      short: { right: "C", strike: 112.5, bid: 0.1, ask: 0.3 },
      expiry: "2026-12-25",
    }),
    "100/112.5 C · Dec 25",
  );
});

// ── FLOW · PROXY ──────────────────────────────────────────────────────────────

test("flow: volume multiple calculated from today's volume vs the 3-month average", () => {
  const rows = buildFlow([
    { sym: "A", price: 10, chgPct: 1, volume: 3_000_000, avgVol: 1_000_000 },
    { sym: "B", price: 20, chgPct: -2, volume: 5_000_000, avgVol: 1_000_000 },
    { sym: "C", price: 30, chgPct: 0, volume: 1_000_000, avgVol: 0 }, // no average → not ranked
  ]);
  assert.deepEqual(
    rows.map((r) => [r.sym, r.volMult, r.volume, r.avgVol]),
    [
      ["B", 5, 5_000_000, 1_000_000],
      ["A", 3, 3_000_000, 1_000_000],
    ],
  );
});

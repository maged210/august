// REVIVAL P9 — unusual options, Congress filings, follows: the pure parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import {
  activitySource,
  activityUniverse,
  cboeDelayedSource,
  chainHasVolume,
  dteOf,
  flattenActivity,
  readActivity,
  scoreUnusual,
  summarizeActivity,
  MIN_VOLUME,
} from "../lib/unusual-options";
import { parseCboeChain } from "../lib/options-chain";
import { indexYears, latestPtrs, parseFdIndex, readZipEntries, usDate } from "../lib/congress";
import {
  MAX_FOLLOWS,
  alreadyAlerted,
  composeFollowAlert,
  followersByTicker,
  normalizeTicker,
  parseFollowList,
  setFollow,
  toggleFollow,
  type FollowKv,
} from "../lib/follows";
import { chipHref } from "../lib/news-tickers";
import type { OptionChain, OptionQuote } from "../lib/options-ideas";

const NOW = Date.parse("2026-12-02T16:00:00Z");
const q = (o: Partial<OptionQuote>): OptionQuote => ({ right: "C", strike: 200, expiry: "2026-12-18", bid: 2, ask: 2.2, ...o });
const chain = (quotes: OptionQuote[], underlying = 190): OptionChain => ({ symbol: "NVDA", underlying, quotes, stamp: "s", fetchedAt: NOW });

test("cboe parse keeps volume, open interest and last when given", () => {
  const r = parseCboeChain(
    { timestamp: "t", data: { current_price: 190, options: [{ option: "NVDA261218C00200000", bid: 2, ask: 2.2, volume: 1500, open_interest: 300, last_trade_price: 2.1 }, { option: "NVDA261218P00180000", bid: 1, ask: 1.1 }] } },
    "NVDA",
    NOW,
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.chain.quotes[0].volume, 1500);
  assert.equal(r.chain.quotes[0].oi, 300);
  assert.equal(r.chain.quotes[0].last, 2.1);
  assert.equal("volume" in r.chain.quotes[1], false); // absent stays absent
});

test("dteOf counts calendar days and rejects junk", () => {
  assert.equal(dteOf("2026-12-18", NOW), 16);
  assert.equal(dteOf("2026-12-02", NOW), 0);
  assert.equal(dteOf("nope", NOW), -1);
});

test("unusual: volume over open interest is flagged, with ratio and premium", () => {
  const rows = scoreUnusual(chain([q({ volume: 3000, oi: 1000 })]), NOW);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].volOi, 3);
  assert.equal(rows[0].premium, Math.round(3000 * 2.1 * 100));
  assert.match(rows[0].why, /3\.0× open interest/);
});

test("unusual: thin, normal or far-dated contracts are not flagged", () => {
  const rows = scoreUnusual(
    chain([
      q({ volume: MIN_VOLUME - 1, oi: 0 }),
      q({ volume: 800, oi: 5000, bid: 0.1, ask: 0.2 }),
      q({ volume: 5000, oi: 100, expiry: "2028-01-21" }),
    ]),
    NOW,
  );
  assert.deepEqual(rows, []);
});

test("unusual: zero open interest reads as a new position; big premium alone qualifies", () => {
  const rows = scoreUnusual(chain([q({ volume: 900, oi: 0, strike: 210 }), q({ volume: 900, oi: 9000, bid: 15, ask: 16, strike: 150 })]), NOW, 5);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((r) => /new position/.test(r.why)));
  assert.ok(rows.some((r) => /large estimated premium/.test(r.why)));
});

test("unusual: biggest premium first, capped per symbol", () => {
  const rows = scoreUnusual(chain([q({ volume: 1000, oi: 10, strike: 1 }), q({ volume: 2000, oi: 10, strike: 2 }), q({ volume: 3000, oi: 10, strike: 3 }), q({ volume: 4000, oi: 10, strike: 4 })]), NOW, 3);
  assert.deepEqual(rows.map((r) => r.strike), [4, 3, 2]);
});

test("unusual: no volume anywhere is named, not passed off as quiet", () => {
  assert.equal(chainHasVolume(chain([q({})])), false);
  assert.equal(chainHasVolume(chain([q({ volume: 0 })])), true);
});

test("unusual: lean is calls, puts or mixed by premium", () => {
  const r = scoreUnusual(chain([q({ volume: 3000, oi: 10 })]), NOW);
  assert.equal(summarizeActivity(r).lean, "calls");
  assert.equal(summarizeActivity([]).lean, null);
});

test("unusual: universe is clean tickers, deduped and capped; source defaults to free delayed", () => {
  const u = activityUniverse(["SPY", "brk.b", "pltr"], 14);
  assert.equal(new Set(u).size, u.length);
  assert.ok(u.includes("PLTR"));
  assert.ok(!u.some((s) => s.includes(".")));
  assert.equal(activitySource({}), cboeDelayedSource);
  assert.equal(activitySource({ FLOW_PROVIDER: "paid-thing" }), cboeDelayedSource);
});

test("unusual: readActivity names failures and keeps order", async () => {
  const src = {
    name: "t",
    label: "t",
    chain: async (s: string) =>
      s === "BAD" ? ({ ok: false, reason: "down" } as const) : ({ ok: true, chain: { ...chain([q({ volume: 2000, oi: 10 })]), symbol: s } } as const),
  };
  const reads = await readActivity(["AAA", "BAD", "CCC"], NOW, src);
  assert.deepEqual(reads.map((r) => r.symbol), ["AAA", "BAD", "CCC"]);
  assert.equal(reads[1].ok, false);
  assert.equal(flattenActivity(reads).length, 2);
});

// ── Congress ───────────────────────────────────────────────────────────────

function zipOf(name: string, text: string): Buffer {
  const data = Buffer.from(text, "utf8");
  const comp = deflateRawSync(data);
  const nameB = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameB.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameB.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameB.length + comp.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + nameB.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameB, comp, central, nameB, eocd]);
}

const XML = `<?xml version="1.0"?><FinancialDisclosure>
<Member><Prefix>Hon.</Prefix><Last>Smith</Last><First>Jane</First><Suffix /><FilingType>P</FilingType><StateDst>CA11</StateDst><Year>2026</Year><FilingDate>11/25/2026</FilingDate><DocID>20033101</DocID></Member>
<Member><Prefix>Hon.</Prefix><Last>Doe</Last><First>John</First><Suffix /><FilingType>O</FilingType><StateDst>TX02</StateDst><Year>2026</Year><FilingDate>11/26/2026</FilingDate><DocID>10066001</DocID></Member>
<Member><Prefix>Hon.</Prefix><Last>O&apos;Neil</Last><First>Ann</First><Suffix /><FilingType>P</FilingType><StateDst>NY04</StateDst><Year>2026</Year><FilingDate>12/1/2026</FilingDate><DocID>20033150</DocID></Member>
</FinancialDisclosure>`;

test("congress: the zip reader inflates the index", () => {
  const entries = readZipEntries(zipOf("2026FD.xml", XML));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, "2026FD.xml");
  assert.equal(entries[0].data.toString("utf8"), XML);
  assert.throws(() => readZipEntries(Buffer.from("not a zip at all, nope nope nope")));
});

test("congress: only trade reports, newest first, with the official link", () => {
  const rows = latestPtrs(parseFdIndex(XML));
  assert.deepEqual(rows.map((r) => r.name), ["Hon. Ann O'Neil", "Hon. Jane Smith"]);
  assert.equal(rows[0].filed, "2026-12-01");
  assert.equal(rows[0].url, "https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/20033150.pdf");
});

test("congress: dates and index years", () => {
  assert.equal(usDate("1/5/2026"), "2026-01-05");
  assert.equal(usDate("2026-01-05"), "");
  assert.deepEqual(indexYears(Date.parse("2027-01-10T12:00:00Z")), [2027, 2026]);
  assert.deepEqual(indexYears(NOW), [2026]);
});

// ── follows ────────────────────────────────────────────────────────────────

test("follows: tickers normalize; the list toggles and caps", () => {
  assert.equal(normalizeTicker(" nvda "), "NVDA");
  assert.equal(normalizeTicker("BRK.B"), null);
  assert.deepEqual(toggleFollow(["NVDA"], "AAPL", true), ["NVDA", "AAPL"]);
  assert.deepEqual(toggleFollow(["NVDA"], "NVDA", true), ["NVDA"]);
  assert.deepEqual(toggleFollow(["NVDA", "AAPL"], "NVDA", false), ["AAPL"]);
  const full = Array.from({ length: MAX_FOLLOWS }, (_, i) => `T${String.fromCharCode(65 + i)}`);
  assert.equal(toggleFollow(full, "ZZZ", true), null);
  assert.deepEqual(parseFollowList('["nvda","bad.x",1]'), ["NVDA"]);
  assert.deepEqual(parseFollowList("not json"), []);
});

test("follows: invert to followers by ticker", () => {
  const m = followersByTicker({ "v:a": ["NVDA", "AAPL"], "u:b": ["NVDA"] });
  assert.deepEqual(m.get("NVDA"), ["v:a", "u:b"]);
  assert.deepEqual(m.get("AAPL"), ["v:a"]);
});

test("follows: the alert is short, says delayed, links the ticker page", () => {
  const rows = scoreUnusual(chain([q({ volume: 3000, oi: 10 }), q({ volume: 1000, oi: 10, strike: 210 })]), NOW);
  const a = composeFollowAlert("NVDA", rows);
  assert.ok(a);
  assert.equal(a!.url, "/t/NVDA");
  assert.match(a!.body, /Delayed data/);
  assert.match(a!.body, /\+1 more/);
  assert.equal(composeFollowAlert("NVDA", []), null);
});

function fakeKv(): FollowKv & { h: Map<string, Map<string, unknown>> } {
  const h = new Map<string, Map<string, unknown>>();
  const get = (k: string) => h.get(k) ?? h.set(k, new Map()).get(k)!;
  return {
    h,
    hget: async (k, f) => get(k).get(f) ?? null,
    hset: async (k, fields) => {
      for (const [f, v] of Object.entries(fields)) get(k).set(f, v);
      return 1;
    },
    hgetall: async (k) => Object.fromEntries(get(k)),
    hdel: async (k, f) => get(k).delete(f),
    expire: async () => 1,
  };
}

test("follows: store round trip and one alert per day", async () => {
  const kv = fakeKv();
  const r = await setFollow("v:a", "NVDA", true, kv);
  assert.ok(r.ok);
  const off = await setFollow("v:a", "NVDA", false, kv);
  assert.ok(off.ok && off.list.length === 0);
  assert.equal(await alreadyAlerted("2026-12-02", "v:a", "NVDA", kv), false);
  assert.equal(await alreadyAlerted("2026-12-02", "v:a", "NVDA", kv), true);
  assert.equal(await alreadyAlerted("2026-12-02", "v:a", "NVDA", null), true);
  assert.deepEqual(await setFollow("v:a", "NVDA", true, null), { ok: false, error: "store_unconfigured" });
});

test("news chips open the ticker page for plain tickers", () => {
  assert.equal(chipHref("NVDA"), "/t/NVDA");
});

// ── P9b: Yahoo as the options source ───────────────────────────────────────
import { cookiePairs, parseYahooOptions, pickExpiries, yahooStatusCause } from "../lib/yahoo-options";
import { chainProvider, chainSource } from "../lib/options-chain";

const YBODY = {
  optionChain: {
    result: [
      {
        underlyingSymbol: "AAPL",
        expirationDates: [1765497600, 1766102400],
        quote: { regularMarketPrice: 190.5, regularMarketTime: 1764694800 },
        options: [
          {
            expirationDate: 1765497600,
            calls: [
              { contractSymbol: "AAPL251212C00200000", strike: 200, bid: 1.2, ask: 1.3, lastPrice: 1.25, volume: 4200, openInterest: 900, impliedVolatility: 0.31 },
              { contractSymbol: "AAPL1251212C00200000", strike: 200, bid: 1, ask: 1.1 },
            ],
            puts: [{ contractSymbol: "AAPL251212P00180000", strike: 180, bid: 0.8, ask: 0.9 }],
          },
        ],
      },
    ],
    error: null,
  },
};

test("yahoo: parses standard contracts with volume, OI, IV and the expiry list", () => {
  const r = parseYahooOptions(YBODY, "aapl");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.quotes.length, 2); // the adjusted AAPL1 root is dropped
  assert.deepEqual(r.quotes[0], { right: "C", strike: 200, expiry: "2025-12-12", bid: 1.2, ask: 1.3, iv: 0.31, volume: 4200, oi: 900, last: 1.25 });
  assert.equal(r.quotes[1].right, "P");
  assert.equal(r.underlying, 190.5);
  assert.deepEqual(r.expirations, [1765497600, 1766102400]);
  assert.equal(r.stamp, new Date(1764694800 * 1000).toISOString());
});

test("yahoo: odd shapes and empty results are named", () => {
  assert.equal(parseYahooOptions({}, "AAPL").ok, false);
  const r = parseYahooOptions({ optionChain: { result: [] } }, "ZZZZ");
  assert.ok(!r.ok && /no options for ZZZZ/.test(r.reason));
  assert.match(yahooStatusCause(401, "AAPL"), /refused/);
  assert.match(yahooStatusCause(429, "AAPL"), /rate limited/);
});

test("yahoo: expiries stay within 120 days, nearest first, slips' window kept", () => {
  const now = Date.parse("2026-12-02T16:00:00Z");
  const d = (n: number) => Math.floor(now / 1000) + n * 86_400;
  const all = [1, 3, 8, 10, 15, 17, 24, 31, 38, 45, 59, 80, 110, 200, 400].map(d);
  const got = pickExpiries(all, now, 6);
  assert.equal(got.length, 6);
  assert.deepEqual(got.slice(0, 3), [d(1), d(3), d(8)]);
  assert.ok(got.some((e) => e === d(15)));
  assert.ok(got.every((e) => e <= d(120)));
  assert.deepEqual(pickExpiries([d(5), d(2)], now), [d(2), d(5)]);
});

test("yahoo: cookie pairs keep name=value only", () => {
  assert.equal(cookiePairs(["A3=abc; Domain=.yahoo.com; Path=/", "junk", "B=1; HttpOnly"]), "A3=abc; B=1");
});

test("the options source defaults to Yahoo and can be switched back", () => {
  assert.equal(chainProvider({}), "yahoo");
  assert.equal(chainProvider({ OPTIONS_PROVIDER: "CBOE" }), "cboe");
  assert.equal(chainProvider({ OPTIONS_PROVIDER: "something" }), "yahoo");
  assert.equal(chainSource("yahoo").short, "Yahoo");
  assert.equal(chainSource("cboe").short, "Cboe");
});

test("congress: names and districts read cleanly (P21)", async () => {
  const { memberName, memberDistrict } = await import("../lib/congress-names");
  assert.equal(memberName("Hon. John J Mr McGuire III"), "John J McGuire III");
  assert.equal(memberName("Hon.  Ann   O'Neil"), "Ann O'Neil");
  assert.equal(memberDistrict("CA16"), "CA-16");
  assert.equal(memberDistrict("CA01"), "CA-1");
  assert.equal(memberDistrict("WY00"), "WY at-large");
  assert.equal(memberDistrict("DC"), "DC");
});

test("day-change label says which session it was (P21)", async () => {
  const { changeWhen, sessionPhrase } = await import("../lib/brief");
  // Sat Dec 5 2026, noon ET
  assert.equal(changeWhen(Date.parse("2026-12-05T17:00:00Z")), "Fri");
  assert.equal(sessionPhrase(Date.parse("2026-12-05T17:00:00Z")), "on Friday");
  // Mon Dec 7 before the open: still Friday's move
  assert.equal(changeWhen(Date.parse("2026-12-07T13:00:00Z")), "Fri");
  // Mon Dec 7 after the open
  assert.equal(changeWhen(Date.parse("2026-12-07T16:00:00Z")), "today");
});

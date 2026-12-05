// REVIVAL P20 — My news: Yahoo search news + SEC EDGAR filings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { filingTitle, nameWords, parseSecAtom, parseSecSubmissions, parseYahooNews } from "../lib/ticker-news";
import { agoText, mergeNews, type NewsItem } from "../lib/news-items";

const NOW = Date.parse("2026-12-05T15:00:00Z");
const sec = (s: string) => Math.floor(Date.parse(s) / 1000);

test("yahoo news: keeps items tagged with the ticker, drops others and old ones", () => {
  const body = {
    news: [
      { title: "Apple &amp; the iPhone", link: "https://finance.yahoo.com/a1", publisher: "Reuters", providerPublishTime: sec("2026-12-05T13:00:00Z"), relatedTickers: ["AAPL", "MSFT"] },
      { title: "Nvidia only", link: "https://finance.yahoo.com/a2", publisher: "Bloomberg", providerPublishTime: sec("2026-12-05T12:00:00Z"), relatedTickers: ["NVDA"] },
      { title: "AAPL in the title, untagged", link: "https://finance.yahoo.com/a3", providerPublishTime: sec("2026-12-04T12:00:00Z") },
      { title: "Untagged, no mention", link: "https://finance.yahoo.com/a4", providerPublishTime: sec("2026-12-04T12:00:00Z") },
      { title: "Too old", link: "https://finance.yahoo.com/a5", providerPublishTime: sec("2026-11-01T12:00:00Z"), relatedTickers: ["AAPL"] },
      { title: "Bad link", link: "javascript:alert(1)", relatedTickers: ["AAPL"] },
    ],
  };
  const out = parseYahooNews(body, "aapl", NOW, nameWords("AAPL", "Apple Inc."));
  assert.deepEqual(out.map((n) => n.link), ["https://finance.yahoo.com/a1", "https://finance.yahoo.com/a3"]);
  assert.equal(out[0].title, "Apple & the iPhone");
  assert.equal(out[0].source, "Reuters");
  assert.equal(out[1].source, "Yahoo Finance");
  assert.equal(out[0].symbol, "AAPL");
  assert.deepEqual(parseYahooNews({ nope: 1 }, "AAPL", NOW), []);
  // tagged AAPL by Yahoo but the headline is about something else: dropped
  const wrap = { news: [{ title: "Bitcoin targets cut on AI threats", link: "https://finance.yahoo.com/b", providerPublishTime: sec("2026-12-05T13:00:00Z"), relatedTickers: ["AAPL"] }] };
  assert.deepEqual(parseYahooNews(wrap, "AAPL", NOW, nameWords("AAPL", "Apple Inc.")), []);
  // personal-finance chum is dropped even when it names the fund
  const chum = { news: [{ title: "At 63, he moves his 401(k) into the S&P 500", link: "https://finance.yahoo.com/c", providerPublishTime: sec("2026-12-05T13:00:00Z"), relatedTickers: ["SPY"] }] };
  assert.deepEqual(parseYahooNews(chum, "SPY", NOW, nameWords("SPY", null)), []);
  assert.deepEqual(parseYahooNews(null, "AAPL", NOW), []);
});

const entry = (form: string, updated: string, items = "", href = "https://www.sec.gov/Archives/edgar/data/1/x-index.htm") => `
<entry>
<category label="form type" scheme="https://www.sec.gov/" term="${form}"/>
<content type="text/xml"><filing-date>${updated.slice(0, 10)}</filing-date>${items ? `<items-desc>${items}</items-desc>` : ""}</content>
<link href="${href}" rel="alternate" type="text/html"/>
<title>${form} - something</title>
<updated>${updated}</updated>
</entry>`;

test("sec atom: keeps the filing kinds people care about, in plain words", () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
${entry("8-K", "2026-12-03T16:30:40-05:00", "items 2.02 and 9.01", "https://www.sec.gov/a/1")}
${entry("4", "2026-12-04T18:00:00-05:00", "", "https://www.sec.gov/a/2")}
${entry("4", "2026-12-02T18:00:00-05:00", "", "https://www.sec.gov/a/3")}
${entry("4", "2026-12-01T18:00:00-05:00", "", "https://www.sec.gov/a/4")}
${entry("10-Q", "2026-11-01T16:00:00-05:00", "", "https://www.sec.gov/a/5")}
${entry("S-8", "2026-12-01T16:00:00-05:00", "", "https://www.sec.gov/a/6")}
${entry("10-K", "2026-06-01T16:00:00-05:00", "", "https://www.sec.gov/a/7")}
${entry("8-K", "2026-12-01T16:00:00-05:00", "", "https://evil.example/a/8")}
</feed>`;
  const out = parseSecAtom(xml, "aapl", NOW);
  assert.deepEqual(out.map((n) => n.link), ["https://www.sec.gov/a/2", "https://www.sec.gov/a/1", "https://www.sec.gov/a/3", "https://www.sec.gov/a/5"]);
  assert.equal(out[1].title, "8-K: earnings results");
  assert.equal(out[0].title, "Insider trade report (Form 4)");
  assert.equal(out[3].title, "Quarterly report (10-Q)");
  assert.ok(out.every((n) => n.kind === "filing" && n.source === "SEC filing" && n.symbol === "AAPL"));
});

test("nameWords: the ticker, the plain company name and its first word", () => {
  assert.deepEqual(nameWords("aapl", "Apple Inc."), ["AAPL", "Apple"]);
  assert.deepEqual(nameWords("NVDA", "NVIDIA Corporation"), ["NVDA", "NVIDIA"]);
  assert.deepEqual(nameWords("AMZN", "Amazon.com, Inc."), ["AMZN", "Amazon com", "Amazon"]);
  assert.ok(nameWords("GOOGL", "Alphabet Inc.").includes("Google"));
  assert.ok(nameWords("SPY", "SPDR S&P 500").includes("S&P 500"));
  assert.ok(!nameWords("SPY", "SPDR S&P 500").includes("SPDR"));
  assert.deepEqual(nameWords("XYZ", null), ["XYZ"]);
});

test("filingTitle names 8-K items and falls back plainly", () => {
  assert.equal(filingTitle("8-K", "items 5.02"), "8-K: a leadership change");
  assert.equal(filingTitle("8-K", "items 1.01 and 2.02"), "8-K: earnings results and a major agreement");
  assert.equal(filingTitle("8-K", ""), "Company news filing (8-K)");
  assert.equal(filingTitle("10-K", ""), "Annual report (10-K)");
  assert.equal(filingTitle("SC 13D", ""), "Big stake report (SC 13D)");
});

test("mergeNews: newest first, drops repeated titles per ticker and repeated links", () => {
  const n = (symbol: string, title: string, link: string, at: number): NewsItem => ({ kind: "news", symbol, title, link, source: "X", at });
  const out = mergeNews(
    [
      [n("AAPL", "Apple up", "https://a/1", 3), n("AAPL", "Apple up!", "https://a/2", 2)],
      [n("MSFT", "Apple up", "https://a/1", 3), n("MSFT", "Old", "https://a/3", 1)],
    ],
    10,
  );
  assert.deepEqual(out.map((x) => `${x.symbol}:${x.link}`), ["AAPL:https://a/1", "MSFT:https://a/3"]);
  assert.equal(mergeNews([[n("A", "x", "https://a/9", 1), n("A", "y", "https://a/8", 2)]], 1).length, 1);
});

test("agoText", () => {
  assert.equal(agoText(0, NOW), "");
  assert.equal(agoText(NOW - 30_000, NOW), "1m ago");
  assert.equal(agoText(NOW - 3 * 3600_000, NOW), "3h ago");
  assert.equal(agoText(NOW - 3 * 864e5, NOW), "3d ago");
});

// ── Call It results night ──────────────────────────────────────────────────
import { parseShare, rankPlayers, recentOnly, shareQuery, toResult } from "../lib/callit";

test("callit results: who won and how the crowd did", () => {
  const big = toResult("AVGO:2026-12-10", { symbol: "AVGO", reportDay: "2026-12-10", movePct: 6.1 }, -8.3, { bigger: 30, smaller: 10 });
  assert.equal(big.won, "bigger");
  assert.equal(big.players, 40);
  assert.equal(big.rightPct, 75);
  const small = toResult("ADBE:2026-12-10", { symbol: "ADBE", reportDay: "2026-12-10", movePct: 7 }, 3.2, null);
  assert.equal(small.won, "smaller");
  assert.equal(small.rightPct, null);
  // exactly the priced-in move is not bigger
  assert.equal(toResult("X:2026-12-10", { symbol: "X", reportDay: "2026-12-10", movePct: 5 }, 5, null).won, "smaller");
});

test("callit results: newest first, old ones drop", () => {
  const r = (sym: string, d: string) => toResult(`${sym}:${d}`, { symbol: sym, reportDay: d, movePct: 5 }, 6, null);
  const out = recentOnly([r("OLD", "2026-10-01"), r("AAA", "2026-12-01"), r("BBB", "2026-12-04"), r("AAB", "2026-12-04")], NOW);
  assert.deepEqual(out.map((x) => x.symbol), ["AAB", "BBB", "AAA"]);
});

test("callit top 10: ranks by right calls, ties share a rank, finds me", () => {
  const s = (right: number, best: number, total: number) => ({ streak: 0, best, right, total });
  const all = [
    { pid: "a", s: s(5, 3, 6) },
    { pid: "b", s: s(7, 4, 9) },
    { pid: "c", s: s(5, 3, 6) },
    { pid: "d", s: s(5, 3, 8) },
    { pid: "z", s: s(0, 0, 4) },
  ];
  const { top, mine } = rankPlayers(all, "d", 3);
  assert.deepEqual(top.map((x) => `${x.pid}${x.rank}`), ["b1", "a2", "c2"]);
  assert.deepEqual(mine, { rank: 4, of: 4, s: s(5, 3, 8) });
  assert.equal(rankPlayers(all, "z").mine, null);
  assert.equal(rankPlayers(all, null).mine, null);
});

test("callit share link: round trip and refuses junk", () => {
  const ask = { symbol: "AVGO", reportDay: "2026-12-10", session: "after the close" as const, movePct: 6.14, pick: "bigger" as const };
  const q = Object.fromEntries(new URLSearchParams(shareQuery(ask)).entries());
  assert.deepEqual(parseShare(q), { ...ask, movePct: 6.1 });
  assert.equal(parseShare({ ...q, p: "maybe" }), null);
  assert.equal(parseShare({ ...q, m: "900" }), null);
  assert.equal(parseShare({ ...q, s: "<script>" }), null);
  assert.equal(parseShare({ ...q, d: "2026-1-1" }), null);
  assert.equal(parseShare({ ...q, x: "" })?.session, null);
});

// ── Big bets board ──────────────────────────────────────────────────────────
import { betLine, betTilt, bigMoney, bigUniverse, isBigBet, rankBigBets } from "../lib/big-bets";
import type { UnusualRow } from "../lib/unusual-options";

const row = (over: Partial<UnusualRow> = {}): UnusualRow => ({
  symbol: "NVDA",
  right: "C",
  strike: 150,
  expiry: "2026-12-18",
  dte: 13,
  volume: 12_000,
  oi: 3_000,
  volOi: 4,
  price: 3.5,
  premium: 4_200_000,
  moneyness: 0.08,
  why: "",
  ...over,
});

test("big bets: the filter keeps big, lopsided, not-same-day trades", () => {
  assert.equal(isBigBet(row()), true);
  assert.equal(isBigBet(row({ premium: 200_000 })), false, "under $250K");
  assert.equal(isBigBet(row({ dte: 1 })), false, "expires within two days");
  assert.equal(isBigBet(row({ premium: 400_000, volOi: 1.5 })), false, "not lopsided, not seven figures");
  assert.equal(isBigBet(row({ premium: 400_000, volOi: null, oi: 0 })), true, "brand-new position");
  assert.equal(isBigBet(row({ premium: 1_500_000, volOi: 1.2 })), true, "seven figures");
  assert.equal(isBigBet(row({ premium: null })), false);
  assert.equal(isBigBet(row({ moneyness: -0.3 })), false, "call deep in the money");
  assert.equal(isBigBet(row({ moneyness: -0.08 })), true, "call a little in the money");
  assert.equal(isBigBet(row({ right: "P", moneyness: 0.79 })), false, "put deep in the money");
  assert.equal(isBigBet(row({ right: "P", moneyness: -0.2 })), true, "put out of the money");
  assert.equal(isBigBet(row({ moneyness: null })), false, "no price to tell");
});

test("big bets: ranked by dollars, top 10, bars against the biggest", () => {
  const reads = [
    { symbol: "NVDA", ok: true as const, rows: [row(), row({ strike: 160, premium: 2_100_000 })], stamp: null, underlying: 139 },
    { symbol: "TSLA", ok: true as const, rows: [row({ symbol: "TSLA", right: "P", premium: 8_400_000 }), row({ symbol: "TSLA", dte: 0, premium: 9e6 })], stamp: null, underlying: 300 },
    { symbol: "XYZ", ok: false as const, reason: "down" },
  ];
  const out = rankBigBets(reads);
  assert.deepEqual(out.map((r) => `${r.symbol}${r.right}${r.premium}`), ["TSLAP8400000", "NVDAC4200000", "NVDAC2100000"]);
  assert.deepEqual(out.map((r) => r.bar), [100, 50, 25]);
  assert.equal(rankBigBets(reads, 1).length, 1);
  const tilt = betTilt(out);
  assert.equal(tilt.calls, 6_300_000);
  assert.equal(tilt.puts, 8_400_000);
  assert.equal(tilt.lean, "mixed");
  assert.equal(betTilt([]).lean, null);
});

test("big bets: plain sentence and money", () => {
  assert.equal(betLine(row()), "About $4.2M of NVDA $150 calls expiring Dec 18, 8% above the stock's price. That's 4.0× the contracts already open.");
  assert.match(betLine(row({ right: "P", oi: 0, volOi: null, moneyness: -0.004 })), /puts expiring Dec 18, right at the stock's price\. All new: none of these were open before\.$/);
  assert.match(betLine(row({ volOi: 1.1, moneyness: null })), /expiring Dec 18\. One of the biggest trades of the day\.$/);
  assert.equal(bigMoney(850_000), "$850K");
  assert.equal(bigMoney(12_400_000), "$12M");
  assert.equal(bigMoney(1_250_000_000), "$1.3B");
});

test("big bets: universe is the core list then big stocks, no repeats", () => {
  const u = bigUniverse();
  assert.equal(u.length, 30);
  assert.equal(u[0], "SPY");
  assert.equal(new Set(u).size, u.length);
});

test("parseSecSubmissions keeps known forms, recent ones, two insider reports, real links", () => {
  const day = (d: number) => new Date(NOW - d * 864e5).toISOString().slice(0, 10);
  const body = {
    cik: "0001045810",
    filings: {
      recent: {
        form: ["4", "4", "4", "8-K", "144", "10-Q", "8-K"],
        accessionNumber: ["0001-26-1", "0001-26-2", "0001-26-3", "0001045810-26-000101", "0001-26-5", "0001045810-26-000090", "0001-26-7"],
        primaryDocument: ["xslF345X05/wk-form4.xml", "a.xml", "b.xml", "nvda-8k.htm", "x.htm", "nvda-10q.htm", "old.htm"],
        filingDate: [day(1), day(2), day(3), day(4), day(5), day(10), day(90)],
        acceptanceDateTime: ["", "", "", "", "", "", ""],
        items: ["", "", "", "2.02,9.01", "", "", "5.02"],
      },
    },
  };
  const out = parseSecSubmissions(body, "nvda", NOW);
  assert.deepEqual(out.map((f) => f.form), ["4", "4", "8-K", "10-Q"]);
  assert.equal(out[0].symbol, "NVDA");
  assert.equal(out[0].link, "https://www.sec.gov/Archives/edgar/data/1045810/0001261/0001-26-1-index.htm");
  assert.equal(out[2].title, "8-K: earnings results");
  assert.equal(out[2].link, "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101/nvda-8k.htm");
  assert.deepEqual(parseSecSubmissions({}, "X", NOW), []);
});

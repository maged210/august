// NEWS TICKERS (revival/p4-news) — the pure headline → ticker matcher that
// replaced HomeBrief's TICKER_WHITELIST regex, the related-idea link, and the
// NewsList filter helpers. False-positive guards are half of this file on
// purpose: a chip on the wrong row is a claim the desk never made.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AMBIGUOUS_SYMBOLS,
  KNOWN_TICKERS,
  bookSymbol,
  chipHref,
  filterByTicker,
  isShouted,
  matchTickers,
  relatedIdeaFor,
  tagHeadlines,
  tickerCounts,
} from "../lib/news-tickers";

// the exact list TICKER_WHITELIST carried before p4-news
const OLD_WHITELIST =
  "AAPL MSFT AMZN GOOGL NVDA META PLTR CRM AMD AVGO MU SMCI JPM GS BAC WFC XOM CVX OXY SLB WMT MCD NKE SBUX LLY UNH PFE MRK COIN MSTR HOOD RIOT TSLA GME AFRM UPST SPY QQQ BTC ETH NQ ES VIX".split(
    " ",
  );

test("KNOWN_TICKERS keeps every symbol the old whitelist matched", () => {
  for (const s of OLD_WHITELIST) assert.ok(KNOWN_TICKERS.includes(s), s);
});

test("bare symbols in a sentence-case headline still match (whitelist parity)", () => {
  for (const s of OLD_WHITELIST) {
    if (AMBIGUOUS_SYMBOLS.has(s)) continue;
    assert.deepEqual(matchTickers(`Traders pile into ${s} after the close`), [s], s);
  }
});

test("company names map to their tickers", () => {
  const cases: [string, string[]][] = [
    ["Nvidia slides 3% as chip export rules tighten", ["NVDA"]],
    ["Apple unveils new iPhone lineup", ["AAPL"]],
    ["Tesla deliveries beat estimates", ["TSLA"]],
    ["Nvidia's guidance lifts the Nasdaq", ["NVDA"]],
    ["NVIDIA and Microsoft extend AI partnership", ["NVDA", "MSFT"]],
    ["Goldman Sachs raises its S&P target", ["GS"]],
    ["McDonald’s same-store sales disappoint", ["MCD"]],
    ["Bitcoin tops $100,000 as ETF inflows surge", ["BTC"]],
    ["Bank of America and Wells Fargo lead banks higher", ["BAC", "WFC"]],
    ["Google parent Alphabet faces antitrust remedy", ["GOOGL"]],
    ["Boeing shares jump on new orders", ["BA"]],
  ];
  for (const [title, want] of cases) assert.deepEqual(matchTickers(title), want, title);
});

test("order of first appearance, de-duplicated across cashtag/bare/name", () => {
  assert.deepEqual(matchTickers("Tesla and $NVDA rally; TSLA up 4%, Nvidia up 2%"), ["TSLA", "NVDA"]);
});

test("FALSE-POSITIVE GUARD: a bare 'AI' or 'ON' never matches, even if the book holds them", () => {
  const book = ["AI", "ON", "NOW", "IT"];
  assert.deepEqual(matchTickers("AI spending boom lifts chip stocks", book), []);
  assert.deepEqual(matchTickers("Stocks turn risk ON after Fed holds", book), []);
  assert.deepEqual(matchTickers("IT budgets shrink as CEO confidence fades", book), []);
  assert.deepEqual(matchTickers("Buy NOW or wait for the dip?", book), []);
  // a cashtag is explicit, so it does match
  assert.deepEqual(matchTickers("$AI jumps on new contract", book), ["AI"]);
  assert.deepEqual(matchTickers("$ON beats on auto chips", book), ["ON"]);
});

test("FALSE-POSITIVE GUARD: common abbreviations and macro words chip nothing", () => {
  for (const title of [
    "CPI comes in hot, GDP revised lower",
    "The Fed holds rates; US dollar firms",
    "IPO market reopens as EV makers raise cash",
    "UK and EU agree on trade terms",
  ]) {
    assert.deepEqual(matchTickers(title), [], title);
  }
});

test("FALSE-POSITIVE GUARD: lower-case and title-case words are not tickers", () => {
  assert.deepEqual(matchTickers("Protesters riot outside the capitol"), []);
  assert.deepEqual(matchTickers("Riot police clear the square"), []);
  assert.deepEqual(matchTickers("A coin flip for the Fed"), []);
  assert.deepEqual(matchTickers("Spy agency warns on chip smuggling"), []);
  assert.deepEqual(matchTickers("The meta-narrative of this rally"), []);
});

test("FALSE-POSITIVE GUARD: known name collisions", () => {
  assert.deepEqual(matchTickers("Big Apple office vacancies hit a record"), []);
  assert.deepEqual(matchTickers("Amazon rainforest deforestation slows"), []);
  assert.deepEqual(matchTickers("Apple pie prices climb with inflation"), []);
});

test("FALSE-POSITIVE GUARD: symbols inside longer words or dotted names don't match", () => {
  assert.deepEqual(matchTickers("ESG funds see outflows"), []); // ES inside ESG
  assert.deepEqual(matchTickers("GSE reform back on the agenda"), []); // GS inside GSE
  assert.deepEqual(matchTickers("Teslas everywhere"), []);
  assert.deepEqual(matchTickers("Muni bonds rally"), []);
});

test("FALSE-POSITIVE GUARD: a SHOUTED headline matches no bare symbols, names still do", () => {
  assert.ok(isShouted("STOCKS RIOT AS COIN TOSS DECIDES THE SPY GAME"));
  assert.deepEqual(matchTickers("STOCKS RIOT AS COIN TOSS DECIDES THE SPY GAME"), []);
  assert.deepEqual(matchTickers("BREAKING: NVIDIA EARNINGS BLOW PAST ESTIMATES"), ["NVDA"]);
  assert.ok(!isShouted("NVDA slides as AMD gains"));
});

test("live-book instruments join the known set; free-form instruments are ignored", () => {
  assert.deepEqual(matchTickers("ARM rallies on licensing deal"), []);
  assert.deepEqual(matchTickers("ARM rallies on licensing deal", ["ARM"]), ["ARM"]);
  assert.deepEqual(matchTickers("BRK.B slips after annual letter", ["brk.b"]), ["BRK.B"]);
  assert.equal(bookSymbol("Nasdaq futures"), null);
  assert.equal(bookSymbol(" nq "), "NQ");
  assert.deepEqual(matchTickers("Nasdaq futures slip", ["Nasdaq futures"]), []);
});

test("empty input is empty", () => {
  assert.deepEqual(matchTickers(""), []);
});

const BOOK = [
  { id: "i1", instrument: "NVDA", updatedAt: 100 },
  { id: "i2", instrument: "nvda", updatedAt: 300 },
  { id: "i3", instrument: "TSLA", updatedAt: 50 },
  { id: "i4", instrument: "Nasdaq futures", updatedAt: 999 },
];

test("relatedIdeaFor: first matched ticker in the book; newest idea on it wins", () => {
  assert.deepEqual(relatedIdeaFor(["AAPL", "NVDA", "TSLA"], BOOK), { id: "i2", ticker: "NVDA" });
  assert.deepEqual(relatedIdeaFor(["TSLA"], BOOK), { id: "i3", ticker: "TSLA" });
  assert.equal(relatedIdeaFor(["AAPL"], BOOK), undefined);
  assert.equal(relatedIdeaFor([], BOOK), undefined);
});

test("tagHeadlines: adds tickers; related fields are ABSENT (no key) when none", () => {
  const rows = [
    { title: "Nvidia slides 3%", link: "https://x/a", publisher: "CNBC", publishedAt: 1 },
    { title: "Oil steadies after OPEC+ surprise", link: "https://x/b", publisher: "CNBC", publishedAt: 2 },
    { title: "Apple hits a record", link: "https://x/c", publisher: "CNBC", publishedAt: 3 },
  ];
  const tagged = tagHeadlines(rows, BOOK);
  assert.deepEqual(tagged[0].tickers, ["NVDA"]);
  assert.equal(tagged[0].relatedIdeaId, "i2");
  assert.equal(tagged[0].relatedTicker, "NVDA");
  assert.deepEqual(tagged[1].tickers, []);
  assert.ok(!("relatedIdeaId" in tagged[1]) && !("relatedTicker" in tagged[1]));
  assert.deepEqual(tagged[2].tickers, ["AAPL"]);
  assert.ok(!("relatedIdeaId" in tagged[2]));
  // backward compatible: the original fields ride unchanged, input not mutated
  assert.equal(tagged[0].publisher, "CNBC");
  assert.equal(tagged[0].link, "https://x/a");
  assert.ok(!("tickers" in rows[0]));
});

test("tagHeadlines with no book still tags from the maintained list", () => {
  const [t] = tagHeadlines([{ title: "Tesla deliveries beat" }]);
  assert.deepEqual(t.tickers, ["TSLA"]);
  assert.ok(!("relatedIdeaId" in t));
});

test("filterByTicker / tickerCounts drive the NewsList filter", () => {
  const rows = [{ tickers: ["NVDA", "AMD"] }, { tickers: ["NVDA"] }, { tickers: [] }, {}];
  assert.equal(filterByTicker(rows, null).length, 4);
  assert.equal(filterByTicker(rows, "nvda").length, 2);
  assert.equal(filterByTicker(rows, "AMD").length, 1);
  assert.equal(filterByTicker(rows, "TSLA").length, 0);
  assert.deepEqual(tickerCounts(rows), [
    { ticker: "NVDA", count: 2 },
    { ticker: "AMD", count: 1 },
  ]);
});

test("chipHref: related idea deep link, else the terminal on the symbol", () => {
  assert.equal(chipHref("NVDA", "i2"), "/?view=terminal&idea=live%3Ai2");
  assert.equal(chipHref("NVDA"), "/?view=terminal&ticker=NVDA");
  assert.equal(chipHref("BRK.B"), "/?view=terminal&ticker=BRK.B");
});

// REVIVAL P20 — My news: Yahoo search news + SEC EDGAR filings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { filingTitle, parseSecAtom, parseYahooNews } from "../lib/ticker-news";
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
  const out = parseYahooNews(body, "aapl", NOW);
  assert.deepEqual(out.map((n) => n.link), ["https://finance.yahoo.com/a1", "https://finance.yahoo.com/a3"]);
  assert.equal(out[0].title, "Apple & the iPhone");
  assert.equal(out[0].source, "Reuters");
  assert.equal(out[1].source, "Yahoo Finance");
  assert.equal(out[0].symbol, "AAPL");
  assert.deepEqual(parseYahooNews({ nope: 1 }, "AAPL", NOW), []);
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

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCurrentFeed, parseSearchIndex, parseForm4, rankBuys, tidyName, INSIDER_MIN_USD } from "../lib/insiders";
import { MACRO_SERIES, parseObservations, readMacro } from "../lib/fred";

const ENTRY = (acc: string, cik: string, role: string, form = "4") => `<entry>
<title>${form} - Example Co (${cik}) (${role})</title>
<link rel="alternate" type="text/html" href="https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, "")}/${acc}-index.htm"/>
<summary type="html"> &lt;b&gt;Filed:&lt;/b&gt; 2026-12-08 &lt;b&gt;AccNo:&lt;/b&gt; ${acc}</summary>
<updated>2026-12-08T11:30:01-05:00</updated>
<category scheme="https://www.sec.gov/" label="form type" term="${form}"/>
<id>urn:tag:sec.gov,2008:accession-number=${acc}</id>
</entry>`;

test("P24: EDGAR latest-filings feed → one Form 4 per accession, other forms dropped", () => {
  const xml = `<feed>${ENTRY("0001-26-000001", "111", "Issuer")}${ENTRY("0001-26-000001", "222", "Reporting")}${ENTRY("0001-26-000002", "333", "Issuer", "8-K")}${ENTRY("0001-26-000003", "444", "Issuer")}</feed>`;
  const f = parseCurrentFeed(xml);
  assert.equal(f.length, 2);
  assert.deepEqual(f.map((x) => x.acc), ["0001-26-000001", "0001-26-000003"]);
  assert.equal(f[0].cik, "111");
  assert.equal(f[0].filedAt, Date.parse("2026-12-08T11:30:01-05:00"));
});

const TX = (code: string, shares: string, price: string, ad = "A", date = "2026-12-05") => `<nonDerivativeTransaction>
<securityTitle><value>Common Stock</value></securityTitle>
<transactionDate><value>${date}</value></transactionDate>
<transactionCoding><transactionFormType>4</transactionFormType><transactionCode>${code}</transactionCode><equitySwapInvolved>0</equitySwapInvolved></transactionCoding>
<transactionAmounts><transactionShares><value>${shares}</value></transactionShares><transactionPricePerShare><value>${price}</value><footnoteId id="F1"/></transactionPricePerShare><transactionAcquiredDisposedCode><value>${ad}</value></transactionAcquiredDisposedCode></transactionAmounts>
</nonDerivativeTransaction>`;
const DOC = (txs: string, owner = "<isDirector>0</isDirector><isOfficer>1</isOfficer><officerTitle>Chief Executive Officer</officerTitle>") => `<SEC-DOCUMENT>header
<XML>
<?xml version="1.0"?>
<ownershipDocument>
<issuer><issuerCik>0000111</issuerCik><issuerName>Example Co</issuerName><issuerTradingSymbol>exm</issuerTradingSymbol></issuer>
<reportingOwner><reportingOwnerId><rptOwnerCik>222</rptOwnerCik><rptOwnerName>SMITH JANE A</rptOwnerName></reportingOwnerId>
<reportingOwnerRelationship>${owner}</reportingOwnerRelationship></reportingOwner>
<nonDerivativeTable>${txs}</nonDerivativeTable>
</ownershipDocument>
</XML></SEC-DOCUMENT>`;
const F = { filedAt: 1, link: "https://www.sec.gov/x-index.htm" };

test("P24: a Form 4 open-market purchase is kept, summed, with who and role", () => {
  const b = parseForm4(DOC(TX("P", "1,000", "50.00") + TX("P", "500", "56.00", "A", "2026-12-06")), F);
  assert.ok(b);
  assert.equal(b.symbol, "EXM");
  assert.equal(b.who, "Jane A Smith");
  assert.equal(b.role, "Chief Executive Officer");
  assert.equal(b.shares, 1500);
  assert.equal(b.value, 78_000);
  assert.equal(b.price, 52);
  assert.equal(b.tradedOn, "2026-12-06");
});

test("P24: sales, grants and small buys are not insider buys", () => {
  assert.equal(parseForm4(DOC(TX("S", "10000", "50", "D")), F), null);
  assert.equal(parseForm4(DOC(TX("A", "10000", "0")), F), null);
  assert.equal(parseForm4(DOC(TX("P", "100", "50")), F), null); // $5,000 < the floor
  assert.ok(INSIDER_MIN_USD === 25_000);
  assert.equal(parseForm4("no xml here", F), null);
  const dir = parseForm4(DOC(TX("P", "1000", "40"), "<isDirector>1</isDirector>"), F);
  assert.equal(dir?.role, "Director");
});

test("P24: names read first-name first; funds keep their name; ranking merges one person", () => {
  assert.equal(tidyName("DOE JOHN"), "John Doe");
  assert.equal(tidyName("Berkshire Hathaway Inc"), "Berkshire Hathaway Inc");
  const a = { symbol: "A", company: "", who: "X", role: "", shares: 100, price: 10, value: 1000, tradedOn: "2026-12-01", filedAt: 1, link: "" };
  const r = rankBuys([a, { ...a, value: 3000, shares: 100, tradedOn: "2026-12-03" }, { ...a, who: "Y", value: 2500 }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].who, "X");
  assert.equal(r[0].value, 4000);
  assert.equal(r[0].tradedOn, "2026-12-03");
});

test("P24: FRED observations → latest value and the one before; missing values skipped", () => {
  const s = MACRO_SERIES.find((x) => x.id === "DGS10")!;
  const row = parseObservations({ observations: [{ date: "2026-12-07", value: "." }, { date: "2026-12-05", value: "4.97" }, { date: "2026-12-04", value: "5.0" }] }, s);
  assert.deepEqual([row?.value, row?.prior, row?.date], [4.97, 5, "2026-12-05"]);
  assert.equal(parseObservations({}, s), null);
});

test("P24: FRED is off and calls nothing until its key is set", async () => {
  const had = process.env.FRED_API_KEY;
  delete process.env.FRED_API_KEY;
  const r = await readMacro();
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.configured, false);
  if (had !== undefined) process.env.FRED_API_KEY = had;
});

test("P24b: SEC filing search index → Form 4s only, with the XML file and index link", () => {
  const hit = (id: string, adsh: string, form = "4", ciks = ["0002150506", "0001935979"]) => ({ _id: id, _source: { ciks, form, adsh, file_date: "2026-12-08" } });
  const body = {
    hits: {
      hits: [
        hit("0002150506-26-000007:wk-form4_1796731102.xml", "0002150506-26-000007"),
        hit("0002150506-26-000007:wk-form4_1796731102.xml", "0002150506-26-000007"),
        hit("0001-26-000002:doc.htm", "0000000001-26-000002", "424B2"),
        hit("0001753926-26-002351:form4.xml", "0001753926-26-002351"),
        hit("bad:form4.xml", "not-an-accession"),
      ],
    },
  };
  const f = parseSearchIndex(body);
  assert.equal(f.length, 2);
  assert.equal(f[0].cik, "2150506");
  assert.equal(f[0].file, "wk-form4_1796731102.xml");
  assert.equal(f[0].link, "https://www.sec.gov/Archives/edgar/data/2150506/000215050626000007/0002150506-26-000007-index.htm");
  assert.equal(f[0].filedAt, Date.parse("2026-12-08"));
  assert.deepEqual(parseSearchIndex({}), []);
  assert.deepEqual(parseSearchIndex(null), []);
});

test("P24c: FRED key is tidied before use", async () => {
  const { fredKey } = await import("../lib/fred");
  assert.equal(fredKey(' "ABCdef0123456789ABCDEF0123456789" \n'), "abcdef0123456789abcdef0123456789");
  assert.equal(fredKey(undefined), "");
});

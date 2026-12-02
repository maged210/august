// REVIVAL P9 — CONGRESS TRADE FILINGS, from the official, free, keyless source:
// the U.S. House Clerk's yearly financial-disclosure index,
//   https://disclosures-clerk.house.gov/public_disc/financial-pdfs/{YEAR}FD.zip
// a zip holding one XML file that lists every filing. Filing type "P" is a
// Periodic Transaction Report (PTR) — the STOCK Act disclosure of a member's
// trades. Each PTR's own document is a PDF at
//   https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/{YEAR}/{DocID}.pdf
//
// WHAT THIS SHOWS: who filed a trade report and when, with a link to the
// official filing. WHAT IT DOESN'T (yet): the tickers and amounts inside each
// PDF — reading those needs PDF text extraction, a later step. The Senate's
// disclosure site requires accepting terms before searching, so it is left
// out (the owner's standing rule: no accepting terms on his behalf).
//
// PURE: readZipEntries, parseFdIndex, latestPtrs. The fetch is cached 6 hours.

import { inflateRawSync } from "node:zlib";

const BASE = "https://disclosures-clerk.house.gov/public_disc";
export const CONGRESS_SOURCE = "U.S. House Clerk financial disclosures";
export const CONGRESS_TIMEOUT_MS = 12_000;
export const CONGRESS_TTL_MS = 6 * 3_600_000;
export const CONGRESS_FAIL_TTL_MS = 5 * 60_000;

export type PtrFiling = {
  name: string;
  /** e.g. "CA11" */
  district: string;
  /** YYYY-MM-DD */
  filed: string;
  docId: string;
  year: number;
  url: string;
};

/** PURE. A zip buffer → its entries (name + inflated bytes). Handles stored
 *  (0) and deflated (8) entries via the central directory. Throws on a body
 *  that isn't a zip. */
export function readZipEntries(buf: Buffer): { name: string; data: Buffer }[] {
  const EOCD = 0x06054b50;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("bad local header");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    if (method === 0) out.push({ name, data: Buffer.from(raw) });
    else if (method === 8) out.push({ name, data: inflateRawSync(raw) });
  }
  return out;
}

function tag(block: string, t: string): string {
  const m = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(block);
  return m ? m[1].replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"').trim() : "";
}

/** PURE. "11/25/2026" → "2026-11-25", else "" */
export function usDate(s: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (!m) return "";
  return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/** PURE. The index XML → the PTR filings it lists (type "P" only). */
export function parseFdIndex(xml: string): PtrFiling[] {
  const out: PtrFiling[] = [];
  const re = /<Member>([\s\S]*?)<\/Member>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const b = m[1];
    if (tag(b, "FilingType") !== "P") continue;
    const docId = tag(b, "DocID");
    const year = Number(tag(b, "Year"));
    const filed = usDate(tag(b, "FilingDate"));
    if (!/^\d{5,12}$/.test(docId) || !Number.isInteger(year) || !filed) continue;
    const name = [tag(b, "Prefix"), tag(b, "First"), tag(b, "Last"), tag(b, "Suffix")].filter(Boolean).join(" ");
    if (!name) continue;
    out.push({ name, district: tag(b, "StateDst"), filed, docId, year, url: `${BASE}/ptr-pdfs/${year}/${docId}.pdf` });
  }
  return out;
}

/** PURE. Newest filings first (ties by DocID, which rises with time). */
export function latestPtrs(rows: readonly PtrFiling[], max = 25): PtrFiling[] {
  return [...rows].sort((a, b) => b.filed.localeCompare(a.filed) || Number(b.docId) - Number(a.docId)).slice(0, max);
}

/** PURE. The index years worth reading at `now`: this year, plus last year in
 *  January (a new year's index starts nearly empty). */
export function indexYears(now: number): number[] {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  return d.getUTCMonth() === 0 ? [y, y - 1] : [y];
}

export type CongressRead = { ok: true; rows: PtrFiling[]; fetchedAt: number } | { ok: false; reason: string };

let cache: { exp: number; read: CongressRead } | null = null;

async function fetchYear(year: number): Promise<PtrFiling[]> {
  const res = await fetch(`${BASE}/financial-pdfs/${year}FD.zip`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; AUGUST/1.0)" },
    cache: "no-store",
    signal: AbortSignal.timeout(CONGRESS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const xml = readZipEntries(buf).find((e) => e.name.toLowerCase().endsWith(".xml"));
  if (!xml) throw new Error("no index in the zip");
  return parseFdIndex(xml.data.toString("utf8"));
}

/** The latest House trade filings. Cached; never throws. */
export async function readCongressFilings(now: number = Date.now()): Promise<CongressRead> {
  if (cache && cache.exp > now) return cache.read;
  let read: CongressRead;
  try {
    const lists = await Promise.all(indexYears(now).map(fetchYear));
    read = { ok: true, rows: latestPtrs(lists.flat(), 40), fetchedAt: now };
  } catch (e) {
    console.error("[congress]", e instanceof Error ? `${e.name}: ${e.message}` : e);
    read = { ok: false, reason: "the House disclosure index couldn't be read" };
  }
  cache = { exp: now + (read.ok ? CONGRESS_TTL_MS : CONGRESS_FAIL_TTL_MS), read };
  return read;
}

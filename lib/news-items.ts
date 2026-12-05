// REVIVAL P20 — the shape of a My news item and the pure helpers the client
// card shares with the server read (lib/ticker-news). No server imports here.

import type { SourceFailure } from "@/lib/wire";

export type NewsKind = "news" | "filing";

export type NewsItem = {
  kind: NewsKind;
  symbol: string;
  title: string;
  link: string;
  /** publisher for news; "SEC filing" for filings */
  source: string;
  /** epoch ms; 0 when the source gave no usable time (sorts last) */
  at: number;
  /** filings only: the form type, e.g. "8-K" */
  form?: string;
};

export type TickerNewsRow =
  | { symbol: string; ok: true; items: NewsItem[]; failed: SourceFailure[] }
  | { symbol: string; ok: false; reason: string };

/** PURE. Merge lists newest first, drop repeats (same link or same title), cap. */
export function mergeNews(lists: NewsItem[][], max: number): NewsItem[] {
  const seen = new Set<string>();
  const out: NewsItem[] = [];
  for (const n of lists.flat().sort((a, b) => b.at - a.at)) {
    const key = n.kind === "filing" ? n.link : n.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const k2 = `${n.symbol}|${key}`;
    if (seen.has(k2) || seen.has(`*|${n.link}`)) continue;
    seen.add(k2);
    seen.add(`*|${n.link}`);
    out.push(n);
    if (out.length >= max) break;
  }
  return out;
}

/** PURE. "12m ago", "3h ago", "2d ago". */
export function agoText(at: number, now: number): string {
  if (!at) return "";
  const m = Math.max(0, Math.round((now - at) / 60_000));
  if (m < 60) return `${Math.max(1, m)}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}


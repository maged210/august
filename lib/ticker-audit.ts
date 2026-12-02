// REVIVAL P0 — ticker audit. Read-only: it never writes, never deletes.
//
// WHY SPCE (for SpaceX) AND CAR (for Carrier) PASSED. The extraction gate in
// lib/transcripts compares the resolved company against the company the
// speaker NAMED. When the extractor wrote a ticker but no spoken name,
// compareNames treats the absence as "agree" (there was no claim to
// contradict), and isUntradeableSubject("") is false — so "SPCE" resolved to
// Virgin Galactic and "CAR" to Avis with nothing to check them against. The
// thesis text still names the real subject, though. This audit reads it.

import { foldName, isUntradeableSubject, namesAgree, rawName } from "./symbol-check";

export type TickerAuditVerdict = "ok" | "private_company" | "name_mismatch" | "unresolved" | "unavailable";

export type TickerAuditRow = {
  id: string;
  status: string;
  instrument: string;
  resolvedName: string;
  verdict: TickerAuditVerdict;
  detail: string;
};

const WORD_MIN = 4;

/** PURE. Does the thesis text name the resolved company or its ticker? */
export function thesisNamesResolved(thesis: string, symbol: string, resolvedName: string): boolean {
  const text = ` ${rawName(thesis)} `;
  const sym = rawName(symbol);
  if (sym && text.includes(` ${sym} `)) return true;
  const folded = foldName(resolvedName);
  if (!folded) return true; // nothing to compare: not a disagreement
  if (namesAgree(thesis, resolvedName)) return true;
  return folded.split(" ").some((w) => w.length >= WORD_MIN && text.includes(` ${w} `));
}

/** PURE. Judge one idea from its thesis and what the symbol resolved to.
 *  `resolvedName` is "" with `resolved` false when the symbol does not exist. */
export function judgeTicker(input: {
  instrument: string;
  thesis: string;
  resolved: boolean | "unavailable";
  resolvedName: string;
}): { verdict: TickerAuditVerdict; detail: string } {
  const { instrument, thesis, resolved, resolvedName } = input;
  // A private company named anywhere in the thesis is the SpaceX case.
  const words = rawName(thesis).split(" ");
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 3 && i + n <= words.length; n++) {
      const phrase = words.slice(i, i + n).join(" ");
      if (isUntradeableSubject(phrase)) {
        return { verdict: "private_company", detail: `thesis is about ${phrase}, which is not publicly traded` };
      }
    }
  }
  if (resolved === "unavailable") return { verdict: "unavailable", detail: "quote source did not answer; try again" };
  if (!resolved) return { verdict: "unresolved", detail: `${instrument} does not resolve to a listed instrument` };
  if (!thesisNamesResolved(thesis, instrument, resolvedName)) {
    return {
      verdict: "name_mismatch",
      detail: `${instrument} is ${resolvedName}, and the thesis never names it`,
    };
  }
  return { verdict: "ok", detail: "" };
}

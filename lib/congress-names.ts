// P21 polish — how a House member reads on the Congress card. Pure and
// client-safe (no imports): the House index gives names with titles and odd
// spacing ("Hon. John J Mr McGuire III") and districts as "CA16" / "WY00".

const TITLES = new Set(["hon", "hon.", "mr", "mr.", "mrs", "mrs.", "ms", "ms.", "dr", "dr."]);

/** "Hon. John J Mr McGuire III" → "John J McGuire III" */
export function memberName(raw: string): string {
  const words = raw.replace(/\s+/g, " ").trim().split(" ");
  const kept = words.filter((w) => !TITLES.has(w.toLowerCase()));
  return (kept.length ? kept : words).join(" ");
}

/** "CA16" → "CA-16", "WY00" → "WY at-large"; anything else passes through */
export function memberDistrict(raw: string): string {
  const m = /^([A-Z]{2})\s*-?\s*(\d{1,2})$/.exec(raw.trim().toUpperCase());
  if (!m) return raw.trim();
  const n = Number(m[2]);
  return n === 0 ? `${m[1]} at-large` : `${m[1]}-${n}`;
}

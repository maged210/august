// REVIVAL P22 — TESTER FEEDBACK. "Would you pay for August?" One answer per
// device: which extras they'd pay for, a rough monthly price, and one optional
// line. PURE: the lists, the validator and the tally, so the tests pin them.

export const FEEDBACK_FEATURES = [
  { id: "radar", label: "Radar push alerts on my tickers" },
  { id: "slips", label: "Every options slip, not just the top few" },
  { id: "bigbets", label: "The full Big bets board" },
  { id: "mynews", label: "My news for every ticker I follow" },
  { id: "ask", label: "More Ask August answers, on a smarter AI" },
  { id: "widget", label: "A home-screen widget" },
] as const;

export const FEEDBACK_PRICES = [
  { id: "free", label: "Only if it's free" },
  { id: "5", label: "$4.99 a month" },
  { id: "10", label: "$9.99 a month" },
  { id: "15", label: "$14.99+ a month" },
] as const;

export type FeatureId = (typeof FEEDBACK_FEATURES)[number]["id"];
export type PriceId = (typeof FEEDBACK_PRICES)[number]["id"];
export type FeedbackAnswer = { features: FeatureId[]; price: PriceId; note: string; at: number };

export const NOTE_MAX = 280;
const FEATURE_IDS = new Set<string>(FEEDBACK_FEATURES.map((f) => f.id));
const PRICE_IDS = new Set<string>(FEEDBACK_PRICES.map((p) => p.id));

/** PURE. A request body → a clean answer, or null when it isn't one. */
export function cleanAnswer(body: unknown, now: number = Date.now()): FeedbackAnswer | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { features?: unknown; price?: unknown; note?: unknown };
  if (typeof b.price !== "string" || !PRICE_IDS.has(b.price)) return null;
  const raw = Array.isArray(b.features) ? b.features : [];
  const features = [...new Set(raw.filter((f): f is FeatureId => typeof f === "string" && FEATURE_IDS.has(f)))];
  const note = typeof b.note === "string" ? b.note.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) : "";
  return { features, price: b.price as PriceId, note, at: now };
}

export type FeedbackTally = {
  answers: number;
  features: Record<FeatureId, number>;
  prices: Record<PriceId, number>;
  /** answers that picked any paid price */
  wouldPay: number;
  notes: { note: string; at: number }[];
};

/** PURE. Every stored answer → counts, newest notes first (20 at most). */
export function tallyAnswers(all: FeedbackAnswer[]): FeedbackTally {
  const features = Object.fromEntries(FEEDBACK_FEATURES.map((f) => [f.id, 0])) as Record<FeatureId, number>;
  const prices = Object.fromEntries(FEEDBACK_PRICES.map((p) => [p.id, 0])) as Record<PriceId, number>;
  let wouldPay = 0;
  for (const a of all) {
    for (const f of a.features) if (f in features) features[f] += 1;
    if (a.price in prices) prices[a.price] += 1;
    if (a.price !== "free") wouldPay += 1;
  }
  const notes = all
    .filter((a) => a.note)
    .sort((x, y) => y.at - x.at)
    .slice(0, 20)
    .map((a) => ({ note: a.note, at: a.at }));
  return { answers: all.length, features, prices, wouldPay, notes };
}

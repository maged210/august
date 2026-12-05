// REVIVAL P20 — a shared Call It result, checked on the server. The link
// carries the ticker, the report day, the move the card priced in and the
// player's pick; August reads the stock's real reaction from Yahoo and says
// whether the pick was right. When August stored the card (the live app does
// for every pick), the stored priced-in move wins over the link's.
import { getDailyBars } from "@/lib/markets";
import { cardId, gradeCall, parseShare, reactionMove, type CallPick, type ShareAsk } from "@/lib/callit";
import { storedMeta } from "@/lib/callit-store";

export type ShareView =
  | { state: "graded"; ask: ShareAsk; actualPct: number; right: boolean; won: CallPick; checked: boolean }
  | { state: "waiting"; ask: ShareAsk; checked: boolean }
  | { state: "bad" };

export async function readShare(q: { s?: string; d?: string; x?: string; m?: string; p?: string }, now = Date.now()): Promise<ShareView> {
  const asked = parseShare(q);
  if (!asked) return { state: "bad" };
  const meta = await storedMeta(cardId(asked.symbol, asked.reportDay)).catch(() => null);
  const ask: ShareAsk = meta ? { ...asked, movePct: meta.movePct, session: meta.session } : asked;
  const checked = !!meta;
  const bars = await getDailyBars(ask.symbol).catch(() => []);
  const m = reactionMove(bars, ask.reportDay, ask.session, now);
  if (!m) return { state: "waiting", ask, checked };
  const won: CallPick = Math.abs(m.pct) > ask.movePct ? "bigger" : "smaller";
  return { state: "graded", ask, actualPct: m.pct, right: gradeCall(ask.pick, ask.movePct, m.pct), won, checked };
}

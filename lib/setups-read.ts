// REVIVAL P11 — the network half of lib/setups: read the fixed universe's
// daily bars from Yahoo (cached 5 min per symbol in lib/markets) and run the
// screen. A Yahoo outage is a named failure, never an empty screen.
// On preview only, made-up SAMPLE ideas follow the real screen (lib/samples).
import { getDailyBars } from "./markets";
import { screenSetups, SETUP_UNIVERSE, type Setup } from "./setups";
import { samplesFor, samplesOn, SAMPLE_SYMBOLS } from "./samples";
import { wireDown, wireOk, type WireRead } from "./wire";

export async function readSetups(env: Record<string, string | undefined> = process.env): Promise<WireRead<Setup>> {
  const got = await Promise.all(SETUP_UNIVERSE.map(async (sym) => ({ sym, bars: await getDailyBars(sym) })));
  const answered = got.filter((g) => g.bars.length > 0);
  if (!answered.length) return wireDown("Yahoo's daily prices didn't answer");
  const missed = got.length - answered.length;
  const rows = screenSetups(answered);
  if (samplesOn(env)) {
    const bySym = new Map(answered.map((g) => [g.sym, g.bars]));
    const pool = SAMPLE_SYMBOLS.map((sym) => ({ sym, bars: bySym.get(sym) ?? [] }));
    rows.push(...samplesFor(pool, new Set(rows.map((r) => r.sym))));
  }
  return wireOk(
    rows,
    missed ? [{ source: "Yahoo daily prices", reason: `${missed} of ${got.length} symbols didn't answer` }] : [],
  );
}

// REVIVAL P11 — the network half of lib/setups: read the fixed universe's
// daily bars from Yahoo (cached 5 min per symbol in lib/markets) and run the
// screen. A Yahoo outage is a named failure, never an empty screen.
import { getDailyBars } from "./markets";
import { screenSetups, SETUP_UNIVERSE, type Setup } from "./setups";
import { wireDown, wireOk, type WireRead } from "./wire";

export async function readSetups(): Promise<WireRead<Setup>> {
  const got = await Promise.all(SETUP_UNIVERSE.map(async (sym) => ({ sym, bars: await getDailyBars(sym) })));
  const answered = got.filter((g) => g.bars.length > 0);
  if (!answered.length) return wireDown("Yahoo's daily prices didn't answer");
  const missed = got.length - answered.length;
  return wireOk(
    screenSetups(answered),
    missed ? [{ source: "Yahoo daily prices", reason: `${missed} of ${got.length} symbols didn't answer` }] : [],
  );
}

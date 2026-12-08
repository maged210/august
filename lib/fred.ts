// REVIVAL P24 — RATES AND THE ECONOMY, from FRED (St. Louis Fed). Free, needs a
// free key (FRED_API_KEY). Off until the key is set: nothing shows and nothing
// is called. FRED's terms allow use in an app, paid or not, with this notice
// shown and a link to their terms. We use only series from the Fed, the
// Treasury and the Bureau of Labor Statistics, which carry no copyright notice
// (FRED asks for permission only for series marked "Copyright").

export const FRED_NOTICE = "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.";
export const FRED_TERMS_URL = "https://fred.stlouisfed.org/docs/api/terms_of_use.html";

export type MacroSeries = { id: string; label: string; what: string; units: "lin" | "pc1"; suffix: string; source: string };

export const MACRO_SERIES: MacroSeries[] = [
  { id: "DFF", label: "Fed funds rate", what: "The Fed's main interest rate", units: "lin", suffix: "%", source: "Federal Reserve" },
  { id: "DGS2", label: "2-year Treasury", what: "Short-term government borrowing cost", units: "lin", suffix: "%", source: "U.S. Treasury" },
  { id: "DGS10", label: "10-year Treasury", what: "Sets mortgage and loan rates", units: "lin", suffix: "%", source: "U.S. Treasury" },
  { id: "T10Y2Y", label: "10-year minus 2-year", what: "Below zero has often come before a recession", units: "lin", suffix: " pts", source: "U.S. Treasury via FRED" },
  { id: "CPIAUCSL", label: "Inflation (CPI, past year)", what: "How much prices rose over 12 months", units: "pc1", suffix: "%", source: "Bureau of Labor Statistics" },
  { id: "UNRATE", label: "Unemployment rate", what: "Share of people looking for work", units: "lin", suffix: "%", source: "Bureau of Labor Statistics" },
];

export type MacroRow = { id: string; label: string; what: string; value: number; prior: number | null; date: string; suffix: string; source: string };

/** PURE. FRED observations JSON (newest first) → the latest value and the one before. */
export function parseObservations(body: unknown, s: MacroSeries): MacroRow | null {
  const obs = (body as { observations?: Array<{ date?: string; value?: string }> })?.observations;
  if (!Array.isArray(obs)) return null;
  const vals = obs
    .map((o) => ({ date: String(o?.date ?? ""), v: Number(o?.value) }))
    .filter((o) => /^\d{4}-\d{2}-\d{2}$/.test(o.date) && Number.isFinite(o.v));
  if (!vals.length) return null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { id: s.id, label: s.label, what: s.what, value: r2(vals[0].v), prior: vals[1] ? r2(vals[1].v) : null, date: vals[0].date, suffix: s.suffix, source: s.source };
}

/** The key as FRED wants it: 32 lower-case letters and digits. Tolerates a key
 *  pasted with quotes, spaces or capitals. */
export function fredKey(raw = process.env.FRED_API_KEY): string {
  return String(raw ?? "").replace(/["'\s]/g, "").toLowerCase();
}

export function fredConfigured(): boolean {
  return Boolean(fredKey());
}

const HOLD_MS = 60 * 60_000;
let held: { at: number; rows: MacroRow[] } | null = null;

export type MacroRead = { ok: true; rows: MacroRow[]; asOf: number } | { ok: false; configured: boolean; reason: string };

export async function readMacro(): Promise<MacroRead> {
  const key = fredKey();
  if (!key) return { ok: false, configured: false, reason: "the FRED key isn't set yet" };
  if (held && Date.now() - held.at < HOLD_MS) return { ok: true, rows: held.rows, asOf: held.at };
  let why = "";
  const rows = await Promise.all(
    MACRO_SERIES.map(async (s) => {
      const u = new URL("https://api.stlouisfed.org/fred/series/observations");
      u.searchParams.set("series_id", s.id);
      u.searchParams.set("api_key", key);
      u.searchParams.set("file_type", "json");
      u.searchParams.set("sort_order", "desc");
      u.searchParams.set("limit", "8");
      u.searchParams.set("units", s.units);
      try {
        const res = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        if (res.ok) return parseObservations(await res.json(), s);
        // FRED's own error text (never contains the key), so a bad key shows as such
        const msg = await res.text().then((t) => (JSON.parse(t) as { error_message?: string }).error_message ?? "").catch(() => "");
        if (!why) why = `FRED said ${res.status}${msg ? `: ${msg.replace(/[a-z0-9]{32}/gi, "…").slice(0, 160)}` : ""}`;
        return null;
      } catch (e) {
        if (!why) why = (e as Error)?.name === "TimeoutError" ? "FRED took too long" : "couldn't reach FRED";
        return null;
      }
    }),
  );
  const got = rows.filter((r): r is MacroRow => r !== null);
  if (!got.length) return held ? { ok: true, rows: held.rows, asOf: held.at } : { ok: false, configured: true, reason: why || "FRED didn't answer" };
  held = { at: Date.now(), rows: got };
  return { ok: true, rows: got, asOf: held.at };
}

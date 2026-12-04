// REVIVAL P19 — the picture a shared Time Machine link unfurls into:
// "$1,000 in NVDA on Mar 23, 2020 → $X today", with the path drawn in.
// GET /api/timemachine/og?s=NVDA&d=2020-03-23 → 1200×630 PNG.
import { ImageResponse } from "next/og";
import { type NextRequest } from "next/server";
import { fmtMoney, readTimeMachine } from "@/lib/timemachine";

export const runtime = "nodejs";

const W = 1200;
const H = 630;
const INK = "#0f1115";
const MUTE = "#5b6270";
const UP = "#15803d";
const DOWN = "#b91c1c";
const ACCENT = "#2456d6";

function linePath(values: number[], w: number, h: number): string {
  if (values.length < 2) return "";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  return values
    .map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * w).toFixed(1)},${(h - ((v - lo) / span) * h).toFixed(1)}`)
    .join(" ");
}

const longDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export async function GET(req: NextRequest): Promise<Response> {
  const sp = req.nextUrl.searchParams;
  const r = await readTimeMachine(sp.get("s"), sp.get("d"));
  const res = r.ok ? r.result : null;
  const up = res ? res.value >= res.amount : true;
  const color = up ? UP : DOWN;
  const path = res ? linePath(res.path, 1040, 150) : "";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "56px 80px", background: "linear-gradient(160deg, #ffffff 0%, #eef2fc 100%)", color: INK, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div style={{ fontSize: 30, fontWeight: 800, color: ACCENT, letterSpacing: 2 }}>august</div>
          <div style={{ fontSize: 26, color: MUTE }}>Time Machine</div>
        </div>
        {res ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ fontSize: 38, color: MUTE }}>
              {`${fmtMoney(res.amount)} in ${res.symbol} on ${longDate(res.fromDay)} is now`}
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 28 }}>
              <div style={{ fontSize: 128, fontWeight: 800, letterSpacing: -3 }}>{fmtMoney(res.value)}</div>
              <div style={{ fontSize: 48, fontWeight: 700, color }}>{`${res.pct >= 0 ? "+" : ""}${Math.round(res.pct).toLocaleString("en-US")}%`}</div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 72, fontWeight: 800 }}>What would $1,000 be worth today?</div>
        )}
        {path ? (
          <svg width="1040" height="150" viewBox="0 0 1040 150">
            <path d={path} fill="none" stroke={color} strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        ) : (
          <div style={{ display: "flex", height: 150 }} />
        )}
        <div style={{ fontSize: 22, color: MUTE }}>Split-adjusted, dividends not included. History, not advice. Try any ticker and date on August.</div>
      </div>
    ),
    { width: W, height: H, headers: { "Cache-Control": "public, s-maxage=86400" } },
  );
}

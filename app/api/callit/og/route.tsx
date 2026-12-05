// REVIVAL P20 — the picture a shared Call It result unfurls into.
// GET /api/callit/og?s=AVGO&d=2026-12-10&x=close&m=6.1&p=bigger → 1200×630 PNG.
// The result is checked on the server (lib/callit-share), never taken from
// the link's word.
import { ImageResponse } from "next/og";
import { type NextRequest } from "next/server";
import { readShare } from "@/lib/callit-share";

export const runtime = "nodejs";

const INK = "#0f1115";
const MUTE = "#5b6270";
const UP = "#15803d";
const DOWN = "#b91c1c";
const PURPLE = "#6d28d9";

export async function GET(req: NextRequest): Promise<Response> {
  const sp = req.nextUrl.searchParams;
  const v = await readShare(Object.fromEntries(sp.entries()));
  const headline =
    v.state === "graded"
      ? v.right
        ? `Called it on ${v.ask.symbol}`
        : `${v.ask.symbol} fooled me`
      : v.state === "waiting"
        ? `My call on ${v.ask.symbol}: ${v.ask.pick}`
        : "Bigger or smaller?";
  const line =
    v.state === "graded"
      ? `${v.ask.symbol} moved ${Math.abs(v.actualPct).toFixed(1)}% after earnings vs ${v.ask.movePct.toFixed(1)}% priced in. I said ${v.ask.pick}.`
      : v.state === "waiting"
        ? `Options price in about ${v.ask.movePct.toFixed(1)}% either way. Results after the report.`
        : "Guess if a big stock's earnings move beats what options price in.";
  const color = v.state === "graded" ? (v.right ? UP : DOWN) : PURPLE;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "56px 80px", background: "linear-gradient(160deg, #ffffff 0%, #f3f0ff 100%)", color: INK, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div style={{ fontSize: 30, fontWeight: 800, color: "#2456d6", letterSpacing: 2 }}>august</div>
          <div style={{ fontSize: 26, color: MUTE }}>Call It</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
            {v.state === "graded" ? (
              <div style={{ width: 96, height: 96, borderRadius: 48, background: color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 60, fontWeight: 800 }}>
                <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d={v.right ? "M4 12.5l5 5L20 6.5" : "M6 6l12 12M18 6L6 18"} />
                </svg>
              </div>
            ) : null}
            <div style={{ fontSize: 92, fontWeight: 800, letterSpacing: -2, color: v.state === "graded" ? color : INK }}>{headline}</div>
          </div>
          <div style={{ fontSize: 40, color: MUTE, lineHeight: 1.3 }}>{line}</div>
        </div>
        <div style={{ fontSize: 24, color: MUTE }}>A free earnings game on August. Delayed Yahoo data. A game, not advice.</div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "Cache-Control": "public, s-maxage=3600" } },
  );
}

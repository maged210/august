import { ImageResponse } from "next/og";
import { getIdea, toPublicIdea } from "@/lib/ideas";
import { isPublicIdea, outcomeWord } from "@/lib/idea-share";
import { presentAs } from "@/lib/tiers";

// REVIVAL-P7 — the card a shared idea unfurls into: the symbol, the side,
// the three levels as stated, and the research-not-advice line. A missing or
// private idea gets the plain AUGUST card, never its contents.

export const alt = "An AUGUST trade idea";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#0B0F0C";
const INK = "#D9F2DE";
const MUTE = "#7F9A86";
const GREEN = "#38D16A";
const RED = "#FF6B5E";

function clip(s: string, n: number) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

export default async function IdeaOg({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const raw = await getIdea(decodeURIComponent(id)).catch(() => null);
  const idea = raw && isPublicIdea(raw) ? toPublicIdea(raw) : null;
  const as = idea ? presentAs(idea) : "WATCH";
  const sideWord = !idea ? "" : as === "WATCH" ? "WATCH" : idea.side === "short" ? "SHORT" : idea.side === "long" ? "LONG" : "IDEA";
  const sideColor = sideWord === "SHORT" ? RED : sideWord === "LONG" ? GREEN : MUTE;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 80px", background: BG, color: INK, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <div style={{ fontSize: 28, letterSpacing: 6, color: GREEN }}>AUGUST</div>
          <div style={{ fontSize: 24, color: MUTE }}>{idea ? "trade idea" : "a private intelligence companion"}</div>
        </div>
        {idea ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 28 }}>
              <div style={{ fontSize: 96, fontWeight: 700 }}>{clip(idea.instrument.toUpperCase(), 14)}</div>
              <div style={{ fontSize: 44, color: sideColor }}>{sideWord}</div>
              {idea.outcome ? <div style={{ fontSize: 36, color: MUTE }}>{outcomeWord(idea.outcome.result)}</div> : null}
            </div>
            <div style={{ fontSize: 32, lineHeight: 1.35, color: INK }}>{clip(idea.thesis, 140)}</div>
            <div style={{ display: "flex", gap: 48, fontSize: 30 }}>
              <div style={{ display: "flex", gap: 12 }}><span style={{ color: MUTE }}>ENTRY</span><span>{clip(idea.entry, 22)}</span></div>
              <div style={{ display: "flex", gap: 12 }}><span style={{ color: MUTE }}>TARGET</span><span>{clip(idea.target, 18)}</span></div>
              <div style={{ display: "flex", gap: 12 }}><span style={{ color: MUTE }}>STOP</span><span>{clip(idea.stop ?? "not stated", 18)}</span></div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 64 }}>Ideas, levels and the news that moves them.</div>
        )}
        <div style={{ fontSize: 22, color: MUTE }}>Research, not investment advice. Levels as the source stated them.</div>
      </div>
    ),
    size,
  );
}

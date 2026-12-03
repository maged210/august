"use client";

// AUGUST'S MOOD GAUGE (REVIVAL P15) — a half dial from fear to greed with the
// score in the middle. The rule lives in lib/brief (moodScore); this only draws.

import type { Mood } from "@/lib/brief";

const W = 220;
const R = 92;
const CX = W / 2;
const CY = 104;

function pt(score: number, r = R) {
  const a = Math.PI * (1 - score / 100);
  return { x: CX + r * Math.cos(a), y: CY - r * Math.sin(a) };
}
function arc(from: number, to: number) {
  const a = pt(from);
  const b = pt(to);
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} A ${R} ${R} 0 0 1 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

const BANDS: [number, number, string][] = [
  [0, 24, "var(--mg-1)"],
  [25, 44, "var(--mg-2)"],
  [45, 55, "var(--mg-3)"],
  [56, 75, "var(--mg-4)"],
  [76, 100, "var(--mg-5)"],
];

export default function MoodGauge({ mood, size = "lg" }: { mood: Mood; size?: "lg" | "sm" }) {
  const tip = pt(mood.score, R - 18);
  return (
    <svg
      className={`mg mg-${size}`}
      viewBox={`0 0 ${W} 120`}
      role="img"
      aria-label={`Market mood ${mood.score} out of 100, ${mood.label}`}
    >
      {BANDS.map(([a, b, c]) => (
        <path key={a} d={arc(a + 0.8, b + 0.2)} stroke={c} strokeWidth="16" fill="none" strokeLinecap="butt" />
      ))}
      <line x1={CX} y1={CY} x2={tip.x} y2={tip.y} stroke="var(--paper-ink)" strokeWidth="4" strokeLinecap="round" />
      <circle cx={CX} cy={CY} r="8" fill="var(--paper-ink)" />
      {size === "lg" ? (
        <>
          <text x={14} y={118} className="mg-end">Fear</text>
          <text x={W - 14} y={118} textAnchor="end" className="mg-end">Greed</text>
        </>
      ) : null}
    </svg>
  );
}

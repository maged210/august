"use client";
// REVIVAL P9 — the one theme switch (DESIGN_LAWS L1 as amended 2026-12-02:
// LIGHT "daylight" by default, dark on request). The choice lives in
// localStorage("aug-tone") and is applied before first paint by the script in
// app/layout.tsx, so there is no flash; this button only flips it.
import { useEffect, useState } from "react";

type Tone = "dark" | "light";
const KEY = "aug-tone";
const CHROME: Record<Tone, string> = { dark: "#030905", light: "#f6f4ef" };

function current(): Tone {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-tone") === "dark" ? "dark" : "light";
}

export function applyTone(tone: Tone) {
  const d = document.documentElement;
  d.setAttribute("data-tone", tone);
  d.style.colorScheme = tone;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", CHROME[tone]));
  try {
    localStorage.setItem(KEY, tone);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

export default function ThemeToggle() {
  const [tone, setTone] = useState<Tone>("light");
  useEffect(() => setTone(current()), []);
  const next: Tone = tone === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="tone-toggle"
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      onClick={() => {
        applyTone(next);
        setTone(next);
      }}
    >
      {tone === "dark" ? (
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}

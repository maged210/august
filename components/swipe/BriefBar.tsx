"use client";

// THE BRIEF BAR (REVIVAL P15) — the strip above the deck: is the market open
// and for how long, August's mood score, and the way into today's brief.
import { useBrief } from "@/lib/use-brief";
import { useClock } from "@/components/swipe/BriefSheet";
import "@/app/brief.css";

export default function BriefBar({ onOpen, fresh = false }: { onOpen: () => void; fresh?: boolean }) {
  const read = useBrief();
  const clock = useClock();
  const mood = read.state === "ok" ? read.brief.mood : null;
  return (
    <button type="button" className={`bb${fresh ? " fresh" : ""}`} onClick={onOpen} aria-label={fresh ? "Open today's brief, not read yet" : "Open today's brief"}>
      <span className={`bb-clock ${clock.open ? "on" : ""}`}>
        <i aria-hidden />
        <span>
          <b>{clock.open ? "Open" : "Closed"}</b>
          <em>{clock.next.replace(/^Closes in /, "closes in ").replace(/^Opens /, "opens ")}</em>
        </span>
      </span>
      {mood ? (
        <span className={`bb-mood ${mood.tone}`}>
          <b>{mood.score}</b>
          <em>{mood.label}</em>
        </span>
      ) : (
        <span className="bb-mood wait">
          <b>··</b>
          <em>Mood</em>
        </span>
      )}
      <span className="bb-go">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 5h12v14H6a2 2 0 0 1-2-2zM16 9h4v8a2 2 0 0 1-2 2M8 9h4M8 13h4" />
        </svg>
        Today's brief <span className="bb-arrow" aria-hidden>›</span>
        {fresh ? <i className="bb-new" aria-hidden /> : null}
      </span>
    </button>
  );
}

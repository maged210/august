"use client";

// THE BRIEF BAR (REVIVAL P15) — the strip above the deck: is the market open
// and for how long, August's mood score, and the way into today's brief.
import { useBrief } from "@/lib/use-brief";
import { useClock } from "@/components/swipe/BriefSheet";
import "@/app/brief.css";

export default function BriefBar({ onOpen }: { onOpen: () => void }) {
  const read = useBrief();
  const clock = useClock();
  const mood = read.state === "ok" ? read.brief.mood : null;
  return (
    <button type="button" className="bb" onClick={onOpen} aria-label="Open today's brief">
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
        Today's brief <span aria-hidden>›</span>
      </span>
    </button>
  );
}

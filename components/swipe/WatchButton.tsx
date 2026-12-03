"use client";

// ☆ WATCH (REVIVAL P15) — add or remove a ticker from this device's watchlist.
import { useWatchlist, watchAdd, watchRemove } from "@/lib/watch-client";
import "@/app/brief.css";

export default function WatchButton({ ticker }: { ticker: string }) {
  const { list, ready } = useWatchlist();
  const on = list.includes(ticker);
  return (
    <button
      type="button"
      className={`wb${on ? " on" : ""}`}
      disabled={!ready}
      aria-pressed={on}
      onClick={() => (on ? watchRemove(ticker) : watchAdd(ticker))}
    >
      {on ? "★ Watching" : "☆ Watch"}
    </button>
  );
}

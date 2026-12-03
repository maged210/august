"use client";

// THE WATCHLIST (REVIVAL P15) — kept on this device only (localStorage), no
// account. Every surface that shows or edits it listens for one event so a
// star tapped on a ticker page shows up on the Me tab at once.

import { useEffect, useState } from "react";
import { addWatch, parseWatch, removeWatch, WATCH_KEY } from "@/lib/brief";

const EVT = "august:watch";

export function readWatch(): string[] {
  try {
    return parseWatch(window.localStorage.getItem(WATCH_KEY));
  } catch {
    return [];
  }
}

function write(list: string[]) {
  try {
    window.localStorage.setItem(WATCH_KEY, JSON.stringify(list));
  } catch {
    /* private mode: the list lives for this page only */
  }
  window.dispatchEvent(new CustomEvent(EVT, { detail: list }));
}

export function watchAdd(sym: string) {
  write(addWatch(readWatch(), sym));
}
export function watchRemove(sym: string) {
  write(removeWatch(readWatch(), sym));
}

export function useWatchlist(): { list: string[]; ready: boolean } {
  const [s, setS] = useState<{ list: string[]; ready: boolean }>({ list: [], ready: false });
  useEffect(() => {
    setS({ list: readWatch(), ready: true });
    const on = (e: Event) => setS({ list: (e as CustomEvent<string[]>).detail ?? readWatch(), ready: true });
    const onStore = (e: StorageEvent) => {
      if (e.key === WATCH_KEY) setS({ list: readWatch(), ready: true });
    };
    window.addEventListener(EVT, on);
    window.addEventListener("storage", onStore);
    return () => {
      window.removeEventListener(EVT, on);
      window.removeEventListener("storage", onStore);
    };
  }, []);
  return s;
}

// REVIVAL P10 — the front door is the SWIPE DECK (look A, picked by Maged on
// Dec 2). The old desk (the floor, the Intel Terminal and the Pit) still
// answers every existing deep link: any `?view=` address renders it, so shared
// Pit challenges, idea links and the /feed redirect keep working.

import dynamic from "next/dynamic";
import SwipeHome from "@/components/swipe/SwipeHome";

// the classic desk is heavy; it loads only for a ?view= address
const Desk = dynamic(() => import("@/components/Desk"));

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  if (sp.view) return <Desk />;
  return <SwipeHome />;
}

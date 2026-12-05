// REVIVAL P9 — the Free / Premium label. A LABEL ONLY: nothing is gated, there
// is no payment, paywall or sign-up behind it (owner's standing rule).
// P21 polish: everything is free today, so "Free" pills were clutter on every
// card; only the Premium preview label still shows.
export default function TierTag({ tier }: { tier: "free" | "premium" }) {
  return tier === "premium" ? (
    <span className="tier tier-premium" title="Premium tier preview, free for now">
      Premium
    </span>
  ) : null;
}

// REVIVAL P9 — the Free / Premium label. A LABEL ONLY: nothing is gated, there
// is no payment, paywall or sign-up behind it (owner's standing rule).
export default function TierTag({ tier }: { tier: "free" | "premium" }) {
  return tier === "premium" ? (
    <span className="tier tier-premium" title="Premium tier preview, free for now">
      Premium
    </span>
  ) : (
    <span className="tier tier-free" title="Always free">
      Free
    </span>
  );
}

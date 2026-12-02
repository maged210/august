"use client";

// REVIVAL-P7 — share an idea: the phone's share sheet where it exists, copy
// link everywhere, and an X intent link. Nothing is posted for the user.

import { useState } from "react";

export default function ShareButtons({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }
  return (
    <div className="ip-share">
      {canShare ? (
        <button type="button" className="ip-btn" onClick={() => navigator.share({ title, url }).catch(() => undefined)}>
          Share
        </button>
      ) : null}
      <button type="button" className="ip-btn" onClick={copy}>
        {copied === "done" ? "Link copied" : copied === "failed" ? "Copy failed" : "Copy link"}
      </button>
      <a
        className="ip-btn"
        href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        Post on X
      </a>
    </div>
  );
}

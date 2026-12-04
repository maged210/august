// REVIVAL P18 — PUSH KEYS THAT AGREE. Server only (node:crypto). Push fails
// silently when the three VAPID values drift apart: the private key must
// produce the server's public key, and the public key the browser subscribes
// with (NEXT_PUBLIC_VAPID_PUBLIC_KEY, inlined at build) must be that same key.
// This says which of those holds, never a key value.

import { createECDH } from "node:crypto";

export type VapidKeyState = "ok" | "missing" | "pair_broken" | "client_differs";

function b64url(s: string): Buffer {
  return Buffer.from(s.trim().replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** PURE. Whether the VAPID keys agree with each other. */
export function vapidKeyState(
  publicKey: string | undefined,
  privateKey: string | undefined,
  clientKey: string | undefined,
): VapidKeyState {
  if (!publicKey || !privateKey) return "missing";
  const pub = b64url(publicKey);
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(b64url(privateKey));
    if (!ecdh.getPublicKey().equals(pub)) return "pair_broken";
  } catch {
    return "pair_broken";
  }
  if (!clientKey || !b64url(clientKey).equals(pub)) return "client_differs";
  return "ok";
}

/** The state for this deployment's env. */
export function currentVapidKeyState(): VapidKeyState {
  return vapidKeyState(
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY,
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  );
}

/** A plain cause for each state. */
export const VAPID_CAUSE: Record<VapidKeyState, string> = {
  ok: "keys are set and agree",
  missing: "VAPID keys are not set",
  pair_broken: "the private key doesn't match the public key",
  client_differs: "the browser key (NEXT_PUBLIC_VAPID_PUBLIC_KEY) differs from the server key",
};

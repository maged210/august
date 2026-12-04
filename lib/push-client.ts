// Web Push — CLIENT side. Service-worker registration + the gesture-triggered
// enable flow. Pairs with lib/push.ts (server). Everything is browser-guarded so it
// no-ops during SSR. The VAPID PUBLIC key is inlined at build via NEXT_PUBLIC_.
//
// iOS reality baked in: on iPhone, push only works from the INSTALLED home-screen
// PWA (iOS 16.4+), so a Safari tab is reported as "ios-install" rather than enabled.

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const isBrowser = typeof window !== "undefined";

// feature/pwa-push — the bell's states reflect the REAL subscription (checked
// on load via pushManager.getSubscription), not merely the permission:
//   on          this device holds a live push subscription
//   off         supported, permission not blocked, no subscription
//   denied      permission blocked in the browser
//   ios-install iPhone/iPad in a browser tab — install to Home Screen first
//   unsupported no service worker / Push API here
export type PushState = "unsupported" | "ios-install" | "denied" | "off" | "on";

export type EnableResult =
  | { ok: true }
  | { ok: false; reason: "unsupported" | "ios-install" | "denied" | "config" | "error" };

function pushSupported(): boolean {
  return (
    isBrowser &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function isIos(): boolean {
  if (!isBrowser) return false;
  const ua = navigator.userAgent;
  // iPadOS 13+ reports as MacIntel with a touch screen — catch it too.
  return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Running as an installed standalone PWA (home-screen app), not a browser tab. */
export function isStandalone(): boolean {
  if (!isBrowser) return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

/** iPhone/iPad in a Safari TAB — push can't work until "Add to Home Screen". */
export function isIosTabNeedingInstall(): boolean {
  if (!isIos()) return false; // desktop has no install-first restriction
  return !isStandalone() || !("PushManager" in window);
}

// base64url (VAPID public key) → Uint8Array. REQUIRED: Safari/WebKit (all iOS
// browsers) reject the raw string for applicationServerKey; pass THIS array, not
// its .buffer.
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** PURE. Whether a subscription's key (its options.applicationServerKey)
 *  is this build's VAPID public key. An unknown key (older browsers don't
 *  expose it) counts as a match, since there's nothing to compare. */
export function sameServerKey(subKey: ArrayBuffer | null | undefined, current: Uint8Array): boolean {
  if (!subKey) return true;
  const a = new Uint8Array(subKey);
  if (a.length !== current.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== current[i]) return false;
  return true;
}

/** REVIVAL P18 — a subscription made under an OLD server key can never
 *  receive a push (the push service answers VapidPkHashMismatch). Reusing it
 *  was why alerts never arrived on devices from before the key change. */
function isStale(sub: PushSubscription): boolean {
  if (!VAPID_PUBLIC_KEY) return false;
  try {
    return !sameServerKey(sub.options?.applicationServerKey ?? null, urlBase64ToUint8Array(VAPID_PUBLIC_KEY));
  } catch {
    return false;
  }
}

/** Drop a stale subscription on this device and tell the server to forget it. */
async function dropSub(sub: PushSubscription): Promise<void> {
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => false);
  await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});
}

function freshSubscribe(reg: ServiceWorkerRegistration): Promise<PushSubscription> {
  return reg.pushManager.subscribe({
    userVisibleOnly: true, // mandatory on Chromium; harmless elsewhere
    // Pass the Uint8Array VALUE (not .buffer). The cast only resolves TS 5.7's
    // Uint8Array<ArrayBufferLike> vs BufferSource generic mismatch.
    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
  });
}

let _swReg: Promise<ServiceWorkerRegistration> | null = null;

/** Register the service worker (idempotent), after load so it doesn't contend with
 *  critical resources. Safe to call on every mount. */
export function registerServiceWorker(): void {
  if (!isBrowser || !("serviceWorker" in navigator)) return;
  const go = () => {
    if (!_swReg) {
      _swReg = navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      _swReg.catch((e) => {
        console.warn("[push] service worker registration failed:", e);
        _swReg = null; // allow a later retry
      });
    }
  };
  if (document.readyState === "complete") go();
  else window.addEventListener("load", go, { once: true });
}

/** The bell's state — ASYNC because "on" means a real subscription exists on
 *  this device, which only pushManager.getSubscription() can answer. */
export async function getPushState(): Promise<PushState> {
  if (!isBrowser) return "unsupported";
  if (isIosTabNeedingInstall()) return "ios-install"; // guide to install before "unsupported"
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return Notification.permission === "granted" && sub ? "on" : "off";
  } catch {
    return "off";
  }
}

/** Silent v2 convergence, on load: a device already holding a browser-level
 *  subscription re-POSTs it so the server store (rebuilt principal-keyed on
 *  feature/pwa-push) always knows this device. Fire-and-forget. */
export async function resyncPush(): Promise<void> {
  if (!isBrowser || !pushSupported() || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    let sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!reg || !sub) return;
    if (isStale(sub)) {
      // made under the old server key: swap it for one that can receive
      await dropSub(sub);
      if (!VAPID_PUBLIC_KEY) return;
      sub = await freshSubscribe(reg);
    }
    await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    });
  } catch {
    /* convergence is best-effort — the next enable tap re-subscribes anyway */
  }
}

/** The bell's OFF verb (second tap of the two-tap): drop the browser-level
 *  subscription AND tell the server to forget the endpoint. */
export async function disablePush(): Promise<boolean> {
  if (!isBrowser || !pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return true; // already off
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    }).catch(() => {}); // a dead endpoint also prunes itself on next send
    return true;
  } catch (e) {
    console.warn("[push] disable failed:", e);
    return false;
  }
}

/** Gesture-triggered: request permission, subscribe (reusing an existing sub), and
 *  POST it to the server. MUST be called from a click/tap handler. */
export async function enablePush(): Promise<EnableResult> {
  if (isIosTabNeedingInstall()) return { ok: false, reason: "ios-install" };
  if (!pushSupported()) return { ok: false, reason: "unsupported" };
  if (!VAPID_PUBLIC_KEY) return { ok: false, reason: "config" };

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return { ok: false, reason: "error" };
  }
  if (permission !== "granted") return { ok: false, reason: "denied" };

  try {
    if (!_swReg) _swReg = navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    await _swReg;
    const reg = await navigator.serviceWorker.ready;
    // Dedupe: reuse an existing subscription if present, unless it was made
    // under an old server key (it could never receive a push).
    let sub = await reg.pushManager.getSubscription();
    if (sub && isStale(sub)) {
      await dropSub(sub);
      sub = null;
    }
    const fresh = !sub;
    if (!sub) sub = await freshSubscribe(reg);
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()), // { endpoint, expirationTime, keys:{p256dh,auth} }
    });
    if (!res.ok) {
      // the server never learned about a FRESH subscription — roll it back so
      // the bell can't read ON while no push will ever arrive
      if (fresh) await sub.unsubscribe().catch(() => {});
      return { ok: false, reason: "error" };
    }
    return { ok: true };
  } catch (e) {
    console.warn("[push] enable failed:", e);
    return { ok: false, reason: "error" };
  }
}

export type TestPushResult = { ok: boolean; note: string };

/** REVIVAL P18 — ask the server to send one test alert to THIS device. */
export async function sendTestPush(): Promise<TestPushResult> {
  if (!pushSupported()) return { ok: false, note: "This browser can't show alerts." };
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return { ok: false, note: "Alerts are off on this device. Turn them on first." };
    const r = await fetch("/api/push/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    if (r.ok) return { ok: true, note: "Sent. It should pop up in a few seconds." };
    const b = (await r.json().catch(() => ({}))) as { error?: string };
    if (r.status === 429) return { ok: false, note: "That's a lot of tests. Try again in a minute." };
    if (b.error === "preview_read_only") return { ok: false, note: "Alerts turn on in the live app. This preview is read-only." };
    if (b.error === "not_subscribed" || b.error === "stale")
      return { ok: false, note: "This device needs to turn alerts on again. Tap Turn on alerts." };
    return { ok: false, note: "The test didn't go through just now." };
  } catch {
    return { ok: false, note: "The test didn't go through just now." };
  }
}

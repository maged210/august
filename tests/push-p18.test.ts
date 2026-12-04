// REVIVAL P18 — Follow alerts that arrive: prune devices the push service
// rejects for the old key (FCM answers 400), check the keys agree, and spot a
// subscription made under an old key on the device.
import { test } from "node:test";
import assert from "node:assert/strict";
import webpush from "web-push";
import { dispatch, isDeadSubscription, type PushKv, type StoredPushSub } from "../lib/push";
import { vapidKeyState } from "../lib/vapid-check";
import { sameServerKey } from "../lib/push-client";

test("a 400 VapidPkHashMismatch is dead, like the 403 form", () => {
  assert.equal(isDeadSubscription(400, '{"reason":"VapidPkHashMismatch"}'), true);
  assert.equal(isDeadSubscription(403, "VapidPkHashMismatch"), true);
  assert.equal(isDeadSubscription(400, '{"reason":"BadJwtToken"}'), false);
  assert.equal(isDeadSubscription(403, undefined), false);
  assert.equal(isDeadSubscription(410, undefined), true);
  assert.equal(isDeadSubscription(500, "VapidPkHashMismatch"), false);
});

test("dispatch prunes the 400 key-mismatch device", async () => {
  const rows: Record<string, unknown> = { "https://fcm.googleapis.com/x": 1 };
  const kv: PushKv = {
    async hset() {},
    async hget(_k, f) {
      return rows[f] ?? null;
    },
    async hdel(_k, f) {
      delete rows[f];
    },
    async hgetall() {
      return rows;
    },
    async hlen() {
      return Object.keys(rows).length;
    },
  };
  const target: StoredPushSub = {
    sub: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "p", auth: "a" } },
    principal: "v:abc",
    at: 0,
  };
  const r = await dispatch([target], { title: "t" }, {
    kv,
    transport: async () => {
      throw Object.assign(new Error("x"), { statusCode: 400, body: '{"reason":"VapidPkHashMismatch"}' });
    },
  });
  assert.equal(r.pruned, 1);
  assert.equal(r.failed, 0);
  assert.equal(rows["https://fcm.googleapis.com/x"], undefined);
});

test("vapidKeyState says which keys agree, never a key", () => {
  const a = webpush.generateVAPIDKeys();
  const b = webpush.generateVAPIDKeys();
  assert.equal(vapidKeyState(a.publicKey, a.privateKey, a.publicKey), "ok");
  assert.equal(vapidKeyState(a.publicKey, b.privateKey, a.publicKey), "pair_broken");
  assert.equal(vapidKeyState(a.publicKey, a.privateKey, b.publicKey), "client_differs");
  assert.equal(vapidKeyState(a.publicKey, a.privateKey, undefined), "client_differs");
  assert.equal(vapidKeyState(undefined, a.privateKey, a.publicKey), "missing");
  assert.equal(vapidKeyState(a.publicKey, "not-a-key", a.publicKey), "pair_broken");
});

test("sameServerKey spots a subscription made under an old key", () => {
  const cur = new Uint8Array([4, 1, 2, 3]);
  assert.equal(sameServerKey(new Uint8Array([4, 1, 2, 3]).buffer, cur), true);
  assert.equal(sameServerKey(new Uint8Array([4, 9, 2, 3]).buffer, cur), false);
  assert.equal(sameServerKey(new Uint8Array([4, 1, 2]).buffer, cur), false);
  assert.equal(sameServerKey(null, cur), true);
});

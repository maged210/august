// REVIVAL P22 — tester feedback, server side. One hash, one field per device:
//   august:feedback:v1   hash principal → JSON FeedbackAnswer
// Writes happen only where lib/write-guard allows (production); the preview
// keeps the answer on the device.

import { Redis } from "@upstash/redis";
import type { FeedbackAnswer } from "./feedback";

const K = "august:feedback:v1";

let _redis: Redis | null | undefined;
function getRedis(): Redis | null {
  if (_redis !== undefined) return _redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    _redis = url && token && url.startsWith("https://") ? new Redis({ url, token }) : null;
  } catch {
    _redis = null;
  }
  return _redis;
}

const parse = (raw: unknown): FeedbackAnswer | null => {
  if (raw == null) return null;
  if (typeof raw === "object") return raw as FeedbackAnswer;
  try {
    return JSON.parse(String(raw)) as FeedbackAnswer;
  } catch {
    return null;
  }
};

export async function saveAnswer(principal: string, a: FeedbackAnswer): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  await r.hset(K, { [principal]: JSON.stringify(a) });
  return true;
}

export async function readMine(principal: string): Promise<FeedbackAnswer | null> {
  const r = getRedis();
  if (!r) return null;
  return parse(await r.hget(K, principal));
}

export async function readAll(): Promise<FeedbackAnswer[]> {
  const r = getRedis();
  if (!r) return [];
  const all = (await r.hgetall<Record<string, unknown>>(K)) ?? {};
  return Object.values(all).map(parse).filter((a): a is FeedbackAnswer => a != null);
}

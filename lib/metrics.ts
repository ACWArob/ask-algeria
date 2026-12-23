/**
 * Usage counters for the daily metrics check (searches, written answers, cache hits, blocks, AI errors…). Counts
 * only: no question text, no IPs, nothing about a visitor. Buffered in memory and flushed to the shared store at
 * most every 10 s per server (one request), right after the response is sent (next/server `after`, so a serverless
 * function isn't frozen mid-write). The first count on a fresh server flushes at once: short-lived servers used to
 * lose everything. A server that stops loses at most its last 10 s. Without a shared store they stay per server.
 */
import { after } from "next/server";
import { sharedKv } from "@/lib/kv";

export const METRICS = [
  "search", "ask", "ask_admin", "ask_cached", "ask_answered", "ask_failed", "ask_blocked_budget", "ask_blocked_quota",
  "ask_blocked_disabled", "ask_blocked_ai_unavailable", "ask_blocked_offtopic", "ask_blocked_bot", "ask_blocked_busy", "translate", "feedback_up", "feedback_down", "report", "contact",
  "ai_error_credit", "ai_error_auth", "ai_error_overloaded", "ai_error_rate_limit", "ai_error_other",
  "expand_primary", "ask_primary", "ask_primary_fallback", "translate_primary", "translate_primary_fallback",
] as const;
export type Metric = (typeof METRICS)[number];

const TTL_S = 45 * 24 * 60 * 60;
const FLUSH_MS = 10_000;
const day = (now: number) => new Date(now).toISOString().slice(0, 10);
const key = (d: string, m: string) => `aa:m:${d}:${m}`;

let buf = new Map<string, number>(); // "<day>|<metric>" → count
let lastFlush = 0;
/** The store's counts for the last 31 days, read at most once a minute: /api/health is public. */
const CACHE_MS = 60_000;
let cached: { at: number; day: string; values: Map<string, number> } | null = null;

export function count(m: Metric, n = 1, now = Date.now()) {
  const k = `${day(now)}|${m}`;
  buf.set(k, (buf.get(k) ?? 0) + n);
  if (now - lastFlush >= FLUSH_MS) {
    lastFlush = now;
    try {
      after(() => flushMetrics(now)); // inside a request: runs once the response is sent, and is waited for
    } catch {
      void flushMetrics(now); // outside a request (tests, scripts)
    }
  }
}

/**
 * One script adds every buffered count and refreshes each key's expiry: one store command per flush instead of two per
 * counter (the free Upstash plan counts every command). KEYS: counters; ARGV: expiry seconds, then one count per key.
 */
const FLUSH_SCRIPT = `-- metrics flush
for i = 1, #KEYS do
  redis.call("INCRBY", KEYS[i], ARGV[i + 1])
  redis.call("EXPIRE", KEYS[i], ARGV[1])
end
return #KEYS`;

/** Sends the buffered counts as one store command. Never throws. */
export async function flushMetrics(now = Date.now()): Promise<void> {
  lastFlush = now;
  const kv = sharedKv();
  if (!kv || buf.size === 0) return;
  const pending = buf;
  buf = new Map();
  const entries = [...pending].map(([k, n]) => {
    const [d, m] = k.split("|");
    return [key(d, m), n] as const;
  });
  const r = await kv.pipeline([["EVAL", FLUSH_SCRIPT, entries.length, ...entries.map(([k]) => k), TTL_S, ...entries.map(([, n]) => n)]]);
  if (!r) for (const [k, n] of pending) buf.set(k, (buf.get(k) ?? 0) + n); // keep them for the next try
}

/** Daily totals for the last `days` days (shared store when set up, else this server's buffer only). Spend is not
 * included on purpose: /api/health is public; the credit balance is checked in the Claude Console. */
export async function dailyMetrics(days = 7, now = Date.now(), readOnly = false): Promise<{ day: string; counts: Partial<Record<Metric, number>> }[]> {
  if (!readOnly) await flushMetrics(now);
  const list = Array.from({ length: Math.max(1, Math.min(days, 31)) }, (_, i) => day(now - i * 86_400_000));
  const kv = sharedKv();
  if (!kv) {
    if (readOnly) throw new Error("Shared store is not configured");
    return list.map((d) => ({
      day: d,
      counts: Object.fromEntries(METRICS.map((m) => [m, buf.get(`${d}|${m}`) ?? 0]).filter(([, v]) => v)) as Partial<Record<Metric, number>>,
    }));
  }
  const values = await storedCounts(now, readOnly);
  return list.map((d) => {
    const counts: Partial<Record<Metric, number>> = {};
    METRICS.forEach((m) => {
      const v = (values.get(key(d, m)) ?? 0) + (readOnly ? 0 : (buf.get(`${d}|${m}`) ?? 0));
      if (v) counts[m] = v;
    });
    return { day: d, counts };
  });
}

/** One MGET for every day and counter, so a call costs one store command however many days are asked for. */
async function storedCounts(now: number, strict: boolean): Promise<Map<string, number>> {
  if (cached && cached.day === day(now) && now - cached.at < CACHE_MS) return cached.values;
  const keys = Array.from({ length: 31 }, (_, i) => day(now - i * 86_400_000)).flatMap((d) => METRICS.map((m) => key(d, m)));
  const r = await sharedKv()!.pipeline([["MGET", ...keys]], { critical: strict });
  if (!r) {
    if (strict) throw new Error("Shared store did not answer");
    return new Map();
  }
  const values = new Map((r[0] as (string | null)[]).map((v, i) => [keys[i], Number(v ?? 0)]));
  cached = { at: now, day: day(now), values };
  return values;
}

/** For tests. */
export function resetMetrics() {
  buf = new Map();
  lastFlush = 0;
  cached = null;
}

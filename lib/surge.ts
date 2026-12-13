/**
 * Launch-day traffic settings (LAUNCH-DAY.md). One switch, SURGE_MODE=1, moves every limit below to its surge value;
 * each SURGE_* variable overrides one surge value. Without SURGE_MODE the normal settings apply unchanged.
 *
 * Why surge limits look the way they do: Algerian mobile carriers put many subscribers behind one IP address (CGNAT),
 * so per-IP limits are raised (they now bound abuse from one address, not one person) and per-session limits (a
 * random cookie, lib/session.ts) keep one person from using a shared address's allowance.
 *
 * Also here: the "free answers only" gate. When the model provider rate-limits us (429/529) or the written answers
 * started this minute reach AI_MAX_PER_MIN, new written answers are refused with a clear "busy" notice for a short
 * while instead of failing; free search, cached answers and guides keep working.
 */
import { sharedKv } from "@/lib/kv";

type Env = Record<string, string | undefined>;
const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

export function surgeOn(env: Env = process.env): boolean {
  return env.SURGE_MODE === "1" || env.SURGE_MODE === "true";
}

/** Normal value, or in surge mode the SURGE_* variable (else the surge default). */
function pick(env: Env, normalName: string, normal: number, surgeName: string, surge: number): number {
  return surgeOn(env) ? num(env[surgeName], surge) : num(env[normalName], normal);
}

export interface QuotaLimits {
  hourlyPerIp: number;
  dailyPerIp: number;
  hourlyPerSession: number;
  dailyPerSession: number;
}

/** Per-UTC-hour / per-UTC-day limits on admitted paid requests. 0 turns one off. */
export function quotaLimits(kind: "ask" | "translate", env: Env = process.env): QuotaLimits {
  if (kind === "translate") {
    return {
      hourlyPerIp: 0,
      dailyPerIp: pick(env, "TRANSLATE_DAILY_PER_IP", 10, "SURGE_TRANSLATE_DAILY_PER_IP", 40),
      hourlyPerSession: 0,
      dailyPerSession: 0,
    };
  }
  return {
    hourlyPerIp: pick(env, "AI_HOURLY_PER_IP", 15, "SURGE_HOURLY_PER_IP", 120),
    dailyPerIp: pick(env, "AI_DAILY_PER_IP", 60, "SURGE_DAILY_PER_IP", 600),
    hourlyPerSession: pick(env, "AI_HOURLY_PER_SESSION", 0, "SURGE_HOURLY_PER_SESSION", 10),
    dailyPerSession: pick(env, "AI_DAILY_PER_SESSION", 0, "SURGE_DAILY_PER_SESSION", 30),
  };
}

/**
 * Per-IP requests a minute per server instance (lib/ratelimit.ts), the flood guard in front of everything. Counted
 * per instance, so the real ceiling is higher; under CGNAT one address can carry hundreds of people.
 */
export function perMinute(route: "ask" | "search", env: Env = process.env): number {
  return route === "ask"
    ? pick(env, "RATE_LIMIT_PER_MIN", 20, "SURGE_RATE_LIMIT_PER_MIN", 120) || 20
    : pick(env, "SEARCH_RATE_LIMIT_PER_MIN", 60, "SURGE_SEARCH_RATE_LIMIT_PER_MIN", 300) || 60;
}

/** Daily budget before the typo guard: AI_DAILY_BUDGET_USD (default 5), or SURGE_DAILY_BUDGET_USD (default 5: the free API credit plan, Dec 13). */
export function rawBudgetUsd(env: Env = process.env): number {
  return pick(env, "AI_DAILY_BUDGET_USD", 5, "SURGE_DAILY_BUDGET_USD", 5);
}
/** Highest budget accepted without AI_BUDGET_OVERRIDE=1 (a typo like "500" must not lift the ceiling). */
export function budgetCeilingUsd(env: Env = process.env): number {
  if (env.AI_BUDGET_OVERRIDE === "1") return Infinity;
  return surgeOn(env) ? 100 : 20;
}

/** Written answers started per minute across all servers; 0 = no cap. Set it under the provider tier's RPM / 2. */
export function maxPerMinute(env: Env = process.env): number {
  return Math.max(0, pick(env, "AI_MAX_PER_MIN", 0, "SURGE_AI_MAX_PER_MIN", 200));
}

/**
 * Retry and fail over to Sonnet (~20× Haiku) after a 429/529? Normal mode: yes, as before. Surge mode: no, the visitor
 * gets the free answers with a "busy" notice (FALLBACK_ON_BUSY=1 restores the retries).
 */
export function fallbackOnBusy(env: Env = process.env): boolean {
  return !surgeOn(env) || env.FALLBACK_ON_BUSY === "1";
}

// ---- "free answers only" gate ----------------------------------------------------------------------------------

const COOL_KEY = "aa:ai:cool";
const SLICE_MS = 10_000;
const rateKey = (now: number) => `aa:rate:ask:${Math.floor(now / SLICE_MS)}`;

let coolUntil = 0;
const localRate = new Map<string, number>();

export type BusyReason = "rate_limit" | "capacity";

/** Is the provider cooling down (after a 429/529 in surge mode)? Checked before the spending guard; no store call outside surge mode. */
export async function coolingNow(env: Env = process.env, now = Date.now()): Promise<{ busy: false } | { busy: true; reason: BusyReason; retryAfterMs: number }> {
  if (now < coolUntil) return { busy: true, reason: "rate_limit", retryAfterMs: coolUntil - now };
  if (!surgeOn(env)) return { busy: false };
  const r = await sharedKv()?.pipeline([["PTTL", COOL_KEY]]);
  const ttl = Number(r?.[0]);
  if (Number.isFinite(ttl) && ttl > 0) {
    coolUntil = now + ttl;
    return { busy: true, reason: "rate_limit", retryAfterMs: ttl };
  }
  return { busy: false };
}

/**
 * Counts one admitted written answer against AI_MAX_PER_MIN (in 10-second slices, across servers) and says whether it
 * is over. Called only after the spending guard admitted the request, so refused requests never use up the shared
 * capacity. A store failure falls back to this instance's own count.
 */
export async function overCapacity(env: Env = process.env, now = Date.now()): Promise<{ busy: false } | { busy: true; reason: BusyReason; retryAfterMs: number }> {
  const cap = maxPerMinute(env);
  if (!cap) return { busy: false };
  const perSlice = Math.max(1, Math.ceil(cap / (60_000 / SLICE_MS)));
  const key = rateKey(now);
  const r = await sharedKv()?.pipeline([["INCR", key], ["EXPIRE", key, 30]]);
  let n = Number(r?.[0]);
  if (!Number.isFinite(n)) {
    for (const k of localRate.keys()) if (k !== key) localRate.delete(k);
    n = (localRate.get(key) ?? 0) + 1;
    localRate.set(key, n);
  }
  return n > perSlice ? { busy: true, reason: "capacity", retryAfterMs: SLICE_MS - (now % SLICE_MS) } : { busy: false };
}

/**
 * The provider said 429 (rate limit) or 529 (overloaded): pause new written answers on every server for the
 * provider's retry-after (default 20 s, at most 2 minutes). Fire-and-forget; never throws.
 */
export function coolDown(err: unknown, now = Date.now()): number {
  const h = (err as { headers?: Headers | Record<string, string> } | null)?.headers;
  const raw = h instanceof Headers ? h.get("retry-after") : (h as Record<string, string> | undefined)?.["retry-after"];
  const secs = Number(raw);
  const ms = Math.min(120_000, Math.max(5_000, Number.isFinite(secs) && secs > 0 ? secs * 1000 : 20_000));
  coolUntil = Math.max(coolUntil, now + ms);
  const kv = sharedKv();
  if (kv) void kv.pipeline([["SET", COOL_KEY, "1", "PX", ms]]).catch(() => null);
  return ms;
}

/** For /api/health: is this instance in a cool-down right now (no store call). */
export function coolingDown(now = Date.now()): boolean {
  return now < coolUntil;
}

/** For tests. */
export function resetSurge() {
  coolUntil = 0;
  localRate.clear();
}

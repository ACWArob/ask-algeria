/**
 * Spending guard for Claude calls. Three layers, all free to run:
 *   1. Kill switch: AI_DISABLED=1 → no model calls at all (free search, guides and cached answers keep working).
 *   2. Daily budget: reserve room for each call before it starts, then settle with provider usage.
 *   3. Per-IP quotas: written answers per hour and per day, document translations per day.
 * Hosted and public deployments require shared Redis for paid calls. Local development can use memory.
 * The provider workspace's own billing limit remains the final ceiling (see docs/cost.md).
 */
import { createHmac } from "node:crypto";
import { sharedKv } from "@/lib/kv";
import { isPublic } from "@/lib/site";

type Price = { in: number; out: number; inLong?: number; outLong?: number };
const PRICES: Record<string, Price> = {
  // Haiku 5.5 is priced by prompt length: above 100k input tokens a request costs 5x.
  "claude-haiku-5-5": { in: 0.1, out: 0.5, inLong: 0.5, outLong: 2.5 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
};
/** Unknown model: assume the expensive tier rather than zero. */
const UNKNOWN: Price = { in: 5, out: 25 };
/** Prices set from env at run time (the optional first-choice model, lib/primary.ts). */
const EXTRA = new Map<string, Price>();
export function registerPrice(model: string, price: { in: number; out: number }) {
  EXTRA.set(model, price);
}

export interface Usage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  /** Billed cost reported by the provider (OpenRouter), used instead of the token estimate. */
  cost_usd?: number | null;
}

/** Estimated US$ cost of one API call. */
export function costUsd(model: string, u: Usage | null | undefined): number {
  if (!u) return 0;
  if (typeof u.cost_usd === "number" && Number.isFinite(u.cost_usd) && u.cost_usd >= 0) return u.cost_usd;
  const p = PRICES[model] ?? EXTRA.get(model) ?? UNKNOWN;
  const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1;
  const prompt = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  const long = prompt > 100_000 && p.inLong !== undefined;
  return (input * (long ? p.inLong! : p.in) + (u.output_tokens ?? 0) * (long ? p.outLong! : p.out)) / 1_000_000;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
/**
 * Daily budget in US$ (default 5). A typo like "500" must not lift the ceiling: values above $20 are capped unless
 * AI_BUDGET_OVERRIDE=1 is set as well.
 */
export function budgetUsd(env: Record<string, string | undefined> = process.env): number {
  const v = num(env.AI_DAILY_BUDGET_USD, 5);
  const max = env.AI_BUDGET_OVERRIDE === "1" ? Infinity : 20;
  return Math.max(0, Math.min(v, max));
}
const today = (now: number) => new Date(now).toISOString().slice(0, 10);

let day = "";
/** This instance's spend today (always counted, also when a shared store is used). */
let spent = 0;
let held = 0;
/** Last known all-instances total for `day` from the shared store (0 without one). */
let shared = 0;
/** Per-IP counts when there is no shared store (local development), by window key. */
const perIp = new Map<string, number>();
/** Visitors already refused, until their window resets: repeat attempts cost no store request. */
const refused = new Map<string, number>();
/** Shared keys live two days, so a day's key is still there just after midnight UTC and then disappears. */
const KEY_TTL_S = 2 * 24 * 60 * 60;
const spendKey = (d: string) => `aa:spend:${d}`;
const holdKey = (d: string) => `aa:held:${d}`;

// Keep settled spend and active holds separate. Both transitions are atomic across app instances.
const SPEND_RESERVATION = `
local hold = tonumber(ARGV[1])
local ttl = tonumber(ARGV[3])
if ARGV[4] then
  local total = redis.call("INCRBYFLOAT", KEYS[1], ARGV[4])
  redis.call("EXPIRE", KEYS[1], ttl)
  redis.call("INCRBYFLOAT", KEYS[2], -hold)
  redis.call("EXPIRE", KEYS[2], ttl)
  return total
end
local spent = tonumber(redis.call("GET", KEYS[1]) or "0")
local held = tonumber(redis.call("GET", KEYS[2]) or "0")
if math.floor((spent + held + hold) * 1e8 + 0.5) > tonumber(ARGV[2]) then
  return 0
end
redis.call("INCRBYFLOAT", KEYS[2], ARGV[1])
redis.call("EXPIRE", KEYS[2], ttl)
return 1
`;

function needsSharedStore(env: Record<string, string | undefined>): boolean {
  return Boolean(env.VERCEL || env.NETLIFY || isPublic(env));
}
/**
 * Visitor IPs are hashed with a secret before they go to the shared store: a plain hash of an IPv4 address can be
 * reversed by trying all 4 billion of them. The key is AUTH_SECRET (or SITE_PASSWORD, or IP_HASH_SECRET).
 */
const ipSecret = () => process.env.IP_HASH_SECRET || process.env.AUTH_SECRET || process.env.SITE_PASSWORD || "ask-algeria-quota";
export const hashIp = (ip: string, secret = ipSecret()) => createHmac("sha256", `aa-ip:${secret}`).update(ip).digest("base64url").slice(0, 22);
const quotaKey = (kind: string, window: string, ip: string) => `aa:quota:${kind}:${window}:${hashIp(ip)}`;

// Checks both windows and counts only an admitted request, atomically: a refused retry must not use up the day.
// KEYS: spend, hour, day. ARGV: budget, hourly limit, daily limit (0 = off), TTL. Returns 1 = hour full, 2 = day full.
const QUOTA_ADMIT = `
if tonumber(redis.call("GET", KEYS[1]) or "0") >= tonumber(ARGV[1]) then
  return 0
end
local hourly = tonumber(ARGV[2])
local daily = tonumber(ARGV[3])
if daily > 0 and tonumber(redis.call("GET", KEYS[3]) or "0") >= daily then
  return 2
end
if hourly > 0 and tonumber(redis.call("GET", KEYS[2]) or "0") >= hourly then
  return 1
end
if hourly > 0 then
  redis.call("INCR", KEYS[2])
  redis.call("EXPIRE", KEYS[2], ARGV[4])
end
if daily > 0 then
  redis.call("INCR", KEYS[3])
  redis.call("EXPIRE", KEYS[3], ARGV[4])
end
return 0
`;
const HOUR_MS = 60 * 60 * 1000;
/** Time until the next UTC hour or UTC midnight. */
const untilReset = (now: number, windowMs: number) => windowMs - (now % windowMs);

function remember(map: Map<string, number>, key: string, value: number) {
  if (map.size > 50_000) {
    // Bound memory under a flood of addresses: drop the oldest entries only, never everyone's count.
    let dropped = 0;
    for (const k of map.keys()) {
      map.delete(k);
      if (++dropped >= 10_000) break;
    }
  }
  map.set(key, value);
}

function roll(now: number) {
  const d = today(now);
  if (d !== day) {
    day = d;
    spent = 0;
    held = 0;
    shared = 0;
    perIp.clear();
    refused.clear();
  }
}

const total = () => Math.max(spent, shared);

export function spentToday(now = Date.now()): number {
  roll(now);
  return total();
}

export type Block = "disabled" | "budget" | "quota";

/** Admit a visitor request and count it once, even when it leads to several provider calls. */
export async function allowAi(
  ip: string,
  kind: "ask" | "translate",
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
  admin = false,
): Promise<{ ok: true } | { ok: false; reason: Block; retryAfterMs?: number }> {
  if (env.AI_DISABLED === "1" || env.AI_DISABLED === "true") return { ok: false, reason: "disabled" };
  // Public without a secret: visitor IPs would be hashed with a constant anyone can read in the repo. No paid calls.
  if (isPublic(env) && !env.IP_HASH_SECRET && !env.AUTH_SECRET) {
    console.warn("[spend] public site without IP_HASH_SECRET or AUTH_SECRET: written answers are off");
    return { ok: false, reason: "disabled" };
  }
  roll(now);
  const budget = budgetUsd(env);
  if (total() >= budget) {
    console.warn(`[spend] daily budget reached: $${total().toFixed(4)}${shared ? " (all instances)" : " (this instance)"}`);
    return { ok: false, reason: "budget" };
  }
  // Per-IP limits (docs/cost.md, "Per-IP limits"). Written answers: AI_HOURLY_PER_IP (default 15) and AI_DAILY_PER_IP
  // (default 60) per UTC hour and day. Translations: TRANSLATE_DAILY_PER_IP (default 10). 0 turns a limit off.
  const hourly = kind === "ask" ? num(env.AI_HOURLY_PER_IP, 15) : 0;
  const daily = kind === "ask" ? num(env.AI_DAILY_PER_IP, 60) : num(env.TRANSLATE_DAILY_PER_IP, 10);
  if (admin || (hourly <= 0 && daily <= 0)) {
    // No per-visitor count: an admin in tester mode (lib/admin.ts), or both limits are off. The kill switch and budget
    // were checked above; the shared spend is read again so another instance's spending still stops everyone. The
    // visitor's own count is untouched.
    const kv = sharedKv();
    if (!kv && needsSharedStore(env)) return { ok: false, reason: "disabled" };
    if (kv) {
      const asked = day;
      const r = await kv.pipeline([["GET", spendKey(asked)]], { critical: true });
      if (!r) return { ok: false, reason: "disabled" };
      const all = Number(r[0] ?? 0);
      if (Number.isFinite(all) && asked === day) shared = Math.max(shared, all);
      if (total() >= budget) return { ok: false, reason: "budget" };
    }
    return { ok: true };
  }
  const visitor = `${kind}:${ip}`;
  const blockedFor = (refused.get(visitor) ?? 0) - now;
  if (blockedFor > 0) return { ok: false, reason: "quota", retryAfterMs: blockedFor };

  const hour = new Date(now).toISOString().slice(0, 13);
  const asked = day;
  const hourKey = quotaKey(kind, hour, ip);
  const dayKey = quotaKey(kind, asked, ip);
  const refuse = (full: number) => {
    const retryAfterMs = untilReset(now, full === 2 ? 24 * HOUR_MS : HOUR_MS);
    remember(refused, visitor, now + retryAfterMs);
    return { ok: false as const, reason: "quota" as const, retryAfterMs };
  };
  const kv = sharedKv();
  if (!kv && needsSharedStore(env)) return { ok: false, reason: "disabled" };
  if (!kv) {
    if (daily > 0 && (perIp.get(dayKey) ?? 0) >= daily) return refuse(2);
    if (hourly > 0 && (perIp.get(hourKey) ?? 0) >= hourly) return refuse(1);
    remember(perIp, hourKey, (perIp.get(hourKey) ?? 0) + 1);
    remember(perIp, dayKey, (perIp.get(dayKey) ?? 0) + 1);
    return { ok: true };
  }
  const r = await kv.pipeline(
    [["GET", spendKey(asked)], ["EVAL", QUOTA_ADMIT, 3, spendKey(asked), hourKey, dayKey, budget, hourly, daily, KEY_TTL_S]],
    { critical: true },
  );
  if (!r || r[1] === null || !Number.isFinite(Number(r[1]))) return { ok: false, reason: "disabled" };
  const all = Number(r[0] ?? 0);
  if (Number.isFinite(all) && asked === day) shared = Math.max(shared, all);
  if (total() >= budget) return { ok: false, reason: "budget" };
  return Number(r[1]) > 0 ? refuse(Number(r[1])) : { ok: true };
}

/** Text input bound in UTF-8 bytes plus room for the provider's message framing. */
export function textTokenBound(system: string, message: string): number {
  return Buffer.byteLength(system) + Buffer.byteLength(message) + 1024;
}

/**
 * The provider refused the request before generating anything (HTTP 4xx: bad file, bad key, rate limit, no credit).
 * Such requests aren't billed, so the hold can be released. Timeouts, 5xx and anything after output started stay
 * charged, because billing is uncertain.
 */
export function unbilledRejection(err: unknown, outputStarted: boolean): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return !outputStarted && typeof status === "number" && status >= 400 && status < 500;
}

/** Holds budget for one provider call, including retries. Missing usage keeps the whole hold charged. */
export async function reserveAiCall(
  model: string,
  inputLimit: number,
  outputLimit: number,
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): Promise<{ ok: true; finish: (usage?: Usage) => Promise<void> } | { ok: false; reason: Block }> {
  if (env.AI_DISABLED === "1" || env.AI_DISABLED === "true") return { ok: false, reason: "disabled" };
  roll(now);
  const date = day;
  const budget = budgetUsd(env);
  const cost = costUsd(model, { input_tokens: inputLimit, output_tokens: outputLimit });
  const units = (usd: number) => Math.round(usd * 1e8);
  const kv = sharedKv();
  const command = ["EVAL", SPEND_RESERVATION, 2, spendKey(date), holdKey(date), cost.toFixed(8), units(budget), KEY_TTL_S];
  if (kv) {
    const result = await kv.pipeline([command], { critical: true });
    if (result?.[0] === 0) return { ok: false, reason: "budget" };
    if (result?.[0] !== 1) return { ok: false, reason: "disabled" };
  } else {
    if (needsSharedStore(env)) return { ok: false, reason: "disabled" };
    if (units(spent + held + cost) > units(budget)) return { ok: false, reason: "budget" };
    held += cost;
  }

  let finished = false;
  return {
    ok: true,
    async finish(usage) {
      if (finished) return;
      finished = true;
      const actual = usage ? costUsd(model, usage) : cost;
      if (date === day) spent += actual;
      if (kv) {
        // If settlement is lost, Redis keeps the original hold until the day's key expires.
        const result = await kv.pipeline([[...command, actual.toFixed(8)]]);
        const all = Number(result?.[0]);
        if (Number.isFinite(all) && date === day) shared = Math.max(shared, all);
      } else if (date === day) {
        held -= cost;
      }
    },
  };
}

/** Last known settled daily spend, with no Redis round trip on the health route. */
export function overBudget(env: Record<string, string | undefined> = process.env, now = Date.now()): boolean {
  roll(now);
  return total() >= budgetUsd(env);
}

/**
 * Input tokens to reserve for an uploaded file, instead of the model's whole context: a PDF page costs about
 * 1.5–3k tokens of text plus an image, an image at most ~1.6k. A PDF whose pages can't be counted is assumed to
 * have the most pages allowed. The real usage settles the hold afterwards.
 */
export function fileTokenBound(kind: "pdf" | "image", pages: number, maxPages: number): number {
  if (kind === "image") return 5_000;
  return (Math.min(pages > 0 ? pages : maxPages, maxPages) * 5_000) + 2_000;
}

const slots = new Map<string, number>();
/**
 * At most `limit` paid requests of one kind running at once per visitor (shared across servers through Redis,
 * with a 3-minute safety expiry). Returns a release function, or null when the visitor is at the limit.
 */
export async function acquireSlot(kind: string, ip: string, limit: number): Promise<(() => Promise<void>) | null> {
  const key = `aa:inflight:${kind}:${hashIp(ip)}`;
  const kv = sharedKv();
  const r = kv ? await kv.pipeline([["INCR", key], ["EXPIRE", key, 180]]) : null;
  const n = Number(r?.[0]);
  // Redis down: fall back to this server's own count rather than refusing every translation.
  if (kv && Number.isFinite(n)) {
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      // Never below zero (the key may have expired during a slow request), and never left without an expiry.
      await kv.pipeline([["EVAL", "local v = redis.call('DECR', KEYS[1]) if v <= 0 then redis.call('DEL', KEYS[1]) end return v", 1, key]]).catch(() => null);
    };
    if (n > limit) {
      await release();
      return null;
    }
    return release;
  }
  const here = slots.get(key) ?? 0;
  if (here >= limit) return null;
  slots.set(key, here + 1);
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    const left = (slots.get(key) ?? 1) - 1;
    if (left > 0) slots.set(key, left);
    else slots.delete(key);
  };
}

/** Today's known spend as a share of the daily budget (last known all-instances total, no Redis round trip). */
export function budgetShare(env: Record<string, string | undefined> = process.env, now = Date.now()): number {
  roll(now);
  const budget = budgetUsd(env);
  return budget > 0 ? total() / budget : 1;
}

/** For tests. */
export function resetSpend() {
  slots.clear();
  day = "";
  spent = 0;
  held = 0;
  shared = 0;
  perIp.clear();
  refused.clear();
}

/** Rough page count of a PDF (counts page objects); 0 if it can't tell. */
export function pdfPageCount(bytes: Uint8Array): number {
  // PDF names may escape letters ("/P#61ge" is "/Page"): decode them before counting.
  const s = Buffer.from(bytes).toString("latin1").replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  return (s.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

/**
 * Is this PDF small enough to send? Pages hidden in compressed object streams can't be counted without a PDF
 * parser, so such files are only accepted when small (≈ a few pages).
 */
export function pdfAllowed(bytes: Uint8Array, maxPages: number, maxUncountedBytes = 1_500_000): boolean {
  const pages = pdfPageCount(bytes);
  const raw = Buffer.from(bytes).toString("latin1");
  const hidden = raw.includes("/ObjStm") || /\/O(?:#62|b)(?:#6a|j)S/i.test(raw);
  if (pages > maxPages) return false;
  if (pages === 0 || hidden) return bytes.length <= maxUncountedBytes;
  return true;
}

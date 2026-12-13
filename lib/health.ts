/**
 * What the uptime monitor needs to know about the AI side, without a paid call: the last model error (kind only,
 * never the message text or anything from the visitor) and the last success. Kept in memory and, when the shared
 * store is set up, in Upstash so /api/health on any instance sees it. Never throws; writes are fire-and-forget.
 */
import { sharedKv } from "@/lib/kv";
import { count } from "@/lib/metrics";
import { coolDown, surgeOn } from "@/lib/surge";

export type AiErrorKind = "credit" | "auth" | "overloaded" | "rate_limit" | "timeout" | "other";
export interface AiState {
  lastErrorAt: number | null;
  lastErrorKind: AiErrorKind | null;
  lastOkAt: number | null;
  /** Times of recent "no credit" / "bad key" errors (last 24 h): a later success must not hide them. */
  authErrors?: number[];
  /** Times of recent "no credit / billing" errors only (last 24 h): says why written answers are paused. */
  creditErrors?: number[];
  /** Times of recent timeouts and rate limits (last 24 h): a few close together mean a slow or limiting provider. */
  slowEvents?: { t: number; kind: "timeout" | "rate_limit" }[];
}
const DAY_MS = 24 * 60 * 60_000;
const keepRecent = (xs: number[] | undefined, now: number) => (xs ?? []).filter((t) => now - t < DAY_MS).slice(-50);
type SlowEvent = { t: number; kind: "timeout" | "rate_limit" };
const keepSlow = (xs: SlowEvent[] | undefined, now: number) => (xs ?? []).filter((e) => now - e.t < DAY_MS).slice(-100);
const mergeSlow = (a: SlowEvent[] | undefined, b: SlowEvent[] | undefined, now: number) =>
  keepSlow([...new Map([...(a ?? []), ...(b ?? [])].map((e) => [`${e.t}|${e.kind}`, e])).values()].sort((x, y) => x.t - y.t), now);

const KEY = "aa:health:ai";
const TTL_S = 24 * 60 * 60;
let state: AiState = { lastErrorAt: null, lastErrorKind: null, lastOkAt: null };
let lastOkWrite = 0;

/** The useful category of an Anthropic API error (credit balance, bad key, overloaded…). */
export function classifyAiError(err: unknown): AiErrorKind {
  const e = err as { status?: number; message?: string; name?: string; error?: { error?: { type?: string; message?: string }; type?: string } } | null;
  const type = String(e?.error?.error?.type ?? e?.error?.type ?? "").toLowerCase();
  const msg = `${e?.name ?? ""} ${e?.message ?? String(err ?? "")} ${e?.error?.error?.message ?? ""}`.toLowerCase();
  // Out of credit shows as HTTP 400 "credit balance is too low", 402 / "billing_error", or a workspace usage limit.
  // A rate limit (429) or a rejected key / missing permission (401/403) is never an empty balance, whatever its wording.
  const notBilling = e?.status === 429 || e?.status === 401 || e?.status === 403 || ["rate_limit_error", "authentication_error", "permission_error"].includes(type);
  if (e?.status === 402 || type === "billing_error" || (!notBilling && /credit balance|billing|payment required|insufficient|purchase credits|spend limit|usage limit/.test(msg))) return "credit";
  if (e?.status === 401 || e?.status === 403 || /invalid x-api-key|authentication|permission/.test(msg)) return "auth";
  if (e?.status === 529 || /overloaded/.test(msg)) return "overloaded";
  if (e?.status === 429 || /rate limit/.test(msg)) return "rate_limit";
  if (/timeout|timed out|abort/.test(msg)) return "timeout";
  return "other";
}

function save() {
  const kv = sharedKv();
  if (!kv) return;
  // Merge other servers' recent credit/key errors first: the last writer must not erase them.
  void (async () => {
    const r = await kv.get(KEY).catch(() => null);
    let shared: number[] = [];
    let sharedCredit: number[] = [];
    let sharedSlow: SlowEvent[] = [];
    try {
      const stored = r?.ok && r.value ? (JSON.parse(r.value) as AiState) : null;
      shared = stored?.authErrors ?? [];
      sharedCredit = stored?.creditErrors ?? [];
      sharedSlow = stored?.slowEvents ?? [];
    } catch {
      shared = [];
    }
    const now = Date.now();
    state = {
      ...state,
      authErrors: keepRecent([...new Set([...shared, ...(state.authErrors ?? [])])].sort((a, b) => a - b), now),
      creditErrors: keepRecent([...new Set([...sharedCredit, ...(state.creditErrors ?? [])])].sort((a, b) => a - b), now),
      slowEvents: mergeSlow(sharedSlow, state.slowEvents, now),
    };
    await kv.setEx(KEY, JSON.stringify(state), TTL_S);
  })().catch(() => undefined);
}

export function noteAiError(err: unknown, now = Date.now()): AiErrorKind {
  const kind = classifyAiError(err);
  // A timeout is not an API error (our own deadline and wrong-language retries are normal), but several close together
  // mean a hanging provider: they are counted for the "degraded" signal on /api/health, nothing else.
  if (kind === "timeout") {
    state = { ...state, slowEvents: keepSlow([...(state.slowEvents ?? []), { t: now, kind: "timeout" }], now) };
    save();
    return kind;
  }
  // The provider's own error (type, status, message) says why, e.g. which permission or model; it never holds the key.
  const e = err as { status?: number; error?: { error?: { type?: string } }; message?: string } | null;
  console.warn(`[ai] ${kind} error: status ${e?.status ?? "?"} ${e?.error?.error?.type ?? ""} ${String(e?.message ?? err).slice(0, 200)}`);
  count(`ai_error_${kind}`);
  // Surge mode: the provider is limiting us or overloaded, so new written answers pause briefly everywhere
  // (lib/surge.ts coolingNow) instead of piling more calls onto it.
  if (surgeOn() && (kind === "rate_limit" || kind === "overloaded")) coolDown(err, now);
  if (kind === "rate_limit") state = { ...state, slowEvents: keepSlow([...(state.slowEvents ?? []), { t: now, kind: "rate_limit" }], now) };
  const authErrors = kind === "credit" || kind === "auth" ? [...keepRecent(state.authErrors, now), now] : keepRecent(state.authErrors, now);
  const creditErrors = kind === "credit" ? [...keepRecent(state.creditErrors, now), now] : keepRecent(state.creditErrors, now);
  state = { ...state, lastErrorAt: now, lastErrorKind: kind, authErrors, creditErrors };
  save();
  return kind;
}

export function noteAiOk(now = Date.now()) {
  state = { ...state, lastOkAt: now };
  if (now - lastOkWrite > 5 * 60_000) {
    lastOkWrite = now;
    save();
  }
}

/** This instance's view merged with the shared one (the most recent error and success win). */
export async function aiState(): Promise<AiState> {
  const kv = sharedKv();
  if (!kv) return state;
  const r = await kv.get(KEY);
  if (!r.ok || !r.value) return state;
  try {
    const s = JSON.parse(r.value) as AiState;
    const errFromShared = (s.lastErrorAt ?? 0) > (state.lastErrorAt ?? 0);
    return {
      lastErrorAt: errFromShared ? s.lastErrorAt : state.lastErrorAt,
      lastErrorKind: errFromShared ? s.lastErrorKind : state.lastErrorKind,
      lastOkAt: Math.max(s.lastOkAt ?? 0, state.lastOkAt ?? 0) || null,
      authErrors: [...new Set([...(s.authErrors ?? []), ...(state.authErrors ?? [])])].sort((a, b) => a - b).slice(-50),
      creditErrors: [...new Set([...(s.creditErrors ?? []), ...(state.creditErrors ?? [])])].sort((a, b) => a - b).slice(-50),
      slowEvents: mergeSlow(s.slowEvents, state.slowEvents, Date.now()),
    };
  } catch {
    return state;
  }
}

/**
 * "failing" when the latest event is an error of a kind that won't fix itself (no credit, bad key) in the last
 * hour, or several minutes of errors with no success since; else "ok" (or "idle" when nothing happened yet).
 */
export function aiStatus(s: AiState, now = Date.now()): "ok" | "failing" | "idle" {
  // A credit or key error in the last 15 minutes is failing even if a call succeeded since (e.g. one of two keys).
  if ((s.authErrors ?? []).some((t) => now - t < 15 * 60_000)) return "failing";
  if (!s.lastErrorAt && !s.lastOkAt) return "idle";
  const errorIsLatest = (s.lastErrorAt ?? 0) > (s.lastOkAt ?? 0);
  if (!errorIsLatest) return "ok";
  const age = now - (s.lastErrorAt ?? 0);
  if ((s.lastErrorKind === "credit" || s.lastErrorKind === "auth") && age < 60 * 60_000) return "failing";
  if (age < 30 * 60_000 && s.lastErrorKind !== "rate_limit") return "failing";
  return "ok";
}

/**
 * "rate_limit" or "timeout" when at least 5 rate limits or timeouts landed in the last 5 minutes (the more frequent kind
 * is named): the provider is limiting us or hanging, written answers are erroring, free search is untouched. Not an
 * outage by itself, so it does not change `ai.status`; the watchdog turns it into one deduplicated alert.
 */
export function isDegraded(s: AiState, now = Date.now()): "rate_limit" | "timeout" | null {
  const recent = (s.slowEvents ?? []).filter((e) => now - e.t < 5 * 60_000);
  if (recent.length < 5) return null;
  const limited = recent.filter((e) => e.kind === "rate_limit").length;
  return limited >= recent.length - limited ? "rate_limit" : "timeout";
}

/**
 * Recent "no credit" or "bad key" error on this instance with no success since: skip the model call and show the
 * paused message right away (saves the visitor a slow failure). Memory only, no store call.
 */
export function aiBlockedNow(now = Date.now()): boolean {
  return aiBlockKind(now) !== null;
}

/** Why written answers are skipped on this instance right now: the account is out of credit, or the key is rejected. */
export function aiBlockKind(now = Date.now()): "credit" | "auth" | null {
  const recent = state.lastErrorAt !== null && now - state.lastErrorAt < 10 * 60_000;
  const noOkSince = (state.lastOkAt ?? 0) < (state.lastErrorAt ?? 0);
  if (!recent || !noOkSince) return null;
  return state.lastErrorKind === "credit" || state.lastErrorKind === "auth" ? state.lastErrorKind : null;
}

/**
 * For /api/health: written answers are paused because the provider account has no credit (a billing error in the last
 * 30 minutes with no successful call since). Uses the merged shared state when the store answers, else this instance's.
 */
export function creditPaused(s: AiState, now = Date.now()): boolean {
  const last = Math.max(0, ...(s.creditErrors ?? []));
  return last > 0 && now - last < 30 * 60_000 && (s.lastOkAt ?? 0) < last;
}

/**
 * Is the API key itself accepted? Uses a free call (token counting, no spend), at most every 10 minutes
 * per instance, so an expired or revoked key shows as "failing" even when nobody has asked for an answer.
 * A rejected key is recorded like any auth error; success records nothing (it doesn't prove there is credit).
 */
const KEY_CHECK_MS = 10 * 60_000;
let keyCheck: { at: number; result: "ok" | "auth" | "unknown" } | null = null;
export async function checkAiKey(listModels: () => Promise<unknown>, now = Date.now()): Promise<"ok" | "auth" | "unknown"> {
  if (keyCheck && now - keyCheck.at < KEY_CHECK_MS) return keyCheck.result;
  let result: "ok" | "auth" | "unknown" = "ok";
  try {
    await listModels();
  } catch (err) {
    result = classifyAiError(err) === "auth" ? "auth" : "unknown";
    if (result === "auth") noteAiError(err, now);
  }
  keyCheck = { at: now, result };
  return result;
}

/** Recent credit/key errors, for /api/health. */
export function authErrorCounts(s: AiState, now = Date.now()) {
  const xs = s.authErrors ?? [];
  return { lastHour: xs.filter((t) => now - t < 60 * 60_000).length, last24h: xs.filter((t) => now - t < DAY_MS).length };
}

/** For tests. */
export function resetHealth() {
  state = { lastErrorAt: null, lastErrorKind: null, lastOkAt: null };
  lastOkWrite = 0;
  keyCheck = null;
}

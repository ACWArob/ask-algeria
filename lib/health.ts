/**
 * What the uptime monitor needs to know about the AI side, without a paid call: the last model error (kind only,
 * never the message text or anything from the visitor) and the last success. Kept in memory and, when the shared
 * store is set up, in Upstash so /api/health on any instance sees it. Never throws; writes are fire-and-forget.
 */
import { sharedKv } from "@/lib/kv";
import { count } from "@/lib/metrics";

export type AiErrorKind = "credit" | "auth" | "overloaded" | "rate_limit" | "timeout" | "other";
export interface AiState {
  lastErrorAt: number | null;
  lastErrorKind: AiErrorKind | null;
  lastOkAt: number | null;
  /** Times of recent "no credit" / "bad key" errors (last 24 h): a later success must not hide them. */
  authErrors?: number[];
}
const DAY_MS = 24 * 60 * 60_000;
const keepRecent = (xs: number[] | undefined, now: number) => (xs ?? []).filter((t) => now - t < DAY_MS).slice(-50);

const KEY = "aa:health:ai";
const TTL_S = 24 * 60 * 60;
let state: AiState = { lastErrorAt: null, lastErrorKind: null, lastOkAt: null };
let lastOkWrite = 0;

/** The useful category of an Anthropic API error (credit balance, bad key, overloaded…). */
export function classifyAiError(err: unknown): AiErrorKind {
  const e = err as { status?: number; message?: string; name?: string } | null;
  const msg = `${e?.name ?? ""} ${e?.message ?? String(err ?? "")}`.toLowerCase();
  if (/credit balance|billing|insufficient|purchase credits|spend limit|usage limit/.test(msg)) return "credit";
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
    try {
      shared = r?.ok && r.value ? ((JSON.parse(r.value) as AiState).authErrors ?? []) : [];
    } catch {
      shared = [];
    }
    const now = Date.now();
    state = { ...state, authErrors: keepRecent([...new Set([...shared, ...(state.authErrors ?? [])])].sort((a, b) => a - b), now) };
    await kv.setEx(KEY, JSON.stringify(state), TTL_S);
  })().catch(() => undefined);
}

export function noteAiError(err: unknown, now = Date.now()): AiErrorKind {
  const kind = classifyAiError(err);
  // Timeouts from our own deadline and wrong-language retries are normal; only real API problems are tracked.
  if (kind === "timeout") return kind;
  // The provider's own error (type, status, message) says why, e.g. which permission or model; it never holds the key.
  const e = err as { status?: number; error?: { error?: { type?: string } }; message?: string } | null;
  console.warn(`[ai] ${kind} error: status ${e?.status ?? "?"} ${e?.error?.error?.type ?? ""} ${String(e?.message ?? err).slice(0, 200)}`);
  count(`ai_error_${kind}`);
  const authErrors = kind === "credit" || kind === "auth" ? [...keepRecent(state.authErrors, now), now] : keepRecent(state.authErrors, now);
  state = { ...state, lastErrorAt: now, lastErrorKind: kind, authErrors };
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
 * Recent "no credit" or "bad key" error on this instance with no success since: skip the model call and show the
 * paused message right away (saves the visitor a slow failure). Memory only, no store call.
 */
export function aiBlockedNow(now = Date.now()): boolean {
  const recent = state.lastErrorAt !== null && now - state.lastErrorAt < 10 * 60_000;
  const noOkSince = (state.lastOkAt ?? 0) < (state.lastErrorAt ?? 0);
  return recent && noOkSince && (state.lastErrorKind === "credit" || state.lastErrorKind === "auth");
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

/**
 * Is there API credit? Token counting (above) is free and doesn't need credit, so an empty balance would only show
 * when a visitor's answer fails. This sends one tiny paid request (about 10 tokens, a fraction of a cent per day) at
 * most every 30 minutes per server; "no credit" is recorded like any credit error, so health turns failing.
 */
const CREDIT_CHECK_MS = 30 * 60_000;
let creditCheck: { at: number; result: "ok" | "credit" | "unknown" } | null = null;
export async function checkAiCredit(tinyCall: () => Promise<unknown>, now = Date.now()): Promise<"ok" | "credit" | "unknown"> {
  if (creditCheck && now - creditCheck.at < CREDIT_CHECK_MS) return creditCheck.result;
  let result: "ok" | "credit" | "unknown" = "ok";
  try {
    await tinyCall();
    noteAiOk(now);
  } catch (err) {
    const kind = classifyAiError(err);
    result = kind === "credit" ? "credit" : "unknown";
    if (kind === "credit" || kind === "auth") noteAiError(err, now);
  }
  creditCheck = { at: now, result };
  return result;
}

/** For tests. */
export function resetHealth() {
  creditCheck = null;
  state = { lastErrorAt: null, lastErrorKind: null, lastOkAt: null };
  lastOkWrite = 0;
  keyCheck = null;
}

import "server-only";
/**
 * Optional paid DeepSeek models on OpenRouter for the AI steps where the answer eval shows they match Claude.
 * Claude stays the fallback for every step. Everything is server-side and set by env:
 *   AI_PRIMARY_PROVIDER  off (default) | openrouter  (only zero-data-retention routing; nothing else is accepted)
 *   OPENROUTER_API_KEY   key (paid credit; ":free" models are never used: they cap at 50 requests a day)
 *   AI_PRIMARY_STEPS     comma list of steps that use DeepSeek (default: none):
 *     expand     language detection + search-query rewriting                 → Flash (instead of Haiku)
 *     translate  plain-text translations (files and images always go to Claude) → Flash
 *     answer     every written answer                                         → Pro
 *     overflow   written answers once spend reaches AI_OVERFLOW_AT (0.8) of the daily budget → Pro
 *   AI_PRIMARY_MODEL_PRO / _FLASH       default deepseek/deepseek-v4-pro and deepseek/deepseek-v4-flash
 *   AI_PRIMARY_PRICE_PRO_IN / _OUT, AI_PRIMARY_PRICE_FLASH_IN / _OUT
 *                        US$ per million tokens: OpenRouter never routes to a dearer provider, and the spending
 *                        guard reserves this much (Pro 1.0/2.0, Flash 0.15/0.30 by default)
 *   AI_PRIMARY_TIMEOUT_MS               default 12000
 * Every reply is checked (lib/answer-check.ts, or a parse check) and Claude answers instead on any error, timeout,
 * rate limit or failed check. Errors here never mark Claude as failing in the health check.
 */

/** Only OpenRouter with zero-data-retention routing is allowed (privacy review, 2026-12-05). */
export type ProviderId = "openrouter";
export type Tier = "pro" | "flash";

const TIERS: Record<Tier, { model: string; price: { in: number; out: number } }> = {
  pro: { model: "deepseek/deepseek-v4-pro", price: { in: 1.0, out: 2.0 } },
  flash: { model: "deepseek/deepseek-v4-flash", price: { in: 0.15, out: 0.3 } },
};

export interface PrimaryConfig {
  provider: ProviderId;
  tier: Tier;
  model: string;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  price: { in: number; out: number };
  extra: Record<string, unknown>;
  /** Key the spending guard prices this model under. */
  priceKey: string;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);

/** The configured DeepSeek model for a tier, or null when it is off or has no key. */
export function primaryConfig(env: Record<string, string | undefined> = process.env, tier: Tier = "flash"): PrimaryConfig | null {
  const provider = (env.AI_PRIMARY_PROVIDER ?? "off").trim().toLowerCase();
  if (provider !== "openrouter") return null;
  const apiKey = env.OPENROUTER_API_KEY?.trim() ?? "";
  if (!apiKey) return null;
  const T = tier.toUpperCase();
  const model = env[`AI_PRIMARY_MODEL_${T}`]?.trim() || TIERS[tier].model;
  // Never a ":free" model: 50 requests a day is not enough for a public site, and free routes may log prompts.
  if (model.endsWith(":free")) return null;
  const price = { in: num(env[`AI_PRIMARY_PRICE_${T}_IN`], TIERS[tier].price.in), out: num(env[`AI_PRIMARY_PRICE_${T}_OUT`], TIERS[tier].price.out) };
  return {
    provider: "openrouter",
    tier,
    model,
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey,
    timeoutMs: num(env.AI_PRIMARY_TIMEOUT_MS, 12_000),
    price,
    // Only providers that keep no prompts and don't train on them; never one dearer than what the guard reserves.
    extra: {
      reasoning: { enabled: false },
      provider: { data_collection: "deny", zdr: true, sort: "price", max_price: { prompt: price.in, completion: price.out } },
      usage: { include: true },
    },
    priceKey: `primary:openrouter:${model}`,
  };
}

export type Step = "expand" | "translate" | "answer" | "overflow";
const STEP_TIER: Record<Step, Tier> = { expand: "flash", translate: "flash", answer: "pro", overflow: "pro" };

/** The DeepSeek model for this step if the step is switched on (AI_PRIMARY_STEPS), else null. */
export function primaryFor(step: Step, env: Record<string, string | undefined> = process.env): PrimaryConfig | null {
  const steps = (env.AI_PRIMARY_STEPS ?? "").split(",").map((x) => x.trim().toLowerCase());
  if (!(step in STEP_TIER) || !steps.includes(step)) return null;
  return primaryConfig(env, STEP_TIER[step]);
}

/** Is any DeepSeek step on? Then /legal and About name OpenRouter. */
export function deepseekInUse(env: Record<string, string | undefined> = process.env): boolean {
  return (["expand", "translate", "answer", "overflow"] as Step[]).some((s) => primaryFor(s, env));
}

/** Share of the daily budget after which the overflow step tries DeepSeek first. */
export function overflowAt(env: Record<string, string | undefined> = process.env): number {
  const v = Number(env.AI_OVERFLOW_AT);
  return env.AI_OVERFLOW_AT && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8;
}

export class PrimaryError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly kind: "rate_limit" | "credit" | "auth" | "timeout" | "server" | "bad_reply" | "other",
    /** Seconds the provider asked us to wait (rate limit). */
    readonly retryAfterS?: number,
  ) {
    super(message);
  }
}

export interface PrimaryReply {
  text: string;
  /** True when the reply hit the token limit. */
  truncated: boolean;
  usage: { input_tokens: number; output_tokens: number; cost_usd?: number } | undefined;
}

/**
 * After a rate limit, a key/credit problem or a server error, skip that tier (Pro or Flash) for a while instead of
 * failing slowly. A single timeout or bad reply doesn't: the next request simply tries again.
 */
const coolUntil: Record<Tier, number> = { pro: 0, flash: 0 };
export function primaryCoolingDown(tier: Tier = "flash", now = Date.now()): boolean {
  return now < coolUntil[tier];
}
export function resetPrimary() {
  coolUntil.pro = 0;
  coolUntil.flash = 0;
}

function kindOf(status: number): PrimaryError["kind"] {
  if (status === 429) return "rate_limit";
  if (status === 402) return "credit";
  if (status === 401 || status === 403) return "auth";
  if (status >= 500) return "server";
  return "other";
}

/** Reasoning text some providers put inline. */
const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>\s*/g, "").replace(/^[\s\S]*?<\/think>\s*/, "");

/** How long to skip a tier after a failure, or 0 for failures that don't say anything about the next request. */
function coolFor(err: PrimaryError): number {
  if (err.kind === "credit" || err.kind === "auth") return 10 * 60_000;
  if (err.kind === "rate_limit") return Math.min(300, err.retryAfterS ?? 60) * 1000;
  if (err.kind === "server") return 60_000;
  return 0;
}

/** One non-streamed call (the reply is checked in full before anyone sees it). */
export async function callPrimary(...args: Parameters<typeof callOnce>): Promise<PrimaryReply> {
  const [cfg, , , , opts = {}] = args;
  if (opts.signal?.aborted) throw new PrimaryError("aborted", null, "other");
  try {
    return await callOnce(...args);
  } catch (err) {
    // A visitor who left is not the provider's fault.
    if (err instanceof PrimaryError && !opts.signal?.aborted) {
      const ms = coolFor(err);
      if (ms) coolUntil[cfg.tier] = Math.max(coolUntil[cfg.tier], (opts.now ?? Date.now)() + ms);
    }
    throw err;
  }
}

async function callOnce(
  cfg: PrimaryConfig,
  system: string,
  user: string,
  maxTokens: number,
  opts: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<PrimaryReply> {
  const timeoutMs = Math.max(500, opts.timeoutMs ?? cfg.timeoutMs);
  const now = opts.now ?? Date.now;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener("abort", onAbort);
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
        // OpenRouter attribution headers: a generic name, nothing about the visitor.
        ...(cfg.provider === "openrouter" ? { "X-Title": "Ask Algeria" } : {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: maxTokens,
        temperature: 0.2,
        stream: false,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...cfg.extra,
      }),
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
    const aborted = ctrl.signal.aborted;
    throw new PrimaryError(aborted ? `timed out after ${timeoutMs}ms` : String(err instanceof Error ? err.message : err), null, aborted ? "timeout" : "other");
  }
  try {
    if (!res.ok) {
      const kind = kindOf(res.status);
      const retryAfter = kind === "rate_limit" ? num(res.headers.get("retry-after") ?? undefined, 60) : undefined;
      const body = (await res.text().catch(() => "")).slice(0, 300);
      throw new PrimaryError(`HTTP ${res.status}: ${body}`, res.status, kind, retryAfter);
    }
    const json = (await res.json().catch(() => null)) as {
      error?: { message?: string; code?: number };
      choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    } | null;
    // OpenRouter can return 200 with an error object (e.g. the upstream provider failed).
    if (!json || json.error || !json.choices?.length) {
      const code = Number(json?.error?.code);
      throw new PrimaryError(`bad reply: ${json?.error?.message ?? "no choices"}`.slice(0, 300), Number.isFinite(code) ? code : null, Number.isFinite(code) ? kindOf(code) : "bad_reply");
    }
    const choice = json.choices[0];
    const text = stripThinking(choice.message?.content ?? "").trim();
    const u = json.usage;
    return {
      text,
      truncated: choice.finish_reason === "length",
      usage: u
        ? { input_tokens: u.prompt_tokens ?? 0, output_tokens: u.completion_tokens ?? 0, ...(typeof u.cost === "number" ? { cost_usd: u.cost } : {}) }
        : undefined,
    };
  } catch (err) {
    if (err instanceof PrimaryError) throw err;
    throw new PrimaryError(ctrl.signal.aborted ? `timed out after ${timeoutMs}ms` : String(err instanceof Error ? err.message : err), null, ctrl.signal.aborted ? "timeout" : "other");
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

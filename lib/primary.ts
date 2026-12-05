import "server-only";
/**
 * Optional low-cost model (e.g. DeepSeek) for the cheap, low-risk AI steps. Claude stays the main model for
 * written answers. Any OpenAI-compatible chat endpoint works. Everything is server-side and set by env:
 *   AI_PRIMARY_PROVIDER  off (default) | openrouter | nvidia | deepseek | custom
 *   AI_PRIMARY_MODEL     model id at that provider (each provider has a DeepSeek default)
 *   key                  OPENROUTER_API_KEY | NVIDIA_API_KEY | DEEPSEEK_API_KEY | AI_PRIMARY_API_KEY (custom)
 *   AI_PRIMARY_BASE_URL  custom provider only (…/v1)
 *   AI_PRIMARY_TIMEOUT_MS               default 12000
 *   AI_PRIMARY_PRICE_IN / _OUT          US$ per million tokens the spending guard reserves (per-provider default)
 *   AI_PRIMARY_STEPS     which steps use it (default "expand,overflow"):
 *     expand     language detection + search-query rewriting (instead of Haiku)
 *     overflow   written answers once today's spend reaches AI_OVERFLOW_AT of the daily budget (default 0.8)
 *     translate  plain-text translations (files and images always go to Claude)
 * The caller checks every reply (lib/answer-check.ts, or a parse check) and falls back to Claude on any error,
 * timeout, rate limit or failed check. Errors here never mark Claude as failing in the health check.
 */

export type ProviderId = "openrouter" | "nvidia" | "deepseek" | "custom";

interface Preset {
  baseUrl: string;
  keyEnv: string;
  model: string;
  /** US$ per million tokens: the most the guard assumes a call costs. */
  price: { in: number; out: number };
  /** Provider-specific body fields: no reasoning (plain answer, faster), privacy routing. */
  extra: (price: { in: number; out: number }) => Record<string, unknown>;
}

const PRESETS: Record<ProviderId, Preset> = {
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnv: "OPENROUTER_API_KEY",
    model: "deepseek/deepseek-v4.1-flash",
    price: { in: 0.3, out: 1.2 },
    // Only providers that keep no prompts and don't train on them; never one dearer than what the guard reserves.
    extra: (p) => ({
      reasoning: { enabled: false },
      provider: { data_collection: "deny", zdr: true, sort: "price", max_price: { prompt: p.in, completion: p.out } },
      usage: { include: true },
    }),
  },
  nvidia: {
    baseUrl: "https://integrate.api.nvidia.com/v1",
    keyEnv: "NVIDIA_API_KEY",
    model: "deepseek-ai/deepseek-v4.1-flash",
    price: { in: 0, out: 0 },
    extra: () => ({ chat_template_kwargs: { thinking: false } }),
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    keyEnv: "DEEPSEEK_API_KEY",
    model: "deepseek-chat",
    price: { in: 0.3, out: 1.2 },
    extra: () => ({}),
  },
  custom: {
    baseUrl: "",
    keyEnv: "AI_PRIMARY_API_KEY",
    model: "",
    price: { in: 5, out: 25 },
    extra: () => ({}),
  },
};

export interface PrimaryConfig {
  provider: ProviderId;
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

/** The configured first-choice model, or null when it is off or has no key. */
export function primaryConfig(env: Record<string, string | undefined> = process.env): PrimaryConfig | null {
  const provider = (env.AI_PRIMARY_PROVIDER ?? "off").trim().toLowerCase();
  if (!(provider in PRESETS)) return null;
  const p = PRESETS[provider as ProviderId];
  const apiKey = env[p.keyEnv]?.trim() ?? "";
  const baseUrl = (provider === "custom" ? env.AI_PRIMARY_BASE_URL ?? "" : p.baseUrl).replace(/\/+$/, "");
  const model = env.AI_PRIMARY_MODEL?.trim() || p.model;
  if (!apiKey || !baseUrl.startsWith("https://") || !model) return null;
  const price = { in: num(env.AI_PRIMARY_PRICE_IN, p.price.in), out: num(env.AI_PRIMARY_PRICE_OUT, p.price.out) };
  return {
    provider: provider as ProviderId,
    model,
    baseUrl,
    apiKey,
    timeoutMs: num(env.AI_PRIMARY_TIMEOUT_MS, 12_000),
    price,
    extra: p.extra(price),
    priceKey: `primary:${provider}:${model}`,
  };
}

export type Step = "expand" | "overflow" | "translate";
const STEPS: Step[] = ["expand", "overflow", "translate"];

/** The configured model if it is on and handles this step. */
export function primaryFor(step: Step, env: Record<string, string | undefined> = process.env): PrimaryConfig | null {
  const steps = (env.AI_PRIMARY_STEPS ?? "expand,overflow").split(",").map((x) => x.trim().toLowerCase());
  if (!STEPS.includes(step) || !steps.includes(step)) return null;
  return primaryConfig(env);
}

/** Share of the daily budget after which written answers try the low-cost model first. */
export function overflowAt(env: Record<string, string | undefined> = process.env): number {
  const v = Number(env.AI_OVERFLOW_AT);
  return env.AI_OVERFLOW_AT && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8;
}

export class PrimaryError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly kind: "rate_limit" | "credit" | "auth" | "timeout" | "server" | "bad_reply" | "other",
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

/** After a rate limit or a key/credit problem, skip the first-choice model for a while instead of failing slowly. */
let coolUntil = 0;
export function primaryCoolingDown(now = Date.now()): boolean {
  return now < coolUntil;
}
export function resetPrimary() {
  coolUntil = 0;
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

let retryAfterS = 60;
/** How long to skip the model after a failure: a broken or slow endpoint must not delay every request. */
function coolFor(kind: PrimaryError["kind"]): number {
  if (kind === "credit" || kind === "auth") return 10 * 60_000;
  if (kind === "rate_limit") return retryAfterS * 1000;
  return 60_000;
}

/** One non-streamed call (the reply is checked in full before anyone sees it). */
export async function callPrimary(...args: Parameters<typeof callOnce>): Promise<PrimaryReply> {
  const opts = args[4] ?? {};
  if (opts.signal?.aborted) throw new PrimaryError("aborted", null, "other");
  retryAfterS = 60;
  try {
    return await callOnce(...args);
  } catch (err) {
    // A visitor who left is not the provider's fault.
    if (err instanceof PrimaryError && !opts.signal?.aborted) coolUntil = Math.max(coolUntil, (opts.now ?? Date.now)() + coolFor(err.kind));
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
      if (kind === "rate_limit") retryAfterS = Math.min(300, num(res.headers.get("retry-after") ?? undefined, 60));
      const body = (await res.text().catch(() => "")).slice(0, 300);
      throw new PrimaryError(`HTTP ${res.status}: ${body}`, res.status, kind);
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

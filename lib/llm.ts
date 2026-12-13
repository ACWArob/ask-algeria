import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { MODELS } from "@/lib/config";
import { expandSystemPrompt } from "@/lib/prompts";
import { detectLanguage, glossaryQueries } from "@/lib/detect";
import { isLocale, type Locale } from "@/lib/i18n";
import { noteAiError, noteAiOk } from "@/lib/health";
import { registerPrice, reserveAiCall, textTokenBound, unbilledRejection, type Usage } from "@/lib/spend";
import { callPrimary, primaryCoolingDown, primaryFor } from "@/lib/primary";

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set (or set MOCK_LLM=1)");
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
  return client;
}

export interface Expansion {
  lang: Locale | null;
  queries: string[];
  topic: string;
  /** The model call failed and the heuristic fallback was used (answers built on it are not cached). */
  fellBack?: boolean;
  skipped?: boolean;
  /** Done by the low-cost model (lib/primary.ts) instead of Haiku. */
  via?: "primary";
}

/** Haiku: detect language + produce FR/AR/EN search queries. Falls back to heuristics on any failure. */
/**
 * Reads the expansion reply. A reply cut off by the token limit is not valid JSON: keep the language and the
 * queries that did arrive rather than throwing them away. Returns null when nothing usable is there.
 */
export function parseExpansion(text: string): { lang?: unknown; queries?: Record<string, unknown>; topic?: unknown } | null {
  const from = text.indexOf("{");
  if (from === -1) return null;
  try {
    return JSON.parse(text.slice(from, text.lastIndexOf("}") + 1));
  } catch {
    const lang = text.match(/"lang"\s*:\s*"([a-z]{2})"/)?.[1];
    const at = text.indexOf('"queries"');
    if (at === -1) return lang ? { lang } : null;
    const queries: Record<string, string[]> = {};
    // Each "fr"/"ar"/"en" array, complete strings only.
    for (const m of text.slice(at).matchAll(/"(fr|ar|en)"\s*:\s*\[([^\]]*)/g)) {
      queries[m[1]] = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
    }
    return { lang, queries };
  }
}

/** Haiku: detect language + produce FR/AR/EN search queries. Falls back to heuristics on any failure. */
export async function expandQuery(question: string, context = ""): Promise<Expansion> {
  const fallback: Expansion = { lang: detectLanguage(question), queries: [question, ...glossaryQueries(context ? `${context} ${question}` : question)], topic: "", fellBack: true };
  const system = expandSystemPrompt();
  const message = context ? `Previous question in this conversation (context only): ${context}\n\nQuestion: ${question}` : question;
  const maxTokens = 700;
  // Low-cost model first when AI_PRIMARY_STEPS includes "expand" (lib/primary.ts). Its reply must parse into
  // usable queries in a known language; otherwise Haiku does the step as before.
  const cheap = primaryFor("expand");
  if (cheap && !primaryCoolingDown(cheap.tier)) {
    registerPrice(cheap.priceKey, cheap.price);
    const pTicket = await reserveAiCall(cheap.priceKey, textTokenBound(system, message), maxTokens);
    if (!pTicket.ok) return { ...fallback, skipped: true };
    let usage: Usage | undefined;
    try {
      const reply = await callPrimary(cheap, system, message, maxTokens, { timeoutMs: Math.min(cheap.timeoutMs, 2500) });
      usage = reply.usage;
      const json = parseExpansion(reply.text);
      const built = json && isLocale(json.lang) ? fromExpansion(json, question, fallback) : null;
      if (built && built.queries.length > 1) return { ...built, via: "primary" };
      console.warn("[expand] low-cost model reply unusable; asking Haiku");
    } catch (err) {
      if (unbilledRejection(err, false)) usage = {};
      console.warn("[expand] low-cost model failed; asking Haiku:", err instanceof Error ? err.message : err);
    } finally {
      await pTicket.finish(usage);
    }
  }
  const ticket = await reserveAiCall(MODELS.expand, textTokenBound(system, message), maxTokens);
  if (!ticket.ok) return { ...fallback, skipped: true };
  let res: Anthropic.Message | undefined;
  try {
    res = await anthropic().messages.create({
      model: MODELS.expand,
      max_tokens: maxTokens,
      thinking: { type: "disabled" },
      system,
      messages: [{ role: "user", content: message }],
    }, { timeout: 2200, maxRetries: 0 });
  } catch (err) {
    // Only a failed API call counts as an AI problem (health, alerts).
    console.error("[expand] falling back to heuristic:", err instanceof Error ? err.message : err);
    noteAiError(err);
    return fallback;
  } finally {
    await ticket.finish(res?.usage);
  }
  noteAiOk();
  // A 200 that is not a message (a proxy or captive page) has no content: treat it as an unreadable reply.
  const text = (Array.isArray(res?.content) ? res.content : []).map((b) => (b?.type === "text" ? b.text : "")).join("");
  const json = parseExpansion(text);
  // An unreadable reply is not an outage: use the heuristic queries, don't mark the AI as failing.
  if (!json) {
    console.warn("[expand] unreadable reply; using heuristic queries");
    return fallback;
  }
  return fromExpansion(json, question, fallback);
}

/** Search queries from a parsed expansion reply; the heuristic queries when it has none. */
function fromExpansion(json: NonNullable<ReturnType<typeof parseExpansion>>, question: string, fallback: Expansion): Expansion {
  const qs: string[] = [question];
  for (const k of ["fr", "ar", "en"]) {
    const v = json.queries?.[k];
    if (Array.isArray(v)) for (const q of v) if (typeof q === "string" && q.trim()) qs.push(q.trim().slice(0, 200));
  }
  if (qs.length === 1) return { ...fallback, lang: isLocale(json.lang) ? json.lang : fallback.lang };
  return {
    lang: isLocale(json.lang) ? json.lang : fallback.lang,
    queries: [...new Set(qs)].slice(0, 12),
    topic: typeof json.topic === "string" ? json.topic : "",
  };
}

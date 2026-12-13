/**
 * Money-related failures, all with mocked providers and a fake Redis (no paid call, no vendor request):
 * - the provider says "credit balance too low" / billing error → written answers pause with a localized free-search
 *   notice, one provider call only (no Sonnet retry), and /api/health reports it so the watchdog alerts;
 * - the shared store (Upstash free-tier quota used up) fails → the paid path fails closed, free search still works.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Kv, setSharedKv } from "@/lib/kv";
import { allowAi, budgetState, reserveAiCall, resetSpend } from "@/lib/spend";
import { aiBlockKind, classifyAiError, noteAiError, resetHealth } from "@/lib/health";
import { resetSurge } from "@/lib/surge";
import { resetAnswerStore } from "@/lib/answer-cache";
import { isPausedReply, PAUSE_MARK } from "@/components/stream";
import type { Locale } from "@/lib/i18n";
import { fakeUpstash } from "./fake-upstash";

const { create, stream, checkBotId } = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn(), checkBotId: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("botid/server", () => ({ checkBotId }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create, stream, countTokens: vi.fn() }; } }));

const LANGS: Locale[] = ["en", "fr", "ar", "dz"];
const QUESTION: Record<Locale, string> = {
  en: "How do I renew my passport in Algiers?",
  fr: "Comment renouveler mon passeport à Alger ?",
  ar: "كيف أجدد جواز السفر في الجزائر العاصمة؟",
  dz: "كيفاش نجدد الباسبور تاعي في وهران؟",
};
const env = (vars: Record<string, string>) => {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  env({ MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", FAQ_MODE: "off", PUBLIC_SITE: "", VERCEL: "", BOTID: "off", SURGE_MODE: "", RATE_LIMIT_PER_MIN: "100000", SURGE_RATE_LIMIT_PER_MIN: "100000" });
  setSharedKv(fakeUpstash().kv);
  resetSpend();
  resetSurge();
  resetHealth();
  resetAnswerStore();
  create.mockResolvedValue({ content: [{ type: "text", text: '{"lang":"en","queries":{"en":["passport renewal"]}}' }], usage: { input_tokens: 100, output_tokens: 30 } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setSharedKv(undefined);
});

async function ask(lang: Locale) {
  create.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ lang, queries: { en: ["passport renewal"] } }) }], usage: { input_tokens: 100, output_tokens: 30 } });
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: QUESTION[lang], lang }) }));
  const raw = await res.text();
  const nl = raw.indexOf("\n");
  return { res, raw, text: raw.slice(nl + 1).replace(PAUSE_MARK, "") };
}
async function health() {
  const { GET } = await import("@/app/api/health/route");
  return (await GET(new Request("http://test/api/health"))).json() as Promise<{ store: string; ai: { paused: string | null; credit: string | null; status: string }; ok: boolean }>;
}

/** The provider rejects the call the way Anthropic does when the account has no credit or a billing problem. */
const BILLING_ERRORS: [string, object][] = [
  ["HTTP 400 credit balance too low", Object.assign(new Error("400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.\"}}"), { status: 400 })],
  ["HTTP 402 billing_error", Object.assign(new Error("There's an issue with your billing or payment details."), { status: 402, error: { type: "error", error: { type: "billing_error", message: "There's an issue with your billing or payment details." } } })],
  ["workspace usage limit reached", Object.assign(new Error("You have reached your specified workspace API usage limits."), { status: 400 })],
  ["status 402 with no message", Object.assign(new Error("Payment Required"), { status: 402 })],
];
function failStream(err: unknown) {
  stream.mockImplementation(() => ({
    async *[Symbol.asyncIterator]() { throw err; },
    abort: vi.fn(),
    finalMessage: async () => ({}),
  }));
}

describe("provider billing errors", () => {
  it.each(BILLING_ERRORS)("%s is classified as credit", (_, err) => {
    expect(classifyAiError(err)).toBe("credit");
  });

  it.each(BILLING_ERRORS.flatMap(([name, err]) => LANGS.map((lang) => [name, err, lang] as const)))(
    "%s → free-search-only notice in %s, one provider call, no Sonnet fallback",
    async (_, err, lang) => {
      failStream(err);
      const { raw, text } = await ask(lang);
      expect(isPausedReply(raw)).toBe(true);
      expect(raw).not.toContain("\u0000ERROR");
      expect(text.trim().length).toBeGreaterThan(40);
      if (lang === "en") expect(text).toMatch(/written answers are paused/i);
      else if (lang === "fr") expect(text).toMatch(/réponses rédigées sont suspendues/i);
      else expect(text).toMatch(/[؀-ۿ]/);
      // Billing/credit is never shown to the visitor.
      expect(text).not.toMatch(/credit|billing|payment|crédit|facturation|رصيد/i);
      expect(stream).toHaveBeenCalledTimes(1);
      expect(aiBlockKind()).toBe("credit");
    },
  );

  it.each(LANGS)("the next question in %s skips the provider and says so", async (lang) => {
    failStream(BILLING_ERRORS[0][1]);
    await ask(lang);
    stream.mockClear();
    const { raw, text } = await ask(lang);
    expect(isPausedReply(raw)).toBe(true);
    expect(text).not.toMatch(/credit|billing/i);
    expect(stream).not.toHaveBeenCalled();
  });

  it("health reports provider_credit so the watchdog alerts, without a store", async () => {
    setSharedKv(null);
    noteAiError(BILLING_ERRORS[1][1]);
    const h = await health();
    expect(h.ai.paused).toBe("provider_credit");
    expect(h.ai.credit).toBe("exhausted");
    expect(h.ai.status).toBe("failing");
    expect(h.ok).toBe(true); // free search still healthy
  });

  it("health shows the credit pause from another instance through the shared store, and clears after a success", async () => {
    const fake = fakeUpstash();
    setSharedKv(fake.kv);
    noteAiError(BILLING_ERRORS[0][1]);
    await new Promise((r) => setTimeout(r, 20)); // the state write is fire-and-forget
    expect((await health()).ai.paused).toBe("provider_credit");
    const { noteAiOk } = await import("@/lib/health");
    noteAiOk(Date.now() + 1);
    // a later success on the same server clears it
    const { creditPaused, aiState } = await import("@/lib/health");
    expect(creditPaused(await aiState(), Date.now() + 2)).toBe(false);
  });

  it("a rate limit or a permission error that mentions limits or billing is not an empty balance", () => {
    expect(classifyAiError(Object.assign(new Error("Your organization has exceeded its usage limit for this minute"), { status: 429, error: { error: { type: "rate_limit_error" } } }))).toBe("rate_limit");
    expect(classifyAiError(Object.assign(new Error("This key does not have permission to use billing features"), { status: 403, error: { error: { type: "permission_error" } } }))).toBe("auth");
  });

  it("an ordinary bad request is not a billing error", () => {
    expect(classifyAiError(Object.assign(new Error("max_tokens must be positive"), { status: 400 }))).toBe("other");
  });
});

describe("shared store quota exhausted (Upstash free tier)", () => {
  const exhausted: [string, () => Promise<Response>][] = [
    ["HTTP 429", async () => new Response("max daily request limit exceeded", { status: 429 })],
    ["HTTP 400 command error", async () => Response.json({ error: "ERR max requests limit exceeded. Limit: 500000, Usage: 500000." }, { status: 400 })],
    ["HTTP 200 with a per-command error", async () => Response.json([{ error: "ERR max requests limit exceeded" }, { error: "ERR max requests limit exceeded" }])],
  ];
  const dead = (f: () => Promise<Response>) => new Kv({ url: "https://quota.test", token: "t", fetch: f, now: () => Date.now() });

  it.each(exhausted)("%s: the paid-answer gate fails closed", async (_, f) => {
    env({ VERCEL: "1", AUTH_SECRET: "s", AI_HOURLY_PER_IP: "10" });
    setSharedKv(dead(f));
    expect(await allowAi("1.2.3.4", "ask")).toEqual({ ok: false, reason: "disabled" });
    expect(await reserveAiCall("claude-haiku-5-5", 1000, 1000)).toEqual({ ok: false, reason: "disabled" });
  });

  it.each(exhausted)("%s: /api/ask shows the paused notice, no provider call; free search still answers", async (_, f) => {
    env({ VERCEL: "1", AUTH_SECRET: "s" });
    setSharedKv(dead(f));
    const { raw } = await ask("en");
    expect(isPausedReply(raw)).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    const { POST } = await import("@/app/api/search/route");
    const res = await POST(new Request("http://test/api/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: QUESTION.en, lang: "en" }) }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { guides?: unknown[]; pages?: unknown[]; refusal?: string };
    expect(body.refusal).toBeUndefined();
    expect((body.guides?.length ?? 0) + (body.pages?.length ?? 0)).toBeGreaterThan(0);
  });

  it.each(exhausted)("%s: /api/health still answers and reports the store as down for the watchdog", async (_, f) => {
    setSharedKv(dead(f));
    const h = await health();
    expect(h.ok).toBe(true);
    expect(h.store).toBe("down");
    expect((await budgetState()).store).toBe("down");
  });
});

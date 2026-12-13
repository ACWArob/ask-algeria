/**
 * Provider failures with mocked responses only (no paid call, no vendor request, no message sent):
 * - a call that failed before any output reached us (HTTP 4xx/5xx, rate limit, overloaded, dropped connection,
 *   timeout) releases its budget hold, so a burst of 429s/5xx/timeouts cannot use up the daily budget; a failure after
 *   output started (cut mid-answer) stays charged;
 * - the app owns the retry, so every provider call says maxRetries 0;
 * - slow or rate-limited providers show on /api/health (degraded) so the watchdog can alert; free search keeps working;
 * - a 200 reply that is not a message (captive page, proxy) falls back instead of a 500.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharedKv } from "@/lib/kv";
import { reserveAiCall, resetSpend, spentToday } from "@/lib/spend";
import { classifyAiError, noteAiError, resetHealth } from "@/lib/health";
import { resetSurge } from "@/lib/surge";
import { resetAnswerStore } from "@/lib/answer-cache";
import { isPausedReply } from "@/components/stream";

const { create, stream, checkBotId } = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn(), checkBotId: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("botid/server", () => ({ checkBotId }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create, stream, countTokens: vi.fn() }; } }));

const env = (vars: Record<string, string>) => {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
};
beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  env({ MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", FAQ_MODE: "off", PUBLIC_SITE: "", VERCEL: "", BOTID: "off", SURGE_MODE: "", RATE_LIMIT_PER_MIN: "100000", SURGE_RATE_LIMIT_PER_MIN: "100000", AI_HOURLY_PER_IP: "0", AI_DAILY_PER_IP: "0", AI_DAILY_BUDGET_USD: "1" });
  setSharedKv(null);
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

let n = 0;
async function ask(question = "How do I renew my passport in Algiers?") {
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.1.${Math.floor(++n / 250)}.${n % 250}` }, body: JSON.stringify({ question, lang: "en" }) }));
  return { res, raw: await res.text() };
}
const failing = (err: unknown, wroteFirst = "") => stream.mockImplementation(() => ({
  async *[Symbol.asyncIterator]() {
    if (wroteFirst) yield { type: "content_block_delta", delta: { type: "text_delta", text: wroteFirst } };
    throw err;
  },
  abort: vi.fn(),
  finalMessage: async () => ({}),
}));
const apiError = (status: number, type: string, message: string) => Object.assign(new Error(message), { status, error: { type: "error", error: { type, message } } });

describe("a call the provider refused costs nothing", () => {
  it.each([
    ["429 rate limit", apiError(429, "rate_limit_error", "rate limited")],
    ["400 bad request", apiError(400, "invalid_request_error", "messages: text content blocks must be non-empty")],
    ["529 overloaded (explicit type, nothing generated)", apiError(529, "overloaded_error", "Overloaded")],
  ])("%s: 40 failing requests leave the budget untouched and answers not paused", async (_, err) => {
    failing(err);
    for (let i = 0; i < 40; i++) await ask();
    expect(spentToday()).toBeLessThan(0.05); // only the successful (billed) rewrite calls
    stream.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() { yield { type: "content_block_delta", delta: { type: "text_delta", text: "A real answer." } }; },
      abort: vi.fn(),
      finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason: "end_turn" }),
    }));
    resetHealth(); // a 4xx ban window from the burst does not matter for this check
    const { raw } = await ask();
    expect(isPausedReply(raw)).toBe(false);
    expect(raw).toContain("A real answer.");
  }, 60_000);

  it("the hold is released exactly once and a repeated finish changes nothing", async () => {
    const t = await reserveAiCall("claude-haiku-5-5", 10_000, 1_000);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    await t.finish({});
    const after = spentToday();
    await t.finish({ input_tokens: 99_999, output_tokens: 99_999 });
    expect(spentToday()).toBe(after);
    expect(after).toBe(0);
  });

  it("reported token usage is kept when the provider did bill", async () => {
    const t = await reserveAiCall("claude-haiku-5-5", 10_000, 1_000);
    if (!t.ok) throw new Error("budget");
    await t.finish({ input_tokens: 4_000, output_tokens: 500 });
    expect(spentToday()).toBeGreaterThan(0);
    expect(spentToday()).toBeLessThan(0.01);
  });
});

describe("a failure before any output releases the hold (r2-30)", () => {
  it.each([
    ["500", apiError(500, "api_error", "Internal server error")],
    ["503", apiError(503, "api_error", "Service unavailable")],
    ["a timeout with no status", Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" })],
    ["a dropped connection", Object.assign(new Error("Connection error."), { name: "APIConnectionError" })],
  ])("%s: 12 failing requests leave the budget untouched", async (_, err) => {
    failing(err);
    for (let i = 0; i < 12; i++) await ask();
    expect(spentToday()).toBeLessThan(0.05); // only the successful (billed) rewrite calls
  }, 60_000);
});

describe("a failure after output started stays charged (the spend bound holds)", () => {
  it.each([
    ["a 500 after text was streamed", apiError(500, "api_error", "Internal server error"), "Partial answer text that is long enough to count as output. "],
    ["a 429 after text was already streamed", apiError(429, "rate_limit_error", "rate limited"), "Partial answer text that is long enough to count as output. "],
  ])("%s", async (_, err, wrote) => {
    failing(err, wrote);
    await ask();
    expect(spentToday()).toBeGreaterThan(0.001);
  });
});

describe("the app owns the retry", () => {
  it("every provider call says maxRetries 0", async () => {
    failing(apiError(500, "api_error", "boom"));
    await ask();
    expect(stream.mock.calls.length).toBeGreaterThan(0);
    for (const call of stream.mock.calls) expect(call[1]?.maxRetries).toBe(0);
    for (const call of create.mock.calls) expect(call[1]?.maxRetries).toBe(0);
  });
});

describe("a slow or rate-limited provider shows up on health", () => {
  const health = async () => {
    const { GET } = await import("@/app/api/health/route");
    return (await GET(new Request("http://test/api/health"))).json() as Promise<{ ok: boolean; ai: { status: string; degraded?: string | null } }>;
  };
  it("5 rate limits in normal mode: degraded rate_limit, free search healthy; one is not", async () => {
    noteAiError(apiError(429, "rate_limit_error", "slow down"));
    expect((await health()).ai.degraded ?? null).toBeNull();
    for (let i = 0; i < 4; i++) noteAiError(apiError(429, "rate_limit_error", "slow down"));
    const h = await health();
    expect(h.ai.degraded).toBe("rate_limit");
    expect(h.ok).toBe(true);
  });
  it("5 timeouts: degraded timeout", async () => {
    for (let i = 0; i < 5; i++) noteAiError(Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }));
    expect((await health()).ai.degraded).toBe("timeout");
  });
  it("it clears once the events are old", async () => {
    const { aiState, isDegraded } = await import("@/lib/health");
    for (let i = 0; i < 5; i++) noteAiError(apiError(429, "rate_limit_error", "x"), Date.now() - 20 * 60_000);
    expect(isDegraded(await aiState())).toBeNull();
  });
  it("classifies a hang abort as a timeout", () => {
    expect(classifyAiError(Object.assign(new Error("Request was aborted."), { name: "APIUserAbortError" }))).toBe("timeout");
  });
});

describe("a success reply that is not a message", () => {
  it.each([["an empty object", {}], ["a captive-page string", "<html>Sign in to the network</html>"], ["content that is not a list", { content: "nope" }]])("%s: falls back, no 500", async (_, reply) => {
    create.mockResolvedValue(reply);
    stream.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() { yield { type: "content_block_delta", delta: { type: "text_delta", text: "Still answered." } }; },
      abort: vi.fn(),
      finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason: "end_turn" }),
    }));
    const { res, raw } = await ask();
    expect(res.status).toBe(200);
    expect(raw).toContain("Still answered.");
  });
});

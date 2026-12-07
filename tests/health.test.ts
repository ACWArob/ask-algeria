import { beforeEach, describe, expect, it, vi } from "vitest";
import { aiBlockedNow, aiStatus, classifyAiError, noteAiError, noteAiOk, resetHealth } from "@/lib/health";
import { setSharedKv } from "@/lib/kv";

vi.mock("server-only", () => ({}));

beforeEach(() => {
  resetHealth();
  setSharedKv(null);
});

describe("AI health for the uptime monitor", () => {
  it("names the errors that matter", () => {
    expect(classifyAiError({ status: 400, message: "Your credit balance is too low to access the Anthropic API." })).toBe("credit");
    expect(classifyAiError({ status: 401, message: "invalid x-api-key" })).toBe("auth");
    expect(classifyAiError({ status: 529, message: "Overloaded" })).toBe("overloaded");
    expect(classifyAiError({ status: 429, message: "rate limit" })).toBe("rate_limit");
    expect(classifyAiError(new Error("Request timed out."))).toBe("timeout");
  });

  it("is failing after a credit error, ok again after a success, and skips calls while out of credit", () => {
    const t = 1_000_000;
    expect(aiStatus({ lastErrorAt: null, lastErrorKind: null, lastOkAt: null }, t)).toBe("idle");
    noteAiError({ status: 400, message: "credit balance is too low" }, t);
    expect(aiBlockedNow(t + 60_000)).toBe(true);
    expect(aiBlockedNow(t + 11 * 60_000)).toBe(false); // try again after 10 minutes (credits may be reloaded)
    expect(aiStatus({ lastErrorAt: t, lastErrorKind: "credit", lastOkAt: null }, t + 30 * 60_000)).toBe("failing");
    noteAiOk(t + 2 * 60_000);
    expect(aiBlockedNow(t + 3 * 60_000)).toBe(false);
    expect(aiStatus({ lastErrorAt: t, lastErrorKind: "credit", lastOkAt: t + 1 }, t + 2)).toBe("ok");
    // our own timeouts aren't API outages
    resetHealth();
    noteAiError(new Error("Request timed out."), t);
    expect(aiBlockedNow(t + 1)).toBe(false);
  });
});

describe("/api/health", () => {
  it("checks access without making a billable request even with a configured key", async () => {
    const llm = await import("@/lib/llm");
    const countTokens = vi.fn().mockResolvedValue({ input_tokens: 1 });
    const create = vi.fn().mockResolvedValue({});
    const client = vi.spyOn(llm, "anthropic").mockReturnValue(
      { messages: { countTokens, create } } as unknown as ReturnType<typeof llm.anthropic>,
    );
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("MOCK_LLM", "0");
    vi.stubEnv("AI_CREDIT_CHECK", "on");
    try {
      const { GET } = await import("@/app/api/health/route");
      const response = await GET(new Request("http://x/api/health"));
      expect((await response.json()).ai.access).toBe("ok");
      expect(countTokens).toHaveBeenCalledOnce();
      expect(create).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      client.mockRestore();
    }
  });

  it("answers 200 with search working and nothing private", async () => {
    const { GET } = await import("@/app/api/health/route");
    const r = await GET(new Request("http://x/api/health"));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ ok: true, search: "ok", store: "none", ai: { status: "idle", paused: null } });
    expect(j.pages).toBeGreaterThan(100);
    expect(JSON.stringify(j)).not.toMatch(/key|token|password/i);
  });
});

describe("query expansion reply", () => {
  it("a reply cut off by the token limit keeps the queries that arrived (not an AI failure)", async () => {
    const { parseExpansion } = await import("@/lib/llm");
    const cut = '{"lang":"ar","queries":{"fr":["renouvellement passeport","passeport biométrique"],"ar":["تجديد جواز السفر"],"en":["passport ren';
    expect(parseExpansion(cut)).toEqual({ lang: "ar", queries: { fr: ["renouvellement passeport", "passeport biométrique"], ar: ["تجديد جواز السفر"], en: [] } });
    expect(parseExpansion('{"lang":"en","queries":{"en":["a"]},"topic":"t"}')).toEqual({ lang: "en", queries: { en: ["a"] }, topic: "t" });
    expect(parseExpansion("no json here")).toBeNull();
  });
});

describe("active key check (free, no model call)", () => {
  beforeEach(() => resetHealth());

  it("a rejected key shows as failing even when nobody asked anything (live: key expired unnoticed)", async () => {
    const { checkAiKey, aiState } = await import("@/lib/health");
    const list = vi.fn().mockRejectedValue(Object.assign(new Error("invalid x-api-key"), { status: 401 }));
    expect(await checkAiKey(list, 1_000)).toBe("auth");
    expect(aiStatus(await aiState(), 1_000)).toBe("failing");
    // Cached for 10 minutes: no second call.
    expect(await checkAiKey(list, 1_000 + 9 * 60_000)).toBe("auth");
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("a working key or a network blip changes nothing", async () => {
    const { checkAiKey, aiState } = await import("@/lib/health");
    expect(await checkAiKey(vi.fn().mockResolvedValue({}), 1_000)).toBe("ok");
    expect(aiStatus(await aiState(), 1_000)).toBe("idle");
    resetHealth();
    expect(await checkAiKey(vi.fn().mockRejectedValue(new TypeError("fetch failed")), 1_000)).toBe("unknown");
    expect(aiStatus(await aiState(), 1_000)).toBe("idle");
  });
});

describe("recent credit/key errors", () => {
  it("stay failing for 15 minutes even after a later success, and are counted", async () => {
    const { noteAiError, noteAiOk, aiState, aiStatus, authErrorCounts, resetHealth } = await import("@/lib/health");
    resetHealth();
    const t = 1_800_000_000_000;
    noteAiError({ status: 401, message: "invalid x-api-key" }, t);
    noteAiOk(t + 1000);
    const s = await aiState();
    expect(aiStatus(s, t + 2000)).toBe("failing");
    expect(authErrorCounts(s, t + 2000)).toEqual({ lastHour: 1, last24h: 1 });
    expect(aiStatus(s, t + 16 * 60_000)).toBe("ok");
  });
});

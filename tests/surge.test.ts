import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPausedReply } from "@/components/stream";
import { Kv, setSharedKv } from "@/lib/kv";
import { allowAi, budgetUsd, resetSpend } from "@/lib/spend";
import { coolDown, coolingNow, overCapacity, perMinute, quotaLimits, resetSurge } from "@/lib/surge";
import { noteAiError, resetHealth } from "@/lib/health";
import { visitorSession } from "@/lib/session";
import { fakeUpstash } from "./fake-upstash";

const { create, stream, bot } = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn(), bot: { isBot: false } }));
vi.mock("server-only", () => ({}));
vi.mock("botid/server", () => ({ checkBotId: async () => ({ isBot: bot.isBot, isVerifiedBot: false }) }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create, stream };
  },
}));

const NOON = Date.parse("2026-11-03T12:00:00Z");
const HOUR = 60 * 60_000;
const SURGE = { SURGE_MODE: "1" };
const ask = (env: Record<string, string>, session = "", ip = "9.9.9.9", now = NOON) => allowAi(ip, "ask", env, now, false, session);
const admitted = async (n: number, env: Record<string, string>, session = "", ip = "9.9.9.9") => {
  let ok = 0;
  for (let i = 0; i < n; i++) if ((await ask(env, session, ip)).ok) ok++;
  return ok;
};

let f: ReturnType<typeof fakeUpstash>;
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  f = fakeUpstash();
  setSharedKv(f.kv as Kv);
  resetSpend();
  resetSurge();
  resetHealth();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  setSharedKv(undefined);
});

describe("surge settings", () => {
  it("leaves the normal limits alone without SURGE_MODE", () => {
    expect(quotaLimits("ask", {})).toEqual({ hourlyPerIp: 15, dailyPerIp: 60, hourlyPerSession: 0, dailyPerSession: 0 });
    expect(budgetUsd({})).toBe(5);
    expect(perMinute("ask", {})).toBe(20);
    expect(perMinute("search", {})).toBe(60);
  });

  it("raises per-IP limits for shared carrier addresses and adds per-session limits", () => {
    expect(quotaLimits("ask", SURGE)).toEqual({ hourlyPerIp: 120, dailyPerIp: 600, hourlyPerSession: 10, dailyPerSession: 30 });
    expect(quotaLimits("translate", SURGE)).toMatchObject({ dailyPerIp: 40 });
    expect(perMinute("ask", SURGE)).toBe(120);
    expect(perMinute("search", SURGE)).toBe(300);
    // The normal variables don't hold surge back; each SURGE_* variable sets one value.
    expect(quotaLimits("ask", { ...SURGE, AI_HOURLY_PER_IP: "15", SURGE_HOURLY_PER_SESSION: "4" })).toMatchObject({ hourlyPerIp: 120, hourlyPerSession: 4 });
  });

  it("surge mode keeps the $5 daily budget by default (free-credit plan), any higher value is guarded against typos", () => {
    expect(budgetUsd(SURGE)).toBe(5);
    expect(budgetUsd({ ...SURGE, SURGE_DAILY_BUDGET_USD: "60" })).toBe(60);
    expect(budgetUsd({ ...SURGE, SURGE_DAILY_BUDGET_USD: "6000" })).toBe(100);
    expect(budgetUsd({ ...SURGE, SURGE_DAILY_BUDGET_USD: "150", AI_BUDGET_OVERRIDE: "1" })).toBe(150);
    expect(budgetUsd({ AI_DAILY_BUDGET_USD: "60" })).toBe(20);
  });

  it("$25 shared spend in the store stops paid-path admission in surge mode", async () => {
    // aa:spend:YYYY-MM-DD is the Redis key; NOON = 2026-11-03T12:00:00Z → "2026-11-03"
    f.data.set("aa:spend:2026-11-03", "25");
    expect(await allowAi("1.1.1.1", "ask", SURGE, NOON)).toEqual({ ok: false, reason: "budget" });
    // Per-IP and per-session quotas have NOT been used — spend is the sole blocker
    expect([...f.data.keys()].filter((k) => k.startsWith("aa:quota:")).length).toBe(0);
    // Next day resets (store key belongs to the previous day)
    expect((await allowAi("1.1.1.1", "ask", SURGE, NOON + 24 * 60 * 60_000)).ok).toBe(true);
  });
});

describe("per-session limits behind one address (CGNAT)", () => {
  it("stops one session at its limit while others behind the same IP keep asking", async () => {
    const env = { ...SURGE, SURGE_HOURLY_PER_SESSION: "3" };
    expect(await admitted(5, env, "sessionAAAAAAAAAAAA")).toBe(3);
    expect(await ask(env, "sessionAAAAAAAAAAAA")).toMatchObject({ ok: false, reason: "quota", retryAfterMs: HOUR });
    expect(await admitted(5, env, "sessionBBBBBBBBBBBB")).toBe(3);
    // Session ids are hashed before they reach the store, like IPs.
    expect([...f.data.keys()].some((k) => k.includes("sessionAAAA"))).toBe(false);
  });

  it("the per-IP limit still bounds everyone behind the address", async () => {
    const env = { ...SURGE, SURGE_HOURLY_PER_IP: "5", SURGE_HOURLY_PER_SESSION: "3" };
    expect(await admitted(4, env, "s1xxxxxxxxxxxxxxxx")).toBe(3);
    expect(await admitted(4, env, "s2xxxxxxxxxxxxxxxx")).toBe(2);
    expect(await ask(env, "s3xxxxxxxxxxxxxxxx")).toMatchObject({ ok: false, reason: "quota" });
    expect((await ask(env, "s3xxxxxxxxxxxxxxxx", "8.8.8.8")).ok).toBe(true);
  });

  it("a session over its daily limit is told midnight UTC", async () => {
    const env = { ...SURGE, SURGE_DAILY_PER_SESSION: "2" };
    expect(await admitted(2, env, "dayxxxxxxxxxxxxxxx")).toBe(2);
    expect(await ask(env, "dayxxxxxxxxxxxxxxx")).toEqual({ ok: false, reason: "quota", retryAfterMs: 12 * HOUR });
  });

  it("works in memory without a store", async () => {
    setSharedKv(null);
    const env = { ...SURGE, SURGE_HOURLY_PER_SESSION: "2" };
    expect(await admitted(4, env, "memxxxxxxxxxxxxxxx")).toBe(2);
    expect(await admitted(4, env, "memyyyyyyyyyyyyyyy")).toBe(2);
  });

  it("without a session id only the per-IP limits apply", async () => {
    expect(await admitted(15, SURGE)).toBe(15);
  });
});

describe("free answers only when busy", () => {
  it("caps admitted written answers per minute across servers, in 10-second slices", async () => {
    const env = { AI_MAX_PER_MIN: "12" }; // 2 per slice
    expect((await overCapacity(env, NOON)).busy).toBe(false);
    resetSurge(); // another server
    expect((await overCapacity(env, NOON + 1000)).busy).toBe(false);
    expect(await overCapacity(env, NOON + 2000)).toEqual({ busy: true, reason: "capacity", retryAfterMs: 8000 });
    expect((await overCapacity(env, NOON + 10_000)).busy).toBe(false);
  });

  it("makes no store request in normal mode without a cap", async () => {
    expect((await coolingNow({}, NOON)).busy).toBe(false);
    expect((await overCapacity({}, NOON)).busy).toBe(false);
    expect(f.requests).toHaveLength(0);
  });

  it("pauses every server for the provider's retry-after after a 429, at most 2 minutes", async () => {
    const err = Object.assign(new Error("rate limit"), { status: 429, headers: new Headers({ "retry-after": "30" }) });
    expect(coolDown(err, NOON)).toBe(30_000);
    resetSurge(); // another server sees it through the store
    expect(await coolingNow(SURGE, NOON)).toMatchObject({ busy: true, reason: "rate_limit" });
    expect(coolDown(Object.assign(new Error("x"), { headers: { "retry-after": "900" } }), NOON)).toBe(120_000);
  });

  it("a 429 or 529 starts the pause only in surge mode", () => {
    const err = Object.assign(new Error("Overloaded"), { status: 529 });
    noteAiError(err, NOON);
    expect(f.data.has("aa:ai:cool")).toBe(false);
    vi.stubEnv("SURGE_MODE", "1");
    noteAiError(err, NOON);
    expect(f.data.has("aa:ai:cool")).toBe(true);
  });
});

describe("visitor session cookie", () => {
  it("keeps a valid id and makes a new one otherwise", () => {
    const kept = visitorSession(new Request("http://t/", { headers: { cookie: "a=1; aa_sid=abcdefghijklmnop1234" } }));
    expect(kept).toEqual({ id: "abcdefghijklmnop1234", setCookie: null });
    const fresh = visitorSession(new Request("http://t/", { headers: { cookie: "aa_sid=<script>" } }));
    expect(fresh.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(fresh.setCookie).toMatch(/^aa_sid=[\w-]{22}; Path=\/; HttpOnly; SameSite=Lax/);
  });
});

describe("/api/ask in surge mode", () => {
  const post = async (cookie = "") => {
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(
      new Request("http://test/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-vercel-forwarded-for": "9.9.9.9", ...(cookie ? { cookie } : {}) },
        body: JSON.stringify({ question: "How can I report my stolen SIM card?", lang: "en" }),
      }),
    );
    return { res, raw: await res.text() };
  };
  beforeEach(() => {
    for (const [k, v] of Object.entries({
      MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", PUBLIC_SITE: "", VERCEL: "1", SURGE_MODE: "1", FAQ_EXAMPLES: "",
    })) vi.stubEnv(k, v);
    vi.useFakeTimers({ now: NOON, toFake: ["Date"] });
    create.mockReset();
    stream.mockReset();
    create.mockResolvedValue({ content: [{ type: "text", text: '{"lang":"en","queries":{"en":["stolen SIM"]}}' }], usage: { input_tokens: 100, output_tokens: 30 } });
  });

  it("answers 'free answers only' during a provider cool-down: no model call, nobody's allowance used, session cookie set", async () => {
    f.data.set("aa:ai:cool", "1");
    f.ttl.set("aa:ai:cool", 40);
    const { res, raw } = await post();
    expect(isPausedReply(raw)).toBe(true);
    expect(raw).toMatch(/free answers only/);
    expect(res.headers.get("retry-after")).toBe("40");
    expect(res.headers.get("set-cookie")).toMatch(/^aa_sid=/);
    expect([...f.data.keys()].some((k) => k.startsWith("aa:quota:"))).toBe(false);
    expect(create).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it("BotID still refuses scripts, but a signed-in admin (the warm-up script) gets past it", async () => {
    bot.isBot = true;
    try {
      vi.stubEnv("MOCK_LLM", "1");
      expect((await post()).raw).toMatch(/normal browser/);
      vi.stubEnv("ADMIN_TOKEN", "a".repeat(40));
      vi.stubEnv("AUTH_SECRET", "test-secret-abc");
      const { signAdminCookie } = await import("@/lib/admin");
      const { raw } = await post(`aa_admin=${await signAdminCookie(process.env)}`);
      expect(raw).not.toMatch(/normal browser/);
      expect(isPausedReply(raw)).toBe(false);
    } finally {
      bot.isBot = false;
    }
  });

  it("sends no session cookie when session limits are off (normal mode)", async () => {
    vi.stubEnv("SURGE_MODE", "");
    vi.stubEnv("MOCK_LLM", "1");
    expect((await post()).res.headers.get("set-cookie")).toBeNull();
  });

  it("refused requests don't use up the per-minute capacity", async () => {
    vi.stubEnv("MOCK_LLM", "0");
    vi.stubEnv("SURGE_DAILY_BUDGET_USD", "0");
    await post();
    expect([...f.data.keys()].some((k) => k.startsWith("aa:rate:"))).toBe(false);
  });

  it("a 429 on the answer gives the busy notice, no retry and no Sonnet fallback", async () => {
    stream.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() {
        throw Object.assign(new Error("rate limit"), { status: 429 });
      },
      abort: vi.fn(),
      finalMessage: async () => null,
    }));
    const { raw } = await post("aa_sid=abcdefghijklmnop1234");
    expect(isPausedReply(raw)).toBe(true);
    expect(raw).toMatch(/free answers only/);
    expect(raw).not.toContain("\u0000ERROR");
    expect(stream).toHaveBeenCalledTimes(1);
    expect(f.data.has("aa:ai:cool")).toBe(true);
  });
});

describe("answer cache across deploys", () => {
  it("drops the deploy from the cache version only when ANSWER_CACHE_ACROSS_DEPLOYS=1", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc1234");
    vi.resetModules();
    expect((await import("@/lib/answer-cache")).corpusVersion()).toMatch(/:abc1234$/);
    vi.stubEnv("ANSWER_CACHE_ACROSS_DEPLOYS", "1");
    vi.resetModules();
    expect((await import("@/lib/answer-cache")).corpusVersion()).toMatch(/:pinned$/);
  });
});

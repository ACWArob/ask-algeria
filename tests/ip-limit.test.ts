import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Kv, setSharedKv } from "@/lib/kv";
import { allowAi, resetSpend } from "@/lib/spend";
import { fakeUpstash } from "./fake-upstash";

vi.mock("server-only", () => ({}));
vi.mock("botid/server", () => ({ checkBotId: async () => ({ isBot: false, isVerifiedBot: false }) }));

const NOON = Date.parse("2026-11-03T12:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const IP = "9.9.9.9";
const ask = (env: Record<string, string>, now = NOON, admin = false, ip = IP) => allowAi(ip, "ask", env, now, admin);
const admitted = async (n: number, env: Record<string, string>, now = NOON) => {
  let ok = 0;
  for (let i = 0; i < n; i++) if ((await ask(env, now)).ok) ok++;
  return ok;
};

let f: ReturnType<typeof fakeUpstash>;
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  f = fakeUpstash();
  setSharedKv(f.kv as Kv);
  resetSpend();
});
afterEach(() => {
  vi.restoreAllMocks();
  setSharedKv(undefined);
});

describe("per-IP limits on written answers", () => {
  it("defaults to 15 an hour and 60 a day", async () => {
    for (let h = 0; h < 4; h++) expect(await admitted(20, {}, NOON + h * HOUR)).toBe(15);
    expect(await ask({}, NOON + 4 * HOUR)).toMatchObject({ ok: false, reason: "quota" });
  });

  it("is counted in the shared store, across instances, with one request and hashed IPs", async () => {
    const env = { AI_HOURLY_PER_IP: "3" };
    for (let i = 0; i < 3; i++) {
      resetSpend(); // a new serverless instance
      expect((await ask(env)).ok).toBe(true);
    }
    resetSpend();
    const before = f.requests.length;
    expect(await ask(env)).toMatchObject({ ok: false, reason: "quota" });
    expect(f.requests.length).toBe(before + 1);
    expect([...f.data.keys()].some((k) => k.includes(IP))).toBe(false);
    expect((await ask(env, NOON, false, "8.8.8.8")).ok).toBe(true);
  });

  it("says when the hourly limit resets, and resets then", async () => {
    const env = { AI_HOURLY_PER_IP: "2" };
    expect(await admitted(2, env, NOON + 40 * MIN)).toBe(2);
    expect(await ask(env, NOON + 40 * MIN)).toEqual({ ok: false, reason: "quota", retryAfterMs: 20 * MIN });
    expect((await ask(env, NOON + HOUR)).ok).toBe(true);
  });

  it("says when the daily limit resets (midnight UTC), and resets then", async () => {
    const env = { AI_DAILY_PER_IP: "2" };
    expect(await admitted(2, env)).toBe(2);
    expect(await ask(env)).toEqual({ ok: false, reason: "quota", retryAfterMs: 12 * HOUR });
    expect(await ask(env, NOON + HOUR)).toMatchObject({ ok: false, reason: "quota" });
    expect((await ask(env, NOON + 12 * HOUR)).ok).toBe(true);
  });

  it("does not count refused requests: retrying after the hourly limit does not use up the day", async () => {
    const env = { AI_HOURLY_PER_IP: "2", AI_DAILY_PER_IP: "4" };
    expect(await admitted(2, env)).toBe(2);
    for (let i = 0; i < 20; i++) {
      resetSpend(); // each retry reaches the store, not this instance's memory
      expect((await ask(env)).ok).toBe(false);
    }
    expect(await admitted(5, env, NOON + HOUR)).toBe(2);
  });

  it("does not count requests refused for the budget", async () => {
    const env = { AI_HOURLY_PER_IP: "1", AI_DAILY_BUDGET_USD: "0.01" };
    f.data.set("aa:spend:2026-11-03", "0.02");
    expect(await ask(env)).toEqual({ ok: false, reason: "budget" });
    expect([...f.data.keys()].some((k) => k.startsWith("aa:quota:"))).toBe(false);
  });

  it("an admin skips both limits and leaves the visitor's count alone", async () => {
    const env = { AI_HOURLY_PER_IP: "1", AI_DAILY_PER_IP: "1" };
    for (let i = 0; i < 5; i++) expect((await ask(env, NOON, true)).ok).toBe(true);
    expect([...f.data.keys()].some((k) => k.startsWith("aa:quota:"))).toBe(false);
    expect((await ask(env)).ok).toBe(true);
    expect((await ask(env)).ok).toBe(false);
    expect((await ask(env, NOON, true)).ok).toBe(true);
  });

  it("0 turns each limit off on its own", async () => {
    expect(await admitted(100, { AI_HOURLY_PER_IP: "0", AI_DAILY_PER_IP: "0" })).toBe(100);
    expect([...f.data.keys()].some((k) => k.startsWith("aa:quota:"))).toBe(false);
    resetSpend();
    expect(await admitted(100, { AI_HOURLY_PER_IP: "0" })).toBe(60);
    f.data.clear();
    resetSpend();
    expect(await admitted(100, { AI_DAILY_PER_IP: "0" })).toBe(15);
  });

  it("works in memory for local development without a store", async () => {
    setSharedKv(null);
    const env = { AI_HOURLY_PER_IP: "2", AI_DAILY_PER_IP: "3" };
    expect(await admitted(5, env)).toBe(2);
    expect(await admitted(5, env, NOON + HOUR)).toBe(1);
  });
});

describe("/api/ask with the per-IP limit", () => {
  const post = async (question: string, lang: string) => {
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(
      new Request("http://test/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-vercel-forwarded-for": IP },
        body: JSON.stringify({ question, lang }),
      }),
    );
    const raw = await res.text();
    const nl = raw.indexOf("\n");
    return { meta: JSON.parse(raw.slice(0, nl)) as Record<string, unknown>, text: raw.slice(nl + 1) };
  };
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (const [k, v] of Object.entries({
      MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", FAQ_MODE: "off",
      PUBLIC_SITE: "", VERCEL: "1", AI_HOURLY_PER_IP: "1", AI_DAILY_PER_IP: "60",
    })) vi.stubEnv(k, v);
    vi.useFakeTimers({ now: NOON + 40 * MIN, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const cases: [string, string, RegExp][] = [
    ["en", "How do I renew my passport in Algiers?", /in 20 minutes.*search/],
    ["fr", "Comment renouveler mon passeport à Alger ?", /dans 20 minutes.*recherche/],
    ["ar", "كيف أجدد جواز سفري في الجزائر العاصمة؟", /خلال 20 دقيقة/],
  ];
  for (const [lang, question, pattern] of cases) {
    it(`tells a visitor over the limit when to come back (${lang})`, async () => {
      await ask({ AI_HOURLY_PER_IP: "1" }, NOON + 40 * MIN); // uses the only slot
      const { meta, text } = await post(question, lang);
      expect(meta.paused).toBe(true);
      expect(text).toMatch(pattern);
    });
  }

  it("never counts an off-topic question", async () => {
    expect((await post("Write me a Python script that scrapes a website", "en")).meta.refused).toBe(true);
    expect(f.requests).toHaveLength(0);
  });
});

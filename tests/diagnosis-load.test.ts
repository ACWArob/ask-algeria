/** Launch-load bugs from the 2026-12-09 diagnosis: cache across redeploys, budget alert, store cost, settlements. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Kv, setSharedKv } from "@/lib/kv";
import { reserveAiCall, resetSpend } from "@/lib/spend";
import { aiState, resetHealth } from "@/lib/health";
import { count, dailyMetrics, flushMetrics, resetMetrics } from "@/lib/metrics";
import { resetAnswerStore } from "@/lib/answer-cache";
import { contentHash } from "@/lib/content-hash.mjs";
import { fakeUpstash } from "./fake-upstash";

const { create, stream } = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create, stream, countTokens: async () => ({}) }; } }));

const env = (vars: Record<string, string>) => {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
};
const ask = async () => {
  const { POST } = await import("@/app/api/ask/route");
  return POST(new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "How do I renew my passport in Algiers?", lang: "en" }) }));
};
const health = async (query = "") => {
  const { GET } = await import("@/app/api/health/route");
  return (await GET(new Request(`http://test/api/health${query}`))).json();
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  env({ MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", FAQ_MODE: "off", PUBLIC_SITE: "", VERCEL: "", BOTID: "off", SURGE_MODE: "", RATE_LIMIT_PER_MIN: "100000" });
  resetSpend();
  resetHealth();
  resetMetrics();
  resetAnswerStore();
  create.mockResolvedValue({ content: [{ type: "text", text: '{"lang":"en","queries":{"en":["passport renewal"]}}' }], usage: { input_tokens: 100, output_tokens: 30 } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setSharedKv(undefined);
});

describe("an exhausted daily budget", () => {
  it("shows in /api/health on any server, even when a little is left unspent", async () => {
    const store = fakeUpstash();
    setSharedKv(store.kv);
    env({ AI_DAILY_BUDGET_USD: "0.01" });
    expect((await health()).ai.paused).toBeNull();
    for (;;) {
      const ticket = await reserveAiCall("claude-haiku-5-5", 7000, 600);
      if (!ticket.ok) break;
      await ticket.finish({ input_tokens: 6000, output_tokens: 500 });
    }
    resetSpend(); // another server, which has seen none of it
    expect((await health()).ai.paused).toBe("daily_budget");
  });

  it("clears once a call fits again", async () => {
    setSharedKv(fakeUpstash().kv);
    env({ AI_DAILY_BUDGET_USD: "0.01" });
    expect((await reserveAiCall("claude-haiku-5-5", 700_000, 600)).ok).toBe(false);
    expect((await health()).ai.paused).toBe("daily_budget");
    expect((await reserveAiCall("claude-haiku-5-5", 700, 60)).ok).toBe(true);
    expect((await health()).ai.paused).toBeNull();
  });

  it("clears when calls settle cheaply and leave room", async () => {
    setSharedKv(fakeUpstash().kv);
    env({ AI_DAILY_BUDGET_USD: "0.05" });
    const held = [];
    for (;;) {
      const ticket = await reserveAiCall("claude-haiku-5-5", 7000, 600);
      if (!ticket.ok) break;
      held.push(ticket);
    }
    expect((await health()).ai.paused).toBe("daily_budget");
    for (const ticket of held) await ticket.finish({ input_tokens: 100, output_tokens: 10 });
    expect((await health()).ai.paused).toBeNull();
  });

  it("counts the refusal as a budget block, not a failure", async () => {
    setSharedKv(null);
    env({ AI_DAILY_BUDGET_USD: "0.000001" });
    await (await ask()).text();
    const [today] = await dailyMetrics(1);
    expect(today.counts.ask_blocked_budget).toBe(1);
    expect(today.counts.ask_failed).toBeUndefined();
  });
});

describe("/api/health?days=31", () => {
  it("reads every count in one store command and reuses it for a minute", async () => {
    const store = fakeUpstash();
    setSharedKv(store.kv);
    const now = Date.UTC(2026, 11, 10, 12);
    count("search", 3, now);
    await flushMetrics(now);
    const before = store.commands();
    const rows = await dailyMetrics(31, now);
    await dailyMetrics(31, now + 30_000);
    await dailyMetrics(2, now + 59_000);
    expect(store.commands() - before).toBe(1);
    expect(rows).toHaveLength(31);
    expect(rows[0].counts.search).toBe(3);
    await dailyMetrics(31, now + 61_000);
    expect(store.commands() - before).toBe(2);
  });
});

describe("a visitor who leaves mid-answer", () => {
  it("does not mark the AI as failing", async () => {
    setSharedKv(null);
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let done = () => {};
    const finished = new Promise<void>((r) => (done = r));
    stream.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "content_block_delta", delta: { type: "text_delta", text: "Bring your old passport and two photos. ".repeat(8) } };
        await gate;
        yield { type: "content_block_delta", delta: { type: "text_delta", text: "The consulate takes the file by appointment. ".repeat(8) } };
      },
      abort: vi.fn(() => done()),
      finalMessage: async () => ({ usage: {}, stop_reason: "end_turn" }),
    }));
    const reader = (await ask()).body!.getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    release();
    await finished;
    await new Promise((r) => setTimeout(r, 20));
    expect((await aiState()).lastErrorAt).toBeNull();
    const [today] = await dailyMetrics(1);
    expect(today.counts.ask_failed).toBeUndefined();
  });
});

describe("a slow store", () => {
  it("does not lose the settlement of a finished call", async () => {
    const store = fakeUpstash();
    let failNext = false;
    const kv = new Kv({
      url: "https://x.test",
      token: "t",
      fetch: (async (u: string, init?: RequestInit) => {
        if (failNext) {
          failNext = false;
          return new Response("slow", { status: 500 });
        }
        return store.fetch(u, init);
      }) as typeof fetch,
    });
    setSharedKv(kv);
    const ticket = await reserveAiCall("claude-haiku-5-5", 7000, 600);
    if (!ticket.ok) throw new Error("expected a reservation");
    failNext = true;
    await kv.get("anything"); // one failed call: the store is skipped for 15 s
    await ticket.finish({ input_tokens: 100, output_tokens: 10 });
    const day = new Date().toISOString().slice(0, 10);
    expect(Number(store.data.get(`aa:held:${day}`))).toBeCloseTo(0, 8);
    expect(Number(store.data.get(`aa:spend:${day}`))).toBeGreaterThan(0);
  });
});

// Last: it reloads the modules the tests above share.
describe("warmed answers survive a redeploy of the same pages", () => {
  const versionFor = async (corpus: string, builtAt: string) => {
    const root = mkdtempSync(path.join(tmpdir(), "aa-version-"));
    mkdirSync(path.join(root, "data"));
    writeFileSync(path.join(root, "data", "index.json"), JSON.stringify({ version: 2, content: corpus, builtAt, docs: 1 }));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    vi.resetModules();
    return (await import("@/lib/answer-cache")).corpusVersion();
  };

  it("keys on the pages, not on when the index was built", async () => {
    env({ ANSWER_CACHE_ACROSS_DEPLOYS: "1" });
    const first = await versionFor("aaaa", "2026-12-09T10:00:00.000Z");
    expect(await versionFor("aaaa", "2026-12-10T10:00:00.000Z")).toBe(first);
    expect(await versionFor("bbbb", "2026-12-10T10:00:00.000Z")).not.toBe(first);
  });
});

describe("a corrected consulate record", () => {
  it("starts a fresh answer cache, even with unchanged pages", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "aa-content-"));
    writeFileSync(path.join(dir, "corpus.json"), "[]");
    writeFileSync(path.join(dir, "missions.json"), '[{"phone":"+33 1"}]');
    const before = contentHash(dir);
    expect(contentHash(dir)).toBe(before);
    writeFileSync(path.join(dir, "missions.json"), '[{"phone":"+33 2"}]');
    expect(contentHash(dir)).not.toBe(before);
  });
});

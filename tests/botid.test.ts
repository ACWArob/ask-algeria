import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharedKv } from "@/lib/kv";
import { resetSpend } from "@/lib/spend";
import { resetAnswerStore } from "@/lib/answer-cache";
import { fakeUpstash } from "./fake-upstash";

const { create, stream, checkBotId, initBotId } = vi.hoisted(() => ({
  create: vi.fn(),
  stream: vi.fn(),
  checkBotId: vi.fn(),
  initBotId: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("botid/server", () => ({ checkBotId }));
vi.mock("botid/client/core", () => ({ initBotId }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create, stream };
  },
}));

const human = { isBot: false, isHuman: true, isVerifiedBot: false, bypassed: false };
const bot = { isBot: true, isHuman: false, isVerifiedBot: false, bypassed: false };
const QUESTION = "How do I renew my passport in Algiers?";

let f: ReturnType<typeof fakeUpstash>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [k, v] of Object.entries({
    MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", FAQ_MODE: "off",
    PUBLIC_SITE: "", VERCEL: "1", BOTID: "",
  })) vi.stubEnv(k, v);
  f = fakeUpstash();
  setSharedKv(f.kv);
  resetSpend();
  resetAnswerStore();
  create.mockResolvedValue({
    content: [{ type: "text", text: '{"lang":"en","queries":{"en":["passport renewal"]}}' }],
    usage: { input_tokens: 100, output_tokens: 30 },
  });
  stream.mockImplementation(() => ({
    async *[Symbol.asyncIterator]() {
      yield { type: "content_block_delta", delta: { type: "text_delta", text: "Written reply." } };
    },
    abort: vi.fn(),
    finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason: "end_turn" }),
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setSharedKv(undefined);
});

const ask = async (question = QUESTION, lang = "en") => {
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(
    new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, lang }) }),
  );
  const raw = await res.text();
  const nl = raw.indexOf("\n");
  return { meta: JSON.parse(raw.slice(0, nl)) as Record<string, unknown>, text: raw.slice(nl + 1) };
};
const counted = () => [...f.data.keys()].some((k) => k.startsWith("aa:quota:"));

describe("BotID on /api/ask", () => {
  it("gives a bot no written answer: no model call, nothing counted", async () => {
    checkBotId.mockResolvedValue(bot);
    const { meta, text } = await ask();
    expect(meta.paused).toBe(true);
    expect(meta.sources).toEqual([]);
    expect(text).toMatch(/browser.*search/);
    expect(create).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    expect(counted()).toBe(false);
  });

  it("answers in the visitor's language", async () => {
    checkBotId.mockResolvedValue(bot);
    expect((await ask("Comment renouveler mon passeport à Alger ?", "fr")).text).toMatch(/navigateur/);
    expect((await ask("كيف أجدد جواز سفري في الجزائر العاصمة؟", "ar")).text).toMatch(/المتصفح/);
  });

  it("treats verified bots the same", async () => {
    checkBotId.mockResolvedValue({ ...human, isHuman: false, isVerifiedBot: true });
    expect((await ask()).meta.paused).toBe(true);
    expect(stream).not.toHaveBeenCalled();
  });

  it("answers a person", async () => {
    checkBotId.mockResolvedValue(human);
    const { meta, text } = await ask();
    expect(meta.paused).toBeUndefined();
    expect(text).toContain("Written reply.");
    expect(counted()).toBe(true);
  });

  it("does not serve a bot a cached answer either", async () => {
    vi.stubEnv("ANSWER_CACHE", "");
    vi.stubEnv("MOCK_LLM", "1");
    checkBotId.mockResolvedValue(human);
    const first = await ask();
    checkBotId.mockResolvedValue(bot);
    const second = await ask();
    expect(second.meta.paused).toBe(true);
    expect(second.text).not.toBe(first.text);
  });

  it("gives no written answer when the check itself fails", async () => {
    checkBotId.mockRejectedValue(new Error("no OIDC token"));
    expect((await ask()).meta.paused).toBe(true);
    expect(stream).not.toHaveBeenCalled();
  });

  it("gives no written answer when the BotID service replies with an error instead of a verdict", async () => {
    checkBotId.mockResolvedValue({ isHuman: true }); // botid 1.5 on an HTTP error with a JSON body: isBot is missing
    expect((await ask()).meta.paused).toBe(true);
    expect(stream).not.toHaveBeenCalled();
  });

  it("is skipped off Vercel and with BOTID=off", async () => {
    checkBotId.mockResolvedValue(bot);
    for (const [k, v] of [["VERCEL", ""], ["BOTID", "off"]]) {
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv(k, v);
      await ask();
    }
    expect(checkBotId).not.toHaveBeenCalled();
  });
});

describe("BotID in the browser", () => {
  it("gives up on a request the challenge script never releases", async () => {
    const { within } = await import("@/components/stream");
    vi.useFakeTimers();
    const hung = expect(within(new Promise(() => {}), 30_000)).rejects.toThrow("timeout");
    await vi.advanceTimersByTimeAsync(30_000);
    await hung;
    await expect(within(Promise.resolve("reply"), 30_000)).resolves.toBe("reply");
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("protects POST /api/ask and /api/translate, only in builds that can check it", async () => {
    vi.stubEnv("BOTID_CLIENT", "");
    vi.resetModules();
    await import("../instrumentation-client");
    expect(initBotId).not.toHaveBeenCalled();
    vi.stubEnv("BOTID_CLIENT", "1");
    vi.resetModules();
    await import("../instrumentation-client");
    expect(initBotId).toHaveBeenCalledWith({ protect: [{ path: "/api/ask", method: "POST" }, { path: "/api/translate", method: "POST" }] });
  });

  it("is switched on by the same condition as the server check", async () => {
    for (const [vercel, botid, expected] of [["1", "", "1"], ["", "", ""], ["1", "off", ""]]) {
      vi.stubEnv("VERCEL", vercel);
      vi.stubEnv("BOTID", botid);
      vi.resetModules();
      expect((await import("../next.config.mjs")).default.env?.BOTID_CLIENT).toBe(expected);
    }
  });
});

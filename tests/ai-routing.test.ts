import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPausedReply } from "@/components/stream";
import { LIMITS, MODELS } from "@/lib/config";
import { setSharedKv } from "@/lib/kv";
import { resetSpend } from "@/lib/spend";

const { create, stream, clientOptions } = vi.hoisted(() => ({
  create: vi.fn(),
  stream: vi.fn(),
  clientOptions: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    constructor(options: unknown) {
      clientOptions(options);
    }

    messages = { create, stream };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MOCK_LLM", "0");
  vi.stubEnv("AI_DISABLED", "0");
  vi.stubEnv("AI_DAILY_BUDGET_USD", "5");
  vi.stubEnv("ANSWER_CACHE", "off");
  vi.stubEnv("ANTHROPIC_API_KEY", "unit-test-key");
  vi.stubEnv("PUBLIC_SITE", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("NETLIFY", "");
  setSharedKv(null);
  resetSpend();
  create.mockResolvedValue({
    content: [{ type: "text", text: '{"lang":"en","queries":{"en":["stolen SIM"]}}' }],
    usage: { input_tokens: 100, output_tokens: 30 },
  });
  stream.mockImplementation(() => ({
    async *[Symbol.asyncIterator]() {
      yield { type: "content_block_delta", delta: { type: "text_delta", text: "Test reply." } };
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

const translation = (extra: Record<string, string> = {}) => {
  const form = new FormData();
  form.set("text", "Bonjour");
  form.set("target", "en");
  for (const [name, value] of Object.entries(extra)) form.set(name, value);
  return new Request("http://test/api/translate", { method: "POST", body: form });
};

const question = (path: string) => new Request(`http://test/api/${path}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    question: "How can I report my stolen SIM card?",
    lang: "en",
    model: "unlisted",
    apiKey: "ignored",
    max_tokens: 100_000,
  }),
});

describe("paid API model and budget controls", () => {
  it("uses server-owned credentials, models and token caps for written answers and translations", async () => {
    const ask = await import("@/app/api/ask/route");
    const translate = await import("@/app/api/translate/route");
    expect(await (await ask.POST(question("ask"))).text()).toContain("Test reply.");
    const response = await translate.POST(translation({ model: "unlisted", apiKey: "ignored", max_tokens: "100000" }));
    expect(await response.text()).toBe("Test reply.");

    expect(clientOptions).toHaveBeenCalledExactlyOnceWith({ apiKey: "unit-test-key", maxRetries: 0 });
    expect(stream.mock.calls.map(([params]) => [params.model, params.max_tokens])).toEqual([
      [MODELS.answer, LIMITS.answerMaxTokens],
      [MODELS.answer, LIMITS.translateMaxTokens],
    ]);
    const { expandQuery } = await import("@/lib/llm");
    await expandQuery("How can I report my stolen SIM card?");
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ model: MODELS.expand, max_tokens: 700 }), expect.any(Object));
  });

  it("keeps free search working while a budget with no room for a call blocks both paid routes", async () => {
    vi.stubEnv("AI_DAILY_BUDGET_USD", "0.00001");
    const ask = await import("@/app/api/ask/route");
    const search = await import("@/app/api/search/route");
    const translate = await import("@/app/api/translate/route");

    expect((await search.POST(question("search"))).status).toBe(200);
    const paused = await (await ask.POST(question("ask"))).text();
    expect(paused).not.toContain("Test reply.");
    // The page keeps the free results on screen when the written answer is paused (it says they "still work").
    expect(isPausedReply(paused)).toBe(true);
    expect((await translate.POST(translation())).status).toBe(429);
    expect(create).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });
});

describe("written answer citations", () => {
  const approved = ["https://first.gov.dz/sim", "https://second.gov.dz/sim"];
  const rejected = "https://unlisted.example/sim";

  it("filters search sources in both the response and model prompt", async () => {
    const urls = [approved[0], rejected, approved[1]];
    vi.spyOn(await import("@/lib/search"), "searchChunks").mockReturnValue(urls.map((url, i) => ({
      id: `citation-${i}`,
      docId: `citation-${i}`,
      title: `Report a stolen SIM card: source ${i}`,
      url,
      domain: new URL(url).hostname,
      lang: "en",
      topic: "telecom",
      text: "Report a stolen SIM card to your carrier.",
      score: 1,
    })));
    const { POST } = await import("@/app/api/ask/route");
    const [meta] = (await (await POST(question("ask"))).text()).split("\n");
    expect(JSON.parse(meta).sources.map(({ n, url }: { n: number; url: string }) => [n, url])).toEqual([
      [1, approved[0]],
      [2, approved[1]],
    ]);
    const prompt = stream.mock.calls[0][0].messages[0].content;
    expect(prompt).not.toContain(rejected);
    expect(prompt).toContain(`<source n="2" title="Report a stolen SIM card: source 2" url="${approved[1]}"`);
  });

  it("ignores a cached answer containing a disallowed citation", async () => {
    vi.spyOn(await import("@/lib/answer-cache"), "answerStore").mockReturnValue({
      get: vi.fn().mockResolvedValue({
        meta: { type: "meta", sources: [{ n: 1, url: rejected }] },
        text: "Cached answer [1].",
      }),
      set: vi.fn().mockResolvedValue(undefined),
    });
    const { POST } = await import("@/app/api/ask/route");
    const text = await (await POST(question("ask"))).text();
    expect(text).toContain("Test reply.");
    expect(text).not.toContain(rejected);
  });
});

describe("rejected uploads don't eat the daily budget", () => {
  const rejecting = (status: number) => () => ({
    async *[Symbol.asyncIterator]() {
      throw Object.assign(new Error("Could not process image"), { status });
    },
    abort: vi.fn(),
    finalMessage: async () => null,
  });
  const upload = () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], "x.png", { type: "image/png" }));
    form.set("target", "en");
    return new Request("http://test/api/translate", { method: "POST", body: form });
  };

  it("a 4xx rejection before any output releases the hold (Sol review: 9 junk files emptied the $5 budget)", async () => {
    const { spentToday } = await import("@/lib/spend");
    const translate = await import("@/app/api/translate/route");
    stream.mockImplementation(rejecting(400));
    await (await translate.POST(upload())).text();
    expect(spentToday()).toBe(0);
  });

  it("an uncertain failure (5xx) keeps the hold", async () => {
    const { spentToday } = await import("@/lib/spend");
    const translate = await import("@/app/api/translate/route");
    stream.mockImplementation(rejecting(500));
    await (await translate.POST(upload())).text();
    // The whole hold (sized by the upload, not the model context) stays charged.
    expect(spentToday()).toBeGreaterThan(0.001);
  });
});

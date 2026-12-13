import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharedKv } from "@/lib/kv";
import { acquireSlot, resetSpend } from "@/lib/spend";

const { stream } = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { stream };
  },
}));

const says = (text: string, stop_reason = "end_turn") => () => ({
  async *[Symbol.asyncIterator]() {
    if (text) yield { type: "content_block_delta", delta: { type: "text_delta", text } };
  },
  abort: vi.fn(),
  finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason }),
});

let ip = 0;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MOCK_LLM", "0");
  vi.stubEnv("AI_DISABLED", "0");
  vi.stubEnv("AI_DAILY_BUDGET_USD", "5");
  vi.stubEnv("ANTHROPIC_API_KEY", "unit-test-key");
  vi.stubEnv("PUBLIC_SITE", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("NETLIFY", "");
  vi.stubEnv("TRUST_PROXY", "1");
  setSharedKv(null);
  resetSpend();
  stream.mockImplementation(says("Test reply."));
  ip++;
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSharedKv(undefined);
});

async function post(fields: Record<string, string | File> = { text: "Bonjour" }) {
  const { POST } = await import("@/app/api/translate/route");
  const form = new FormData();
  form.set("target", "en");
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const res = await POST(new Request("http://test/api/translate", { method: "POST", headers: { "x-forwarded-for": `10.9.0.${ip}` }, body: form }));
  return { status: res.status, body: await res.text() };
}

describe("provider out of credit", () => {
  it("answers 'paused' without calling the provider or using the day's count, then recovers", async () => {
    const { noteAiError, noteAiOk, resetHealth } = await import("@/lib/health");
    resetHealth();
    vi.stubEnv("TRANSLATE_DAILY_PER_IP", "1");
    noteAiError(Object.assign(new Error("Your credit balance is too low to access the Anthropic API."), { status: 400 }));
    const blocked = await post();
    expect(blocked.status).toBe(429);
    expect(JSON.parse(blocked.body)).toEqual({ error: "paused" });
    expect(stream).not.toHaveBeenCalled();
    noteAiOk(Date.now() + 1);
    expect((await post()).status).toBe(200); // the paused request did not use the visitor's one document
    resetHealth();
  });
});

describe("daily document limit", () => {
  it("is reported as 'quota', not as asking too fast", async () => {
    vi.stubEnv("TRANSLATE_DAILY_PER_IP", "1");
    expect((await post()).status).toBe(200);
    const second = await post();
    expect(second.status).toBe(429);
    expect(JSON.parse(second.body)).toEqual({ error: "quota" });
  });
});

describe("two documents at once", () => {
  it("a request refused because others are still running does not use up the day's limit", async () => {
    vi.stubEnv("TRANSLATE_DAILY_PER_IP", "1");
    vi.stubEnv("TRANSLATE_CONCURRENCY_PER_IP", "1");
    const release = await acquireSlot("translate", `10.9.0.${ip}`, 1);
    expect(JSON.parse((await post()).body)).toEqual({ error: "rate_limited" });
    await release!();
    expect((await post()).status).toBe(200);
  });

  it("gives the slot back when the day's limit refuses the request", async () => {
    vi.stubEnv("TRANSLATE_DAILY_PER_IP", "1");
    vi.stubEnv("TRANSLATE_CONCURRENCY_PER_IP", "1");
    await post();
    expect((await post()).status).toBe(429);
    expect(await acquireSlot("translate", `10.9.0.${ip}`, 1)).not.toBeNull();
  });
});

describe("replies that are not the whole result", () => {
  it("marks a translation cut off at the length limit", async () => {
    stream.mockImplementation(says("First half", "max_tokens"));
    expect((await post()).body).toBe("First half\n\n\u0000TRUNCATED");
  });

  it("marks an empty reply (e.g. a refusal) as an error", async () => {
    stream.mockImplementation(says("", "refusal"));
    expect((await post()).body).toContain("\u0000ERROR");
  });

  it("marks a refusal after some text as an error", async () => {
    stream.mockImplementation(says("I can", "refusal"));
    expect((await post()).body).toContain("\u0000ERROR");
  });

  it("adds nothing to a complete reply", async () => {
    expect((await post()).body).toBe("Test reply.");
  });
});

describe("PDF length", () => {
  const pdf = (body: string, bytes = 0) => ({ file: new File([`%PDF-1.5\n${body}`, " ".repeat(bytes)], "a.pdf", { type: "application/pdf" }) });
  const pages = (n: number) => "<< /Type /Page >>\n".repeat(n);

  it("takes 10 pages and refuses 11 as too many", async () => {
    expect((await post(pdf(pages(10)))).status).toBe(200);
    expect(JSON.parse((await post(pdf(pages(11)))).body)).toEqual({ error: "too_many_pages" });
  });

  it("does not call a big PDF with hidden pages 'too long': its pages could not be counted", async () => {
    const r = await post(pdf("<< /Type /ObjStm >>", 1_600_000));
    expect(r.status).toBe(413);
    expect(JSON.parse(r.body)).toEqual({ error: "pdf_unchecked" });
  });
});

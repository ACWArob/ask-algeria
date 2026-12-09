/** Every "no written answer" state of /api/ask, in every language: a clear notice, never a blank or an error page. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Kv, setSharedKv } from "@/lib/kv";
import { resetSpend } from "@/lib/spend";
import { coolDown, resetSurge } from "@/lib/surge";
import { noteAiError, resetHealth } from "@/lib/health";
import { resetAnswerStore } from "@/lib/answer-cache";
import { isFailedReply, isPausedReply, PAUSE_MARK } from "@/components/stream";
import type { Locale } from "@/lib/i18n";
import { fakeUpstash } from "./fake-upstash";

const { create, stream, checkBotId } = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn(), checkBotId: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("botid/server", () => ({ checkBotId }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create, stream }; } }));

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
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: QUESTION[lang], lang }) }));
  const raw = await res.text();
  const nl = raw.indexOf("\n");
  return { res, raw, meta: nl === -1 ? null : (JSON.parse(raw.slice(0, nl)) as Record<string, unknown>), text: raw.slice(nl + 1).replace(PAUSE_MARK, "") };
}

/** The notice is written in the language asked for. */
function inLanguage(text: string, lang: Locale) {
  expect(text.trim().length).toBeGreaterThan(40);
  if (lang === "en") expect(text).toMatch(/written answer/i);
  else if (lang === "fr") expect(text).toMatch(/réponses? rédigées?/i);
  else expect(text).toMatch(/[؀-ۿ]/);
}

const STATES: { name: string; setup: (lang: Locale) => Promise<void> | void }[] = [
  { name: "kill switch", setup: () => env({ AI_DISABLED: "1" }) },
  { name: "daily budget reached", setup: () => env({ AI_DAILY_BUDGET_USD: "0" }) },
  { name: "hourly per-IP limit", setup: async (l) => { env({ AI_HOURLY_PER_IP: "1" }); stubReply(); await ask(l); } },
  { name: "daily per-IP limit", setup: async (l) => { env({ AI_DAILY_PER_IP: "1" }); stubReply(); await ask(l); } },
  { name: "provider cooling down", setup: () => { env({ SURGE_MODE: "1" }); coolDown({}); } },
  { name: "store down", setup: () => setSharedKv(new Kv({ url: "https://down.test", token: "t", fetch: async () => new Response("no", { status: 500 }) })) },
  { name: "store missing on Vercel", setup: () => { env({ VERCEL: "1" }); setSharedKv(null); } },
  { name: "no API credit", setup: () => void noteAiError(Object.assign(new Error("Your credit balance is too low"), { status: 400 })) },
  { name: "BotID says bot", setup: () => { env({ VERCEL: "1", BOTID: "" }); checkBotId.mockResolvedValue({ isBot: true }); } },
  { name: "BotID fails", setup: () => { env({ VERCEL: "1", BOTID: "" }); checkBotId.mockRejectedValue(new Error("down")); } },
];

function stubReply() {
  stream.mockImplementation(() => ({
    async *[Symbol.asyncIterator]() { yield { type: "content_block_delta", delta: { type: "text_delta", text: "Written reply." } }; },
    abort: vi.fn(),
    finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason: "end_turn" }),
  }));
}

describe("degraded states of the written answer", () => {
  for (const state of STATES) {
    it.each(LANGS)(`${state.name} → notice in %s, no model call`, async (lang) => {
      await state.setup(lang);
      create.mockClear();
      stream.mockClear();
      const { res, raw, meta, text } = await ask(lang);
      expect(res.status).toBe(200);
      expect(isPausedReply(raw)).toBe(true);
      expect(meta?.answerLang).toBe(lang);
      inLanguage(text, lang);
      expect(create).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
    });
  }

  it.each(LANGS)("provider rate limit during a surge → busy notice in %s", async (lang) => {
    env({ SURGE_MODE: "1" });
    create.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ lang, queries: { en: ["passport renewal"] } }) }], usage: {} });
    stream.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() { throw Object.assign(new Error("rate limited"), { status: 429 }); },
      abort: vi.fn(),
      finalMessage: async () => ({}),
    }));
    const { raw, text } = await ask(lang);
    expect(raw).toContain(PAUSE_MARK);
    inLanguage(text, lang);
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("flood guard → 429 with Retry-After", async () => {
    env({ RATE_LIMIT_PER_MIN: "1", AI_DISABLED: "1", TRUST_PROXY: "1" });
    const { POST } = await import("@/app/api/ask/route");
    const req = () => new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" }, body: JSON.stringify({ question: QUESTION.en, lang: "en" }) });
    await (await POST(req())).text();
    const res = await POST(req());
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("a reply with nothing to show", () => {
  const meta = '{"type":"meta","answerLang":"en","sources":[]}';
  it.each([["empty", ""], ["only the first line", `${meta}\n`], ["a network sign-in page", "<!DOCTYPE html>\n<html></html>"], ["an error mark", `${meta}\nPart\n\n\u0000ERROR`]])("%s is a failure", (_, full) => {
    expect(isFailedReply(full)).toBe(true);
  });
  it("an answer, a paused notice and a question with choices are not", () => {
    expect(isFailedReply(`${meta}\nBring your old passport.`)).toBe(false);
    expect(isFailedReply(`${meta}\n\u0000PAUSEDWritten answers are paused.`)).toBe(false);
    expect(isFailedReply('{"type":"meta","chips":["Lyon"]}\n')).toBe(false);
  });
});

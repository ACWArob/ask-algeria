import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharedKv } from "@/lib/kv";
import { resetSpend, spentToday } from "@/lib/spend";

const { stream, create } = vi.hoisted(() => ({ stream: vi.fn(), create: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create, stream };
  },
}));

const { primaryConfig, callPrimary, primaryCoolingDown, resetPrimary, PrimaryError } = await import("@/lib/primary");
const { checkAnswer, checkTranslation, languageProblem } = await import("@/lib/answer-check");
const { resetHealth, aiBlockedNow } = await import("@/lib/health");

const okJson = (text: string, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 200, cost: 0.00012 }, ...extra }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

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
  vi.stubEnv("AI_PRIMARY_PROVIDER", "openrouter");
  vi.stubEnv("OPENROUTER_API_KEY", "or-test-key");
  vi.stubEnv("AI_PRIMARY_STEPS", "expand,overflow");
  vi.stubEnv("ANSWER_DEADLINE_MS", "25000");
  setSharedKv(null);
  resetSpend();
  resetPrimary();
  create.mockRejectedValue(new Error("no expansion in tests"));
  resetHealth();
  stream.mockImplementation(() => ({
    async *[Symbol.asyncIterator]() {
      yield { type: "content_block_delta", delta: { type: "text_delta", text: "Claude reply." } };
    },
    abort: vi.fn(),
    finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason: "end_turn" }),
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSharedKv(undefined);
});

describe("primary config", () => {
  it("is off by default, needs a key, and defaults to DeepSeek on OpenRouter", () => {
    expect(primaryConfig({})).toBeNull();
    expect(primaryConfig({ AI_PRIMARY_PROVIDER: "openrouter" })).toBeNull();
    const c = primaryConfig({ AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k" })!;
    expect(c.model).toBe("deepseek/deepseek-v4-flash");
    expect(primaryConfig({ AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k" }, "pro")!.model).toBe("deepseek/deepseek-v4-pro");
    expect(primaryConfig({ AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k", AI_PRIMARY_MODEL_FLASH: "deepseek/deepseek-v4-flash:free" })).toBeNull();
    expect(c.extra).toMatchObject({ provider: { data_collection: "deny", zdr: true } });
    for (const other of ["nvidia", "deepseek", "custom"]) expect(primaryConfig({ AI_PRIMARY_PROVIDER: other, OPENROUTER_API_KEY: "k", NVIDIA_API_KEY: "k", DEEPSEEK_API_KEY: "k", AI_PRIMARY_API_KEY: "k", AI_PRIMARY_BASE_URL: "https://x/v1" })).toBeNull();
  });
});

describe("callPrimary", () => {
  const cfg = () => primaryConfig({ AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k" })!;

  it("returns text and billed cost, stripping inline reasoning", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => okJson("<think>hmm</think>Answer [1]."));
    const r = await callPrimary(cfg(), "sys", "user", 100, { fetchImpl });
    expect(r.text).toBe("Answer [1].");
    expect(r.usage).toEqual({ input_tokens: 1000, output_tokens: 200, cost_usd: 0.00012 });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: "deepseek/deepseek-v4-flash", max_tokens: 100, reasoning: { enabled: false } });
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer k");
  });

  it("treats a rate limit as a reason to skip the model for a while", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("slow down", { status: 429, headers: { "retry-after": "30" } }));
    await expect(callPrimary(cfg(), "s", "u", 10, { fetchImpl })).rejects.toMatchObject({ kind: "rate_limit" });
    expect(primaryCoolingDown()).toBe(true);
  });

  it("rejects a 200 reply that carries an error object", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "upstream", code: 502 } }), { status: 200 }));
    await expect(callPrimary(cfg(), "s", "u", 10, { fetchImpl })).rejects.toBeInstanceOf(PrimaryError);
  });

  it("times out", async () => {
    const fetchImpl = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))));
    await expect(callPrimary(cfg(), "s", "u", 10, { fetchImpl: fetchImpl as unknown as typeof fetch, timeoutMs: 500 })).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("answer quality gate", () => {
  const sources = [
    { n: 1, url: "https://www.consulat-lyon.dz/passeport", title: "Passeport biométrique", excerpts: ["Le passeport coûte 6000 DA. Délai: 15 jours. Consulat Général d'Algérie à Lyon."] },
    { n: 2, url: "https://passeport.interieur.gov.dz/", title: "Passeport", excerpts: ["Demande en ligne."] },
  ];
  const good = "Lyon is covered by the Consulate General of Algeria in Lyon. The passport costs 6000 DA and takes 15 days [1]. You can apply online first [2].";

  it("passes a grounded, cited answer in the right language", () => {
    expect(checkAnswer({ text: good, lang: "en", sources })).toEqual({ ok: true, reasons: [] });
  });
  it("fails missing or out-of-range citations", () => {
    expect(checkAnswer({ text: good.replace(/\[\d\]/g, ""), lang: "en", sources }).reasons).toContain("no_citation");
    expect(checkAnswer({ text: `${good} See [3].`, lang: "en", sources }).reasons).toContain("bad_citation");
  });
  it("fails a fee, date or phone number that isn't on the pages", () => {
    expect(checkAnswer({ text: good.replace("6000", "8000"), lang: "en", sources }).reasons.join()).toMatch(/ungrounded_number:8000/);
    expect(checkAnswer({ text: `${good} Call +33 4 78 00 00 00 [1].`, lang: "en", sources }).ok).toBe(false);
  });
  it("ties fees and durations to the cited sentence, including citations after punctuation", () => {
    const text = "The passport costs 6000 DA and takes 15 days.\n[2] Apply to the consulate for it [1].";
    const result = checkAnswer({ text, lang: "en", sources });
    expect(result.reasons).toContain("citation_number:6000,15");
    expect(result.reasons).toContain("citation_duration:15");
  });
  it("does not treat the same number in a different time unit as support", () => {
    const text = "The consulate says the passport takes 15 weeks to process after submission [1].";
    expect(checkAnswer({ text, lang: "en", sources }).reasons).toContain("citation_duration:15");
  });
  it("rejects citations to a different subject and leaked self-talk", () => {
    const text = "The user wants a reminder. The unemployment benefit can be requested from the national employment office [1].";
    expect(checkAnswer({ text, lang: "en", sources }).reasons).toEqual(expect.arrayContaining(["citation_topic:1", "meta_text"]));
  });
  it("accepts the same number written with spaces or Arabic digits", () => {
    expect(checkAnswer({ text: good.replace("6000", "6 000"), lang: "en", sources }).ok).toBe(true);
    const ar = "جواز السفر يكلف ٦٠٠٠ دج ويستغرق ١٥ يومًا حسب صفحة القنصلية العامة في ليون [1]. يمكن تقديم الطلب عبر الإنترنت أولًا من خلال المنصة الرسمية للوزارة [2].";
    expect(checkAnswer({ text: ar, lang: "ar", sources })).toEqual({ ok: true, reasons: [] });
  });
  it("fails a made-up consulate and an unofficial link", () => {
    expect(checkAnswer({ text: good.replace("Consulate General of Algeria in Lyon", "Consulate General of Algeria in Marseille"), lang: "en", sources }).reasons.join()).toMatch(/unknown_office/);
    expect(checkAnswer({ text: `${good} More at https://some-blog.example/passport [1].`, lang: "en", sources }).reasons).toContain("unofficial_link");
  });
  it("fails the wrong language or register", () => {
    expect(languageProblem("Le passeport coûte 6000 DA et le délai est de 15 jours pour les demandes déposées au consulat de Lyon avec votre dossier.", "en")).toBe("wrong_language");
    expect(languageProblem(good, "ar")).toBe("wrong_script");
    const msa = "يجب على المواطن تقديم طلب جواز السفر البيومتري لدى القنصلية العامة المختصة مع الوثائق المطلوبة، ويبلغ رسم الجواز ستة آلاف دينار، وتستغرق معالجة الطلب خمسة عشر يومًا من تاريخ الإيداع حسب ما تعلنه القنصلية.";
    expect(languageProblem(msa, "dz")).toBe("not_darija");
    expect(languageProblem(msa, "ar")).toBeNull();
    const dz = "باش تدير الباسبور لازم تروح للقنصلية تاع ليون، وتجيب الوثائق كامل. الثمن تاعو ستة آلاف دينار، والمدة خمسطاش يوم. إذا حاب تربح الوقت دير الطلب في الأنترنت قبل ما تروح، وماشي لازم تستنى بزاف.";
    expect(languageProblem(dz, "dz")).toBeNull();
  });
  it("checks translations keep every number and invent none", () => {
    const src = "Convocation le 12/03/2027 à 09h30, dossier n° 4471, frais 2500 DA.";
    expect(checkTranslation(src, "Summons on 12/03/2027 at 09:30, file no. 4471, fee 2500 DA.", "en").ok).toBe(true);
    expect(checkTranslation(src, "Summons on 12/03/2027 at 09:30, file no. 4471, fee 3500 DA.", "en").ok).toBe(false);
  });
});

describe("steps: Claude answers, DeepSeek only for cheap steps and overflow", () => {
  const ask = () =>
    new Request("http://test/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "How can I report my stolen SIM card?", lang: "en" }),
    });
  const sim = [{ id: "s1", docId: "s1", title: "Report a stolen SIM card", url: "https://www.arpce.dz/sim", domain: "www.arpce.dz", lang: "en", topic: "telecom", text: "Report a stolen SIM card to your carrier within 24 hours.", score: 1 }];
  const mockSearch = async () => vi.spyOn(await import("@/lib/search"), "searchChunks").mockReturnValue(sim);

  it("never caches a Claude reply with an invalid citation", async () => {
    vi.stubEnv("ANSWER_CACHE", "on");
    vi.stubEnv("AI_PRIMARY_PROVIDER", "off");
    stream.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "content_block_delta", delta: { type: "text_delta", text: "The consulate handles passport renewal. Bring your application to the consulate [99]." } };
      },
      abort: vi.fn(),
      finalMessage: async () => ({ usage: { input_tokens: 100, output_tokens: 30 }, stop_reason: "end_turn" }),
    }));
    const { POST } = await import("@/app/api/ask/route");
    const request = () => new Request("http://test/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Passport renewal", lang: "en", where: { in: "abroad", country: "France", city: "Lyon" } }),
    });
    for (let i = 0; i < 2; i++) expect(await (await POST(request())).text()).toContain("[99]");
    expect(stream).toHaveBeenCalledTimes(2);
  });

  it("keeps Claude as the answer model while spend is under the overflow mark", async () => {
    await mockSearch();
    const fetchMock = vi.fn().mockImplementation(async () => okJson("Report the stolen SIM card to your carrier within 24 hours so the line is blocked [1]. Keep the report number."));
    vi.stubGlobal("fetch", fetchMock);
    const { POST } = await import("@/app/api/ask/route");
    expect(await (await POST(ask())).text()).toContain("Claude reply.");
    expect(stream).toHaveBeenCalledOnce();
  });

  it("rewrites the search queries with DeepSeek instead of Haiku when its reply parses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => okJson('{"lang":"en","queries":{"fr":["carte SIM volée"],"en":["stolen SIM card report"]},"topic":"telecom"}')));
    const { expandQuery } = await import("@/lib/llm");
    const e = await expandQuery("How can I report my stolen SIM card?");
    expect(e).toMatchObject({ lang: "en", via: "primary" });
    expect(e.queries).toContain("carte SIM volée");
    expect(create).not.toHaveBeenCalled();
  });

  it("falls back to Haiku for the query rewrite when DeepSeek's reply is unusable", async () => {
    create.mockResolvedValue({ content: [{ type: "text", text: '{"lang":"en","queries":{"en":["stolen SIM"]}}' }], usage: { input_tokens: 100, output_tokens: 30 } });
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => okJson("Sorry, I can't help with that.")));
    const { expandQuery } = await import("@/lib/llm");
    const e = await expandQuery("How can I report my stolen SIM card?");
    expect(e.via).toBeUndefined();
    expect(e.queries).toContain("stolen SIM");
    expect(create).toHaveBeenCalledOnce();
  });

  it("serves a checked DeepSeek answer as overflow once spend nears the daily cap", async () => {
    vi.stubEnv("AI_OVERFLOW_AT", "0");
    await mockSearch();
    const fetchMock = vi.fn().mockImplementation(async () => okJson("Report the stolen SIM card to your carrier within 24 hours so the line is blocked [1]. Keep the report number."));
    vi.stubGlobal("fetch", fetchMock);
    const { POST } = await import("@/app/api/ask/route");
    const text = await (await POST(ask())).text();
    expect(text).toContain("within 24 hours");
    expect(stream).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
    // Settled at the billed cost (0.00012), not the full hold; the rest is the failed expansion call's hold.
    expect(spentToday()).toBeLessThan(0.001);
  });

  it("falls back to Claude when the overflow DeepSeek answer fails the checks", async () => {
    vi.stubEnv("AI_OVERFLOW_AT", "0");
    await mockSearch();
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => okJson("Report it within 72 hours at the Ministry office in Oran; the fee is 500 DA. No citation here at all.")));
    const { POST } = await import("@/app/api/ask/route");
    const text = await (await POST(ask())).text();
    expect(text).toContain("Claude reply.");
    expect(text).not.toContain("72 hours");
    expect(stream).toHaveBeenCalledOnce();
  });

  it("falls back to Claude on a DeepSeek rate limit, without marking Claude as failing", async () => {
    vi.stubEnv("AI_OVERFLOW_AT", "0");
    await mockSearch();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("free tier limit", { status: 429 })));
    const { POST } = await import("@/app/api/ask/route");
    expect(await (await POST(ask())).text()).toContain("Claude reply.");
    expect(aiBlockedNow()).toBe(false);
    // The next request skips DeepSeek while it cools down.
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await (await POST(ask())).text()).toContain("Claude reply.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses only Claude when no first-choice model is configured", async () => {
    vi.stubEnv("AI_PRIMARY_PROVIDER", "off");
    await mockSearch();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { POST } = await import("@/app/api/ask/route");
    expect(await (await POST(ask())).text()).toContain("Claude reply.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const translation = (text: string) => {
    const form = new FormData();
    form.set("text", text);
    form.set("target", "en");
    form.set("mode", "full");
    return new Request("http://test/api/translate", { method: "POST", body: form });
  };

  it("translates text with DeepSeek only when that step is switched on, else Claude", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { POST: off } = await import("@/app/api/translate/route");
    expect(await (await off(translation("Convocation le 12 mars 2027, dossier n° 4471."))).text()).toBe("Claude reply.");
    stream.mockClear();
    vi.stubEnv("AI_PRIMARY_STEPS", "expand,overflow,translate");
    const { POST } = await import("@/app/api/translate/route");
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => okJson("Summons on 12 March 2027, file no. 4471, at the town hall of the commune.")));
    expect(await (await POST(translation("Convocation le 12 mars 2027, dossier n° 4471, à la mairie de la commune."))).text()).toContain("4471");
    expect(stream).not.toHaveBeenCalled();

    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => okJson("Summons on 12 March 2027, file no. 9999, at the town hall of the commune.")));
    expect(await (await POST(translation("Convocation le 12 mars 2027, dossier n° 4471, à la mairie de la commune."))).text()).toBe("Claude reply.");
  });
});

describe("step switches", () => {
  it("are all off by default and map to Flash or Pro", async () => {
    const { primaryFor } = await import("@/lib/primary");
    const base = { AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k" };
    expect(primaryFor("expand", base)).toBeNull();
    expect(primaryFor("answer", base)).toBeNull();
    const on = { ...base, AI_PRIMARY_STEPS: "expand,answer" };
    expect(primaryFor("expand", on)!.tier).toBe("flash");
    expect(primaryFor("answer", on)!.tier).toBe("pro");
    expect(primaryFor("translate", on)).toBeNull();
  });
});

describe("disclosure", () => {
  it("names OpenRouter in all four languages, only while a step is on", async () => {
    const { LEGAL_STRINGS } = await import("@/lib/i18n-legal");
    for (const l of ["en", "fr", "ar", "dz"] as const) expect(LEGAL_STRINGS[l].openrouter).toMatch(/OpenRouter/);
    const { deepseekInUse } = await import("@/lib/primary");
    expect(deepseekInUse({ AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k" })).toBe(false);
    expect(deepseekInUse({ AI_PRIMARY_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k", AI_PRIMARY_STEPS: "expand" })).toBe(true);
  });
});

describe("durations count as facts", () => {
  it("rejects a lead time the pages don't give", async () => {
    const { checkAnswer } = await import("@/lib/answer-check");
    const sources = [{ n: 1, url: "https://www.consulat-lyon.dz/visa", excerpts: ["Le délai de traitement est de 60 jours."] }];
    expect(checkAnswer({ text: "Apply early: processing takes 2–4 weeks at the consulate, so plan ahead [1].", lang: "en", sources }).reasons.join()).toMatch(/ungrounded_duration/);
    expect(checkAnswer({ text: "Apply early: processing takes 60 days at the consulate, so plan ahead accordingly [1].", lang: "en", sources }).ok).toBe(true);
  });
});

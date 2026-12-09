// What a written answer is built from (retrieved pages, prompt rules, reply language), by residence. The model is
// stubbed: no paid calls.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharedKv } from "@/lib/kv";
import { resetSpend } from "@/lib/spend";
import sources from "@/data/sources.json";

const { create, stream } = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create, stream }; } }));

let sent = { system: "", user: "" };
beforeEach(() => {
  for (const [k, v] of Object.entries({
    MOCK_LLM: "0", AI_DISABLED: "0", ANSWER_CACHE: "off", ANTHROPIC_API_KEY: "unit-test-key", AI_DAILY_BUDGET_USD: "1000",
    AI_HOURLY_PER_IP: "100000", AI_DAILY_PER_IP: "100000", AI_MAX_PER_MIN: "100000", RATE_LIMIT_PER_MIN: "100000",
    PUBLIC_SITE: "", VERCEL: "", NETLIFY: "",
  })) vi.stubEnv(k, v);
  setSharedKv(null);
  resetSpend();
  sent = { system: "", user: "" };
  create.mockResolvedValue({ content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1, output_tokens: 1 } });
  stream.mockImplementation((req: { system: string; messages: { content: string }[] }) => {
    sent = { system: req.system, user: req.messages[0].content };
    return {
      async *[Symbol.asyncIterator]() {
        yield { type: "content_block_delta", delta: { type: "text_delta", text: "ok" } };
      },
      abort: vi.fn(),
      finalMessage: async () => ({ usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: "end_turn" }),
    };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSharedKv(undefined);
});

type Meta = { answerLang: string; place?: string; chips?: string[]; refused?: boolean; sources: { url: string; domain: string; title: string }[] };
async function ask(body: Record<string, unknown>): Promise<Meta> {
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(new Request("http://test/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang: "en", ...body }) }));
  const raw = await res.text();
  return JSON.parse(raw.slice(0, raw.indexOf("\n"))) as Meta;
}

const ORAN = { in: "dz", wilaya: "Oran" };
const LYON = { in: "abroad", country: "France", city: "Lyon" };
const PROCEDURES: Record<string, { q: string; about: RegExp; core?: RegExp }> = {
  passport: { q: "How do I renew my passport?", about: /passeport|passport|جواز/i },
  cni: { q: "How do I get a national ID card?", about: /identit|التعريف/i },
  casier: { q: "How do I get my criminal record certificate?", about: /casier|criminal|السوابق|bulletin|extraire des documents|استخراج|tribunaux|cours/i },
  nationality: { q: "How do I get a certificate of nationality?", 
    // The ID card and civil-status pages ask for the certificate, so they may come along; a nationality page must.
    about: /nationalit|الجنسية|extraire des documents|استخراج|postes diplomatiques|الدبلوماسية|identit|civil status/i,
    core: /nationalit|الجنسية|extraire des documents|postes diplomatiques|الدبلوماسية/i },
  consular: { q: "How do I get a consular card?", about: /immatricul|consular|consulaire|قنصلي|change of residence/i },
  service: { q: "How do I deal with national service deferment?", about: /national service|service national|الخدمة|ottawa/i },
};
const WILAYA_PORTALS = (sources as { domain: string; category?: string }[]).filter((s) => s.category === "wilayas").map((s) => s.domain.replace(/^www\./, ""));

describe("a resident of one wilaya never gets another wilaya's pages", () => {
  const places: [string, string][] = [["Alger", "wilaya-alger.dz"], ["Tamanrasset", ""], ["Oran", "wilayaoran.dz"]];
  it.each(places)("%s", async (wilaya, own) => {
    for (const [name, { q }] of Object.entries(PROCEDURES)) {
      const m = await ask({ question: q, where: { in: "dz", wilaya } });
      const other = m.sources.filter((s) => s.domain.replace(/^www\./, "") !== own && WILAYA_PORTALS.includes(s.domain.replace(/^www\./, "")));
      expect(other.map((s) => s.url), `${name} ${wilaya}`).toEqual([]);
    }
  });
});

describe("tapping a place after 'where do you live?' still searches for the procedure", () => {
  it.each(Object.entries(PROCEDURES))("%s", async (_name, { q, about, core = about }) => {
    for (const chip of ["Lyon", "I live in Algeria"]) {
      const m = await ask({ question: chip, context: q, prevAnswer: "Where do you live?" });
      expect(m.chips, chip).toBeUndefined();
      expect(m.sources.length, chip).toBeGreaterThan(0);
      const off = m.sources.filter((s) => !about.test(s.title));
      expect(off.map((s) => s.title), chip).toEqual([]);
      expect(m.sources.some((s) => core.test(s.title)), chip).toBe(true);
    }
  });
});

describe("a follow-up that names no service stays on the procedure", () => {
  it.each(["nationality", "consular", "casier"])("%s, Lyon", async (name) => {
    const { q, about, core = about } = PROCEDURES[name];
    const m = await ask({ question: "Which documents do I need?", context: q, where: LYON });
    expect(m.sources.length).toBeGreaterThan(0);
    expect(m.sources.filter((s) => !about.test(s.title)).map((s) => s.title)).toEqual([]);
    expect(m.sources.some((s) => core.test(s.title))).toBe(true);
  });
});

describe("consular card for someone living in Algeria", () => {
  it("is not answered from vehicle number-plate pages", async () => {
    for (const lang of ["en", "fr"]) {
      const m = await ask({ question: lang === "en" ? PROCEDURES.consular.q : "Comment obtenir la carte consulaire ?", lang, where: ORAN });
      expect(m.sources.filter((s) => /v[ée]hicule|plaques|vehicle/i.test(s.title)).map((s) => s.title)).toEqual([]);
      expect(m.sources.some((s) => /immatriculation consulaire|change of residence/i.test(s.title))).toBe(true);
    }
  });

  it("is told the card exists only for Algerians abroad", async () => {
    await ask({ question: PROCEDURES.consular.q, where: ORAN });
    expect(sent.system).toMatch(/consular card exist only for Algerians living abroad/);
  });
});

describe("someone abroad is not given the in-Algeria filing steps", () => {
  it("says so in the prompt", async () => {
    await ask({ question: PROCEDURES.passport.q, where: LYON });
    expect(sent.system).toMatch(/filing steps for residents of Algeria/);
  });
});

describe("the written answer is built from the same pages as the free quick answer", () => {
  it.each(Object.entries(PROCEDURES))("%s", async (_name, { q }) => {
    const { instantSearch } = await import("@/lib/instant");
    for (const where of [ORAN, LYON]) {
      const m = await ask({ question: q, where });
      const have = new Set(m.sources.map((s) => s.url));
      const free = instantSearch(q, "en", new Headers(), "", where as never).quick?.sources ?? [];
      expect(free.length).toBeGreaterThan(0);
      expect(have.has(free[0].url), `${where.in} ${free[0].title}`).toBe(true);
      const { LIMITS } = await import("@/lib/config");
      expect(m.sources.length).toBeLessThanOrEqual(LIMITS.topChunks);
    }
  });

  it("includes the fee pages for a passport fee question in Algeria", async () => {
    const m = await ask({ question: "How much does a first biometric passport cost?", where: ORAN });
    expect(m.sources.some((s) => /joradp\.dz|mf\.gov\.dz/.test(s.domain))).toBe(true);
  });
});

describe("a clarifying chip is answered in the conversation's language, not the page's", () => {
  const cases: [string, string, string, string][] = [
    ["fr", "Comment renouveler mon passeport ?", "Espagne", "fr"],
    ["ar", "كيف أجدد جواز سفري؟", "بلجيكا", "ar"],
    ["dz", "كيفاش نجدد الباسبور تاعي؟", "سبانيا", "dz"],
  ];
  it.each(cases)("%s question on the English page", async (_l, question, chip, want) => {
    const first = await ask({ question, lang: "en" });
    expect(first.answerLang).toBe(want);
    expect(first.chips).toContain(chip);
    expect((await ask({ question: chip, lang: "en", context: question })).answerLang).toBe(want);
  });

  it("the city chip after a country chip too", async () => {
    const q = "Comment renouveler mon passeport ?";
    expect((await ask({ question: "Lyon", lang: "en", context: `${q} | France` })).answerLang).toBe("fr");
  });
});

describe("every city chip resolves to that city's office", () => {
  it("Nice", async () => {
    const m = await ask({ question: "Nice", context: "How do I renew my passport? | France" });
    expect(m.place).toBe("Nice");
  });
});

describe("'where do you live?' is asked for relatives' documents too", () => {
  it.each(["How do I renew my mother's passport?", "How can I get my brother's birth certificate?"])("%s", async (question) => {
    expect((await ask({ question })).chips).toContain("I live in Algeria");
  });
});

describe("Darija 'lakart consulaire' is the consular card, not the ID card", () => {
  it.each(["كيفاش نخرج لاكارط كونسيلار؟", "كيفاش نخرج لاكارط القنصلية؟"])("%s", async (question) => {
    const { questionTopics } = await import("@/lib/detect");
    expect(questionTopics(question)).toEqual(["consular_registration"]);
    const m = await ask({ question, lang: "dz", where: LYON });
    expect(m.sources.some((s) => /immatricul/i.test(s.title))).toBe(true);
    expect(m.sources.filter((s) => /identit|التعريف/i.test(s.title)).map((s) => s.title)).toEqual([]);
  });

  it("the ID card is still the ID card", async () => {
    const { questionTopics } = await import("@/lib/detect");
    expect(questionTopics("كيفاش نخرج لاكارط ناسيونال؟")).toEqual(["cni"]);
  });
});

describe("a short contact question after another question is not a place reply", () => {
  it("keeps the consulate's contact record", async () => {
    for (const question of ["Where is the consulate in Lyon?", "Lyon consulate phone number"]) {
      const m = await ask({ question, context: "How do I renew my passport?" });
      expect(m.sources[0]?.title, question).toMatch(/contact details/);
    }
    expect((await ask({ question: "Lyon consulate phone number", context: "Comment renouveler mon passeport ?" })).answerLang).toBe("en");
  });
});

describe("a trip is not a move", () => {
  it("keeps the saved wilaya when a resident travels to France", async () => {
    for (const question of ["Do I need to renew my passport before travelling to France?", "Comment renouveler mon passeport avant un voyage en France ?"]) {
      const m = await ask({ question, where: ORAN });
      expect(m.chips, question).toBeUndefined();
      expect(m.place, question).toBe("Oran");
    }
  });

  it("keeps the saved city when someone abroad is travelling to Oran", async () => {
    const m = await ask({ question: "How do I renew my passport? I am travelling to Oran this summer", where: LYON });
    expect(m.place).toBe("Lyon");
  });
});

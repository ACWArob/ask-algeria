import { legacySpellingAlternatives } from "@/lib/cache-question.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryAnswerStore, answerCacheKey, isCacheable, normalizeQuestion, type CachedAnswer } from "@/lib/answer-cache";
import { localExpansionDecision } from "@/lib/expand-local";
import type { AskMeta } from "@/lib/types";

vi.mock("server-only", () => ({}));

const meta: AskMeta = { type: "meta", answerLang: "en", detectedLang: "en", sources: [], redactedServer: 0 };
const ans = (text: string): CachedAnswer => ({ meta, text });
const LONG = "The Paris consulate's page lists the documents for a passport renewal [1]. Book an appointment online [2].";

describe("answer cache store", () => {
  it("evicts the least recently used entry when full", async () => {
    const s = new MemoryAnswerStore(2, 60_000);
    await s.set("a", ans("A"));
    await s.set("b", ans("B"));
    expect(await s.get("a")).not.toBeNull(); // a is now most recent
    await s.set("c", ans("C"));
    expect(await s.get("b")).toBeNull();
    expect((await s.get("a"))?.text).toBe("A");
    expect((await s.get("c"))?.text).toBe("C");
    expect(s.size).toBe(2);
  });

  it("expires entries after the TTL", async () => {
    let now = 1000;
    const s = new MemoryAnswerStore(10, 5000, () => now);
    await s.set("k", ans("x"));
    now += 4999;
    expect(await s.get("k")).not.toBeNull();
    now += 2;
    expect(await s.get("k")).toBeNull();
    expect(s.size).toBe(0);
  });
});

describe("cache key", () => {
  const k = (question: string, lang: "en" | "fr" | "ar" | "dz" = "en", office = "none", version = "v1") => answerCacheKey({ question, lang, office, version });

  it("ignores case, punctuation, accents, tashkeel and extra spaces", () => {
    expect(k("How do I renew my PASSPORT??")).toBe(k("  how do i renew my passport "));
    expect(k("Renouveler passeport biométrique", "fr")).toBe(k("renouveler passeport biometrique", "fr"));
    expect(k("كيف أجدّد جوازَ السفر؟", "ar")).toBe(k("كيف اجدد جواز السفر", "ar"));
    expect(normalizeQuestion("passport, child ٥ years")).toBe(normalizeQuestion("passport child 5 years"));
  });

  it("keeps words that change the answer (numbers, word order irrelevant words kept)", () => {
    expect(k("passport for child 5 years")).not.toBe(k("passport for child 9 years"));
    expect(k("renew passport")).not.toBe(k("lost passport"));
  });

  it("shares only reviewed spelling variants", () => {
    expect(k("Renew my pasport!")).toBe(k("renew my passport"));
    expect(k("Unemployement benefit?")).toBe(k("Unemployment benefit"));
    expect(k("شَهَادَة الجنسية"), "tashkeel").toBe(k("شهاده الجنسيه"));
    expect(k("إلى أين أرسل الوثيقة؟")).toBe(k("الي اين ارسل الوثيقه"));
    expect(k("passeport biométrique", "fr")).toBe(k("passeport biometrique", "fr"));
  });

  it("keeps policy words, punctuation in amounts, and ambiguous accents", () => {
    expect(k("citizen of Algeria")).not.toBe(k("citizen in Algeria"));
    expect(k("pay 37.50")).not.toBe(k("pay 37 50"));
    expect(k("taxe +50")).not.toBe(k("taxe -50"));
    expect(k("où payer", "fr")).not.toBe(k("ou payer", "fr"));
    expect(k("nationalité acquise")).not.toBe(k("nationalité à acquérir"));
    expect(k("الرسم عليه")).not.toBe(k("الرسم علية"));
    expect(k("يرسل إلى عنواني")).not.toBe(k("يرسل إليّ عنواني"));
  });

  it("recovers old report spellings for the shared cache key", () => {
    expect(legacySpellingAlternatives(normalizeQuestion("passeport biométrique"))).toContain("passeprot biométrique");
    expect(legacySpellingAlternatives(normalizeQuestion("إلى أين أرسلها؟"))).toContain("الي اين ارسلها");
  });

  it("separates language, office and corpus version", () => {
    expect(k("renew passport", "en")).not.toBe(k("renew passport", "fr"));
    expect(k("renew passport", "en", "abroad:Consulate General of Algeria in Paris:Paris, France")).not.toBe(k("renew passport", "en", "none"));
    expect(k("renew passport", "en", "none", "v1")).not.toBe(k("renew passport", "en", "none", "v2"));
  });
});

describe("what gets cached", () => {
  const ok = { finishedNormally: true, text: LONG, meta, wrongLanguage: false };
  it("caches a complete answer", () => expect(isCacheable(ok)).toBe(true));
  it("never caches errors, cut-off or wrong-language answers", () => {
    expect(isCacheable({ ...ok, finishedNormally: false })).toBe(false);
    expect(isCacheable({ ...ok, text: `${LONG}\n\n\u0000ERROR` })).toBe(false);
    expect(isCacheable({ ...ok, wrongLanguage: true })).toBe(false);
    expect(isCacheable({ ...ok, text: "" })).toBe(false);
  });
  it("never caches clarifying answers or chips", () => {
    expect(isCacheable({ ...ok, text: `${LONG}\n\nTo be sure: do you live in France?` })).toBe(false);
    expect(isCacheable({ ...ok, text: `${LONG}\n\nباش نتأكد: وين راك ساكن؟` })).toBe(false);
    expect(isCacheable({ ...ok, meta: { ...meta, chips: ["France"] } })).toBe(false);
  });
});

describe("local query expansion rule", () => {
  it("expands short, known-concept first questions locally", () => {
    for (const q of ["how do I renew my passport", "renouveler passeport biométrique", "كيفاش نجدد الباسبور", "passport lyon", "casier judiciaire"]) {
      expect(localExpansionDecision(q).local, q).toBe(true);
    }
  });
  it("keeps the model for follow-ups, long or unknown questions", () => {
    expect(localExpansionDecision("and for minors?", "how do I renew my passport").reason).toBe("context");
    expect(localExpansionDecision("my brother lives in Montreal and wants to know whether he can renew his passport there").reason).toBe("long");
    expect(localExpansionDecision("what is the weather").reason).toBe("no_concept");
    expect(localExpansionDecision("passport grandmother inheritance dispute").local).toBe(false);
  });
  it("adds the synonym query so other languages' pages are found", () => {
    const d = localExpansionDecision("unemployment benefit");
    expect(d.local).toBe(true);
    expect(d.extra.join(" ")).toMatch(/chomage|chômage/);
  });
});

describe("/api/ask in mock mode", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("serves the second identical first question from the cache with zero model calls", async () => {
    vi.stubEnv("MOCK_LLM", "1");
    const { setSharedKv } = await import("@/lib/kv");
    setSharedKv(null); // memory store, whatever the environment says
    const { POST } = await import("@/app/api/ask/route");
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((m: unknown) => void logs.push(String(m)));
    const req = (question: string, extra: Record<string, unknown> = {}) =>
      new Request("http://x/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 200)}` },
        body: JSON.stringify({ question, lang: "en", where: { in: "abroad", country: "France", city: "Lyon" }, ...extra }),
      });
    const first = await (await POST(req("How do I renew my passport?"))).text();
    const second = await (await POST(req("how do i renew my passport"))).text();
    const follow = await (await POST(req("and for minors?", { context: "How do I renew my passport?" }))).text();
    spy.mockRestore();
    expect(second).toBe(first);
    expect(JSON.parse(first.split("\n")[0]).type).toBe("meta");
    const lines = logs.filter((l) => l.startsWith("[ask] ")).map((l) => JSON.parse(l.slice(6)));
    expect(lines[0]).toMatchObject({ cache: "miss", expand: "local", stored: true });
    expect(lines[1]).toMatchObject({ cache: "hit", calls: 0 });
    expect(lines[2]).toMatchObject({ cache: "skip", expand: "llm" });
    expect(follow.length).toBeGreaterThan(0);
  }, 20_000); // three full requests: slower than 5 s when the whole suite runs in parallel

  it("written answers cite only on-topic pages and no other country's consulate", async () => {
    vi.stubEnv("MOCK_LLM", "1");
    const { setSharedKv } = await import("@/lib/kv");
    setSharedKv(null);
    const { POST } = await import("@/app/api/ask/route");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const ask = async (question: string, where: Record<string, unknown>) => {
      const res = await POST(new Request("http://x/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.1.0.${Math.floor(Math.random() * 200)}` },
        body: JSON.stringify({ question, lang: "en", where }),
      }));
      const meta = JSON.parse((await res.text()).split("\n")[0]);
      return (meta.sources ?? []) as { url: string; title: string }[];
    };
    // Lyon: the Startup label page (says "passeport" once) used to be a source for a passport question.
    const lyon = await ask("How do I renew my passport?", { in: "abroad", country: "France", city: "Lyon" });
    expect(lyon.length).toBeGreaterThan(0);
    expect(lyon.map((s) => s.url).join(" ")).not.toMatch(/startup\.dz/);
    // Ethiopia: the embassy has no website, so London / Milan / New York pages used to fill the sources.
    const eth = await ask("How do I renew my passport?", { in: "abroad", country: "Ethiopia" });
    expect(eth.length).toBeGreaterThan(0);
    expect(eth.map((s) => s.url).join(" ")).not.toMatch(/cglondon|cgmilan|embwashington|algeria-cgny|algerian-consulate/);
    spy.mockRestore();
  }, 20_000);
});

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { answerSystemPrompt } = await import("@/lib/prompts");
const { resolveWhere } = await import("@/lib/where");

describe("the answer prompt names the person's real office", () => {
  it("has no example place the model can copy (live: a Lyon answer began 'Colorado is covered by… San Francisco')", () => {
    const post = resolveWhere({ in: "abroad", country: "France", city: "Lyon" })!;
    const system = answerSystemPrompt("en", "", { post });
    expect(system).toContain(`"${post.place} is covered by the ${post.post}."`);
    expect(system).not.toMatch(/Colorado|San Francisco consulate|consulat de Paris|Paris consulate|القنصلية في باريس|تاع باريس/);
  });
});

describe("office sentence in the answer language", () => {
  it("is built per language", async () => {
    const { officeSentence } = await import("@/lib/prompts");
    expect(officeSentence("fr", "Lyon", "Consulate General of Algeria in Lyon")).toBe("Pour Lyon, le poste compétent est : Consulat général d'Algérie à Lyon.");
    expect(officeSentence("ar", "Lyon", "Embassy of Algeria in Paris")).toBe("ليون تابعة لـسفارة الجزائر في باريس.");
    // The consulate's name starts with the article: "للقنصلية", not "لـالقنصلية".
    expect(officeSentence("ar", "Lyon", "Consulate General of Algeria in Lyon")).toBe("ليون تابعة للقنصلية العامة للجزائر في ليون.");
    expect(officeSentence("dz", "Lyon", "Consulate General of Algeria in Lyon")).toMatch(/تابعة للقنصلية/);
    expect(officeSentence("en", "Colorado", "Consulate General of Algeria in San Francisco")).toBe("Colorado is covered by the Consulate General of Algeria in San Francisco.");
  });
});

describe("a mission named in a fee question beats the connection's city", () => {
  it("answers for the Washington embassy, not the visitor's geo office", async () => {
    vi.stubEnv("MOCK_LLM", "1");
    vi.stubEnv("ANSWER_CACHE", "off");
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(new Request("http://test/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json", "x-vercel-ip-city": "Boulder", "x-vercel-ip-country": "US", "x-vercel-ip-country-region": "CO" },
      body: JSON.stringify({ question: "How much is a first biometric passport at the Algerian embassy in Washington, and how can I pay?", lang: "en" }),
    }));
    const meta = JSON.parse((await res.text()).split("\n")[0]);
    expect(meta.sources.some((s: { url: string }) => /washington|embwashington|algeria-us/i.test(s.url))).toBe(true);
    expect(meta.sources.some((s: { url: string }) => /cgsanfrancisco/i.test(s.url))).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("own office's pages present: no other consulate's pages", () => {
  it("keeps Nantes pages and drops Pontoise for a Nantes resident", async () => {
    vi.stubEnv("MOCK_LLM", "1");
    vi.stubEnv("ANSWER_CACHE", "off");
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(new Request("http://test/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Je viens d'arriver à Nantes. Comment faire ma première immatriculation consulaire et combien de temps la carte est-elle valable ?", lang: "fr" }),
    }));
    const urls = JSON.parse((await res.text()).split("\n")[0]).sources.map((s: { url: string }) => s.url);
    expect(urls.some((u: string) => u.includes("consulat-nantes-algerie.fr"))).toBe(true);
    expect(urls.some((u: string) => u.includes("cpontoise"))).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("people living in Algeria", () => {
  it("are told that pages written for Algerians abroad (consular collection) are not theirs (live: 12S 'online' answer sent an Oran reader to a consulate)", () => {
    const post = resolveWhere({ in: "dz", wilaya: "Oran" })!;
    const system = answerSystemPrompt("en", "", { post });
    expect(system).toMatch(/written for Algerians living abroad/);
    const abroad = answerSystemPrompt("en", "", { post: resolveWhere({ in: "abroad", country: "France", city: "Lyon" })! });
    expect(abroad).not.toMatch(/written for Algerians living abroad/);
  });

  it("prompt names the abroad-only 12S portal and directs residents to their birth commune (live: Oran paid answer recommended demande12s.interieur.gov.dz)", () => {
    const post = resolveWhere({ in: "dz", wilaya: "Oran" })!;
    const system = answerSystemPrompt("en", "", { post });
    expect(system).toContain("demande12s.interieur.gov.dz");
    expect(system).toMatch(/abroad-only 12S portal/);
    expect(system).toMatch(/birth commune\/APC/);
  });

  it("demande12s.interieur.gov.dz is excluded from sources for a 12S question from Oran (live: Oran paid answer recommended this portal)", async () => {
    vi.stubEnv("MOCK_LLM", "1");
    vi.stubEnv("ANSWER_CACHE", "off");
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(new Request("http://test/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Comment obtenir le 12S à Oran ?", lang: "fr", where: { in: "dz", wilaya: "Oran" } }),
    }));
    const urls = JSON.parse((await res.text()).split("\n")[0]).sources.map((s: { url: string }) => s.url) as string[];
    expect(urls.some((u) => u.includes("demande12s.interieur.gov.dz"))).toBe(false);
    vi.unstubAllEnvs();
  });
});
